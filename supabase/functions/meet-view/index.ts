// Сообщения о сборе, которые меняются от ответов: в личке отмечена нажатая кнопка, в чате видно, кто идёт.
// Зовёт сама база сразу после ответа. Новых сообщений не шлёт, только правит отправленные ботом
import { createClient } from "npm:@supabase/supabase-js@2";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ANSWERS = [["yes", "Буду", "✅", 3], ["maybe", "Может быть", "🤔", 2], ["no", "Не буду", "❌", 4]] as const;
const label = (t: any, k: string, name: string, mark: string) => t.count ? `${name} · ${t.count[k]}` : t.mine === k ? `${mark} ${name}` : name;

// true: готово или править уже нечего, false: попробовать ещё раз
async function telegram(t: any): Promise<boolean> {
  // Метка времени: Telegram сам показывает её по часам того, кто читает. Старые приложения покажут исходный текст
  const at = t.when ? t.text.indexOf(`\n${t.when.text}`) : -1;
  const marks = at < 0 ? {} : { [t.caption ? "caption_entities" : "entities"]: [{ type: "date_time", offset: at + 1, length: t.when.text.length, unix_time: t.when.unix, date_time_format: "wDt" }] };
  const body = { chat_id: t.msgs.c, message_id: t.msgs.m.at(-1), [t.caption ? "caption" : "text"]: t.text, ...marks, reply_markup: { inline_keyboard: [ANSWERS.map(([k, name, mark]) => ({ text: label(t, k, name, mark), callback_data: `m:${t.meet}:${k}` }))] } };
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`https://api.telegram.org/bot${Deno.env.get("TELEGRAM_BOT_TOKEN")?.trim()}/${t.caption ? "editMessageCaption" : "editMessageText"}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(12_000),
    }).then((x) => x.json()).catch(() => null);
    if (!r) return false;
    if (r.ok && at >= 0 && !(r.result?.entities ?? r.result?.caption_entities ?? []).some((e: any) => e.type === "date_time")) console.error("telegram edit: no date mark");
    if (r.ok || r.error_code === 400 || r.error_code === 403) {
      if (!r.ok && !/not modified/i.test(r.description ?? "")) console.error("telegram edit", r.error_code, String(r.description ?? "").slice(0, 80));
      return true;
    }
    const wait = r.parameters?.retry_after ?? 0;
    if (r.error_code !== 429 || wait > 20) return false;
    await sleep(wait * 1000 + 200);
  }
  return false;
}
async function discord(t: any): Promise<boolean> {
  const components = [{ type: 1, components: ANSWERS.map(([k, name, mark, style]) => ({ type: 2, style: t.mine && t.mine !== k ? 2 : t.mine === k && k === "maybe" ? 1 : style, label: label(t, k, name, mark), custom_id: `m:${t.meet}:${k}` })) }];
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`https://discord.com/api/v10/channels/${t.msgs.c}/messages/${t.msgs.m.at(-1)}`, {
      method: "PATCH", body: JSON.stringify({ content: t.text, allowed_mentions: { parse: [] }, ...(t.buttons ? { components } : {}) }), signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")?.trim()}`, "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)", "Content-Type": "application/json" },
    }).catch(() => null);
    if (!r) return false;
    await r.body?.cancel();
    if (r.status < 500 && r.status !== 429) { if (!r.ok) console.error("discord edit", r.status); return true; }
    const wait = Number(r.headers.get("retry-after") ?? 1);
    if (r.status !== 429 || wait > 20) return false;
    await sleep(wait * 1000 + 200);
  }
  return false;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const { data: ok } = await db.rpc("discord_cron_ok", { token: req.headers.get("x-cron-token") ?? "" });
  if (ok !== true) return reply({ error: "Нет доступа" }, 403);
  const until = Date.now() + 50_000;
  let done = 0;
  // Пока правили, могли ответить ещё: берём, пока очередь не кончится
  while (Date.now() < until) {
    const { data: list, error } = await db.rpc("face_take", { p_limit: 10 });
    if (error) { console.error("face_take failed", error.code ?? "error"); return reply({ error: "Не удалось" }, 500); }
    if (!list?.length) break;
    for (const t of list) {
      const good = Date.now() < until + 10_000 ? await (t.via === "telegram" || t.via === "chat_tg" ? telegram(t) : discord(t)) : false;
      await db.rpc("face_done", { p_notice: t.notice, p_to: t.to, p_via: t.via, p_ok: good });
      if (good) done++;
      await sleep(60);
    }
  }
  return reply({ done });
});
