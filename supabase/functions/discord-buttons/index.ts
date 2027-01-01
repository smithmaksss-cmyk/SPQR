// Сюда Discord присылает нажатия кнопок под сообщениями о сборах и меню бота. Подлинность проверяем подписью Discord
import { createClient } from "npm:@supabase/supabase-js@2";

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bytes = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((x) => parseInt(x, 16)));

let key: CryptoKey | null = null;
async function appKey() {
  if (key) return key;
  const { data } = await db.rpc("discord_app_key");
  if (!/^[0-9a-f]{64}$/.test(String(data))) return null;
  key = await crypto.subtle.importKey("raw", bytes(data as string), { name: "Ed25519" }, false, ["verify"]);
  return key;
}

const ANSWERS = [["yes", "Буду", "✅", 3], ["maybe", "Может быть", "🤔", 2], ["no", "Не буду", "❌", 4]] as const;
// Тот же вид, что рисует meet-view: в личке отмечен выбор, в чате на кнопках счёт
const keys = (id: string, f: any) => [{ type: 1, components: ANSWERS.map(([k, name, mark, style]) => ({
  type: 2, custom_id: `m:${id}:${k}`, style: f.mine && f.mine !== k ? 2 : f.mine === k && k === "maybe" ? 1 : style, label: f.count ? `${name} · ${f.count[k]}` : f.mine === k ? `${mark} ${name}` : name })) }];

/* ---------- Меню ---------- */
const SITE = "https://smithmaksss-cmyk.github.io/SPQR/";
const TRACKER_MENU = "https://rlhlyzhqyvzfaqqrbokh.supabase.co/functions/v1/bot-menu";
const DISCORD = "https://discord.com/api/v10";
const MENU_TEXT = "**Меню бота SPQR**\nМешают уведомления об игроках? Отключи только их. Сборы и новости клана продолжат приходить.";
// style: 1 синяя, 2 серая, 5 ссылка
const btn = (label: string, custom_id: string, style = 2, emoji = "") => ({ type: 2, style, label: label.slice(0, 80), custom_id, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components: unknown[]) => ({ type: 1, components });
const back = btn("← Меню", "n:menu");
type View = { content: string; components: unknown[] };
const menu = (off: boolean, text = MENU_TEXT): View => off
  ? { content: "Бот остановлен: в личку Discord ничего не приходит.", components: [row(btn("Включить бота", "n:start", 1)), row({ type: 2, style: 5, label: "Сайт SPQR", url: SITE })] }
  : { content: text, components: [row(btn("Уведомления по игрокам", "n:list", 1, "🔔")), row(btn("Отключить по всем игрокам", "n:none", 1, "🔕")), row({ type: 2, style: 5, label: "Сайт SPQR", url: SITE }), row(btn("остановить бота", "n:stop"))] };
const md = (x: string) => x.replace(/[\\*_~`|[\]()<>#@]/g, "\\$&");

async function tracker(who: string, more: Record<string, unknown>): Promise<any> {
  const { data: k, error } = await db.rpc("tracker_key");
  if (error) throw new Error("tracker_key");
  const res = await fetch(TRACKER_MENU, { method: "POST", headers: { "Content-Type": "application/json", "x-bot": k.secret }, body: JSON.stringify({ via: "discord", who, ...more }), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`tracker menu ${res.status}`); }
  return await res.json();
}
// Остановлен ли бот у этого человека. on: включить или остановить
async function silent(who: string, on?: boolean): Promise<boolean> {
  const { data, error } = await db.rpc("dc_silent", { p_who: who, p_on: on ?? null });
  if (error) throw new Error(`dc_silent ${error.code ?? ""}`);
  return data === true;
}
function listView(r: any, head = ""): View {
  const list = r.items.map((i: any) => btn(`${i.k[0] === "t" ? "👥 " : ""}${i.name}`, `n:${i.on ? "off" : "on"}:${i.k}`, i.on ? 1 : 2, i.on ? "🔔" : "🔕"));
  const rows = [0, 2, 4, 6].map((n) => list.slice(n, n + 2)).filter((x) => x.length).map((x) => row(...x));
  const nav = [...(r.prev ? [btn("‹ Назад по списку", `n:prev:${r.items[0].k}`)] : []), ...(r.next ? [btn("Ещё игроки ›", `n:next:${r.items.at(-1).k}`)] : []), back];
  const text = r.items.length ? `О ком приходят уведомления. Нажми на игрока, чтобы отключить или включить. Галочка на сайте изменится сама.${r.live ? "" : "\n\nСейчас отправка в Discord выключена на трекере целиком."}` : "Сейчас уведомления не включены ни по одному игроку. Отметить, о ком сообщать, можно на трекере.";
  return { content: head ? `${head}\n\n${text}` : text, components: [...rows, row(...nav)] };
}
async function view(who: string, act: string, arg: string | undefined, shown: string[]): Promise<View> {
  if (act === "none" && arg === "yes") { await tracker(who, { act: "none" }); return menu(false, "Уведомления по игрокам отключены, галочки на сайте сняты. Сборы и новости клана продолжат приходить."); }
  if (act === "none") return { content: "Отключить уведомления по всем игрокам?\nГалочки снимутся и на сайте. Бот продолжит присылать сборы и новости клана.", components: [row(btn("Да, отключить", "n:none:yes", 1), back)] };
  if (act === "stop" && arg === "yes") { await silent(who, true); await tracker(who, { act: "stop" }); return menu(true); }
  if (act === "stop") return { content: "Остановить бота совсем?\nВ личку Discord не придёт ничего: ни сборы, ни новости клана. Если мешают только игроки, отключи их.", components: [row(btn("Отключить только игроков", "n:none", 1, "🔕"), back), row(btn("остановить", "n:stop:yes"))] };
  if (act === "start") { await silent(who, false); return menu(false, "Бот снова работает. Уведомления об игроках включи на трекере: колокольчик, галочка Discord."); }
  if (act === "menu" || act === "open") return menu(await silent(who));
  const press = act === "on" || act === "off", r = await tracker(who, { act, item: arg, keep: press ? shown : undefined });
  return listView(r, press && r.name ? `**${md(r.name)}**: уведомления ${act === "on" ? "включены" : "отключены"}${r.note ? `. ${md(r.note)}` : ""}` : "");
}
// Discord ждёт ответа 3 секунды, а трекер может думать дольше: сначала говорим «принято», потом меняем сообщение
async function later(x: any, job: Promise<View>) {
  const body = await job.catch((e) => { console.error("menu failed", (e as Error)?.message ?? "unknown"); return { content: "Не получилось. Попробуй ещё раз.", components: [row(back)] }; });
  const res = await fetch(`${DISCORD}/webhooks/${x.application_id}/${x.token}/messages/@original`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) console.error("menu answer", res?.status ?? "no answer");
  await res?.body?.cancel();
}

Deno.serve(async (req) => {
  const sign = req.headers.get("x-signature-ed25519") ?? "", time = req.headers.get("x-signature-timestamp") ?? "";
  if (req.method !== "POST" || !/^[0-9a-f]{128}$/i.test(sign) || !/^\d{1,12}$/.test(time)) return reply({ error: "Нет доступа" }, 401);
  const raw = await req.text();
  const k = await appKey().catch(() => null);
  const real = k && await crypto.subtle.verify("Ed25519", k, bytes(sign), new TextEncoder().encode(time + raw)).catch(() => false);
  if (!real || Math.abs(Date.now() / 1000 - Number(time)) > 300) return reply({ error: "Нет доступа" }, 401);

  const x = JSON.parse(raw);
  if (x.type === 1) return reply({ type: 1 });
  // 64: ответ видит только тот, кто нажал
  const say = (content: string) => reply({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
  const n = x.type === 2 && x.data?.name === "menu" ? ["", "open"] : x.type === 3 ? String(x.data?.custom_id ?? "").match(/^n:(open|menu|list|none|stop|start|on|off|prev|next)(?::(yes|p\d{1,18}|t[0-9a-f]{16}))?$/) : null;
  const me = x.member?.user?.id ?? x.user?.id;
  if (n && me) {
    const shown = (x.message?.components ?? []).flatMap((r: any) => r.components ?? []).map((c: any) => String(c.custom_id ?? "").match(/^n:(?:on|off):(.+)$/)?.[1]).filter(Boolean);
    (globalThis as any).EdgeRuntime.waitUntil(later(x, view(String(me), n[1], n[2], shown)));
    // 5: новое сообщение, его видит только нажавший. 6: меняем само меню
    return reply(n[1] === "open" ? { type: 5, data: { flags: 64 } } : { type: 6 });
  }
  const m = x.type === 3 ? String(x.data?.custom_id ?? "").match(/^m:([0-9a-f-]{36}):(yes|maybe|no)$/) : null;
  const who = x.member?.user?.id ?? x.user?.id;
  if (!m || !who) return say("Эта кнопка больше не работает.");
  const { data, error } = await db.rpc("meet_press", { p_who: String(who), p_id: m[1], p_answer: m[2], p_chat: String(x.channel_id ?? ""), p_msg: String(x.message?.id ?? "") });
  if (error) console.error("meet_press failed", error.code ?? "error");
  if (error || !data?.ok || !data.face) return say(error ? "Не получилось записать ответ. Попробуй ещё раз." : data.text);
  // 7: меняем само сообщение, под которым нажали
  return reply({ type: 7, data: { content: data.face.text, components: keys(m[1], data.face), allowed_mentions: { parse: [] } } });
});
