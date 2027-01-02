// Бот Telegram: привязка людей, учёт людей в чатах клана, удаление и приглашения по решению админа,
// вход и уведомления трекера игроков,
// рассылка уведомлений в личку и чаты Telegram и Discord, ответы на сборы кнопками. Тексты сообщений из чата не читает и не хранит.
// Ключи лежат в секретах TELEGRAM_BOT_TOKEN и DISCORD_BOT_TOKEN и в браузер не попадают.
import { createClient } from "npm:@supabase/supabase-js@2";

const DISCORD = "https://discord.com/api/v10";
const SITE = "https://smithmaksss-cmyk.github.io/SPQR/";
const WORK_MS = 105_000;
// Discord не любит, когда бот быстро открывает много личных чатов
const DISCORD_PAUSE = 1_200;
const TELEGRAM_PAUSE = 80;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const token = () => Deno.env.get("TELEGRAM_BOT_TOKEN")?.trim() ?? "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sql(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code ?? "error"}`);
  return data;
}

class TgError extends Error {
  constructor(message: string, public code = 0) { super(message); }
}
async function tg(method: string, body: Record<string, unknown> | FormData = {}): Promise<any> {
  const form = body instanceof FormData;
  for (let attempt = 0; ; attempt++) {
    let r: any;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
        method: "POST", body: form ? body as FormData : JSON.stringify(body), headers: form ? {} : { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(form ? 40_000 : 12_000),
      });
      r = await res.json();
    } catch {
      // В тексте сетевой ошибки может быть адрес с ключом бота, поэтому свой текст
      throw new TgError("Telegram не отвечает");
    }
    if (r.ok) return r.result;
    const wait = r.parameters?.retry_after ?? 0;
    if (r.error_code === 429 && attempt < 2 && wait <= 20) { await sleep(wait * 1000 + 200); continue; }
    if (r.error_code === 401 || r.error_code === 404) throw new TgError("Telegram не принял ключ бота. Проверь секрет TELEGRAM_BOT_TOKEN", 401);
    throw new TgError(String(r.description ?? "ошибка").slice(0, 200), r.error_code);
  }
}

type Sent = "sent" | "closed" | "error" | "wait";
// Номера отправленного: по ним письмо потом можно убрать или поправить
type Msgs = { c: string; m: (string | number)[] };
type Out = { state: Sent; msgs?: Msgs };
type Pic = { bytes: Uint8Array; file?: string };

// Ответы на сбор. Кто нажал, Telegram и Discord сообщают сами, поэтому кнопки у всех одинаковые
const ANSWERS = [["yes", "Буду", 3], ["maybe", "Может быть", 2], ["no", "Не буду", 4]] as const;
const tgMeet = (id: string) => [ANSWERS.map(([k, text]) => ({ text, callback_data: `m:${id}:${k}` }))];
const dcMeet = (id: string) => [{ type: 1, components: ANSWERS.map(([k, label, style]) => ({ type: 2, style, label, custom_id: `m:${id}:${k}` })) }];

/* ---------- Отправка в личку ---------- */
async function toTelegram(chat: string, text: string, pics: Pic[], buttons?: unknown[][]): Promise<Out> {
  const keys = buttons ? { reply_markup: { inline_keyboard: buttons } } : {};
  const sent: Msgs = { c: chat, m: [] };
  try {
    // Подпись к картинке у Telegram до 1024 знаков, длинный текст идёт следом отдельно
    const caption = pics.length && text.length <= 1000 ? text : "";
    if (pics.length) {
      const form = new FormData();
      form.append("chat_id", chat);
      const src = (p: Pic, i: number) => {
        if (p.file) return p.file;
        form.append(`p${i}`, new Blob([p.bytes], { type: "image/jpeg" }), `spqr-${i + 1}.jpg`);
        return `attach://p${i}`;
      };
      const biggest = (m: any) => m?.photo?.at(-1)?.file_id;
      if (pics.length === 1) {
        form.append("photo", src(pics[0], 0));
        if (caption) form.append("caption", caption);
        const made = await tg("sendPhoto", form);
        sent.m.push(made.message_id);
        pics[0].file = biggest(made) ?? pics[0].file;
      } else {
        form.append("media", JSON.stringify(pics.map((p, i) => ({ type: "photo", media: src(p, i), ...(i === 0 && caption ? { caption } : {}) }))));
        const made = await tg("sendMediaGroup", form);
        pics.forEach((p, i) => { p.file = biggest(made[i]) ?? p.file; });
        sent.m.push(...made.map((x: any) => x.message_id));
      }
    }
    if (text && !caption) sent.m.push((await tg("sendMessage", { chat_id: chat, text, ...keys })).message_id);
    return { state: "sent", msgs: sent };
  } catch (e) {
    const code = (e as TgError).code;
    if (code === 403) { await sql("tg_silent", { p_tg: chat }).catch(() => {}); return { state: "closed" }; }
    if (code === 400 && /chat not found|user is deactivated/i.test((e as Error).message)) return { state: "closed" };
    console.error("telegram send failed", code);
    return { state: "error" };
  }
}

// Discord присылает нажатия кнопок на отдельный адрес. Прописываем его один раз, чужой адрес не трогаем
let dcReady: boolean | null = null;
async function discordButtons(s: any): Promise<boolean> {
  if (s.dc_buttons) return true;
  if (dcReady !== null) return dcReady;
  dcReady = false;
  const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/discord-buttons`;
  const app = async (method: string, body?: unknown) => {
    const res = await fetch(`${DISCORD}/applications/@me`, {
      method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")?.trim()}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, "Content-Type": "application/json" },
    });
    if (!res.ok) throw new Error(`discord app ${res.status}`);
    return await res.json();
  };
  try {
    const now = await app("GET");
    if (now.interactions_endpoint_url && now.interactions_endpoint_url !== url) { console.error("discord buttons: another endpoint is set"); return false; }
    // Сначала ключ: Discord тут же проверит адрес подписанным запросом
    await sql("discord_app_set", { p_key: now.verify_key, p_on: false });
    await app("PATCH", { interactions_endpoint_url: url });
    await sql("discord_app_set", { p_key: now.verify_key, p_on: true });
    dcReady = true;
    known = null;
  } catch (e) { console.error("discord buttons failed", (e as Error)?.message ?? "unknown"); }
  return dcReady;
}

// room: писать в чат, а не в личку
async function toDiscord(user: string, text: string, pics: Pic[], components?: unknown[], room = false): Promise<Out> {
  const key = Deno.env.get("DISCORD_BOT_TOKEN")?.trim();
  if (!key) return { state: "error" };
  const post = async (path: string, make: () => BodyInit, json: boolean) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(DISCORD + path, {
        method: "POST", body: make(), signal: AbortSignal.timeout(json ? 10_000 : 40_000),
        headers: { Authorization: `Bot ${key}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, ...(json ? { "Content-Type": "application/json" } : {}) },
      });
      const wait = Number(res.headers.get("retry-after") ?? 1);
      if (res.status === 429 && attempt < 2 && wait <= 20) { await sleep(wait * 1000 + 200); continue; }
      return res;
    }
  };
  try {
    const ch = room ? null : await post("/users/@me/channels", () => JSON.stringify({ recipient_id: user }), true);
    if (ch && !ch.ok) {
      const why = (await ch.json().catch(() => null))?.code;
      // 40003: слишком быстро открываем личные чаты. Возвращаем в очередь и делаем паузу
      if (ch.status === 429 || why === 40003) return { state: "wait" };
      return { state: ch.status === 400 || ch.status === 403 ? "closed" : "error" };
    }
    const id = ch ? (await ch.json()).id : user;
    const payload = { content: text, allowed_mentions: { parse: [] }, ...(components ? { components } : {}), ...(pics.length ? { attachments: pics.map((_, i) => ({ id: i, filename: `spqr-${i + 1}.jpg` })) } : {}) };
    const res = await post(`/channels/${id}/messages`, () => {
      if (!pics.length) return JSON.stringify(payload);
      const form = new FormData();
      pics.forEach((p, i) => form.append(`files[${i}]`, new Blob([p.bytes], { type: "image/jpeg" }), `spqr-${i + 1}.jpg`));
      form.append("payload_json", JSON.stringify(payload));
      return form;
    }, !pics.length);
    if (res.ok) { const made = await res.json().catch(() => null); return { state: "sent", msgs: made?.id ? { c: id, m: [made.id] } : undefined }; }
    if (res.status === 429) return { state: "wait" };
    return { state: res.status === 403 ? "closed" : "error" };
  } catch {
    return { state: "error" };
  }
}

/* ---------- Уборка: удалить письмо или поправить его на месте ---------- */
async function clean(t: any): Promise<string> {
  const { c, m } = t.msgs as Msgs, last = m.at(-1);
  if (!m.length) return "fail";
  if (t.via === "telegram" || t.via === "chat_tg") {
    // Подпись стоит под единственной картинкой, иначе текст идёт отдельным письмом
    const change = (text: string, buttons?: unknown) => tg(t.pics > 0 && m.length === 1 ? "editMessageCaption" : "editMessageText", { chat_id: c, message_id: last, ...(t.pics > 0 && m.length === 1 ? { caption: text } : { text }), ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });
    const same = (e: unknown) => /not modified/i.test((e as Error).message), lost = (e: unknown) => (e as TgError).code === 403 || /not found|MESSAGE_ID_INVALID|deactivated/i.test((e as Error).message);
    if (t.op === "edit") {
      try { await change(t.text, t.meet ? tgMeet(t.meet) : undefined); } catch (e) { if (lost(e)) return "fail"; if (!same(e)) return "retry"; }
      return "fixed";
    }
    try { await tg("deleteMessages", { chat_id: c, message_ids: m }); return "done"; } catch (e) {
      if (/not found/i.test((e as Error).message)) return "done";
      if (lost(e)) return "fail";
      if ((e as TgError).code !== 400) return "retry";
    }
    // Письму больше двух суток: Telegram его удалить не даёт, поэтому оставляем одну короткую строку
    try { await change(t.text); } catch (e) { if (!same(e)) return "fail"; }
    return "edit";
  }
  const call = async (method: string, id: string | number, body?: unknown) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${DISCORD}/channels/${c}/messages/${id}`, {
        method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")?.trim()}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, ...(body ? { "Content-Type": "application/json" } : {}) },
      });
      const wait = Number(res.headers.get("retry-after") ?? 1);
      await res.body?.cancel();
      if (res.status === 429 && attempt < 2 && wait <= 20) { await sleep(wait * 1000 + 200); continue; }
      return res.status;
    }
  };
  try {
    if (t.op === "edit") {
      const code = await call("PATCH", last!, { content: t.text, allowed_mentions: { parse: [] } });
      return code < 300 ? "fixed" : code === 404 || code === 403 ? "fail" : "retry";
    }
    for (const id of m) { const code = await call("DELETE", id); if (code >= 300 && code !== 404) return code === 403 ? "fail" : "retry"; }
    return "done";
  } catch { return "retry"; }
}
async function sweep(until: number) {
  while (Date.now() < until) {
    const list: any[] = (await sql("erase_take", { p_limit: 10 })) ?? [];
    if (!list.length) return;
    for (const t of list) {
      const how = Date.now() < until + 10_000 ? await clean(t).catch(() => "retry") : "retry";
      await sql("erase_done", { p_notice: t.notice, p_to: t.to, p_via: t.via, p_how: how });
      await sleep(TELEGRAM_PAUSE);
    }
    // Меньше десяти: очередь кончилась
    if (list.length < 10) return;
  }
}

// Сначала убираем ненужное, потом шлём новое. Не успели за раз, продолжит расписание
async function work() {
  const until = Date.now() + WORK_MS;
  await sweep(Date.now() + 40_000).catch((e) => console.error("sweep failed", (e as Error)?.message ?? "unknown"));
  await post(until);
  // Новое письмо о сборе встаёт на место прошлого
  await sweep(until).catch((e) => console.error("sweep failed", (e as Error)?.message ?? "unknown"));
}
async function post(until: number) {
  const shelf = new Map<string, Pic[]>();
  const load = async (paths: string[]) => {
    const k = paths.join();
    if (!shelf.has(k)) {
      const list: Pic[] = [];
      for (const p of paths) {
        const { data, error } = await db.storage.from("pictures").download(p);
        if (error || !data) throw new Error("picture");
        list.push({ bytes: new Uint8Array(await data.arrayBuffer()) });
      }
      shelf.set(k, list);
    }
    return shelf.get(k)!;
  };
  let rest = 0;
  while (Date.now() < until) {
    const list: any[] = await sql("notice_take", { p_limit: 5 });
    if (!list.length) return;
    const s = await state();
    if (list.some((t) => t.meet && t.via.endsWith("tg") || t.meet && t.via === "telegram") && (s.hook_version ?? 1) < HOOK) await hook(s).catch(() => {});
    const dc = list.some((t) => t.meet && (t.via === "discord" || t.via === "chat_dc")) && await discordButtons(s);
    for (const t of list) {
      let out: Out = { state: "wait" };
      if (Date.now() < until + 20_000 && !rest) {
        try {
          const pics = t.pictures.length ? await load(t.pictures) : [];
          const keys = t.meet ? tgMeet(t.meet) : undefined;
          if (t.via === "chat_tg") { out = await toTelegram(t.to, t.body, pics, keys); await sleep(TELEGRAM_PAUSE); }
          else if (t.via === "telegram") { out = t.tg_id && t.started ? await toTelegram(t.tg_id, t.body, pics, keys) : { state: "closed" }; await sleep(TELEGRAM_PAUSE); }
          else { out = await toDiscord(t.to, t.body, pics, t.meet && dc ? dcMeet(t.meet) : undefined, t.via === "chat_dc"); if (out.state === "wait") rest = 1; await sleep(DISCORD_PAUSE); }
        } catch { out = { state: "error" }; }
      }
      await sql("notice_done", { p_notice: t.notice, p_to: t.to, p_via: t.via, p_state: out.state, p_msgs: out.msgs ?? null });
    }
    // Discord попросил притормозить: остальное заберёт запуск по расписанию
    if (rest) return;
  }
}

/* ---------- События из Telegram ---------- */
const nameOf = (u: any) => [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || String(u.id);
const seat = (u: any, inside: boolean, more: Record<string, unknown> = {}) => ({ tg_id: u.id, name: nameOf(u), username: u.username ?? null, inside, ...more });
const isIn = (m: any) => ["creator", "administrator", "member"].includes(m?.status) || (m?.status === "restricted" && m.is_member === true);
const isOut = (m: any) => m?.status === "kicked";
const isBoss = (m: any) => ["creator", "administrator"].includes(m?.status);

let known: { at: number; value: any } | null = null;
async function state(fresh = false) {
  if (!known || fresh || Date.now() - known.at > 30_000) known = { at: Date.now(), value: await sql("tg_state") };
  return known.value;
}
const recent = new Map<string, number>();
const isRoom = (s: any, chat: unknown) => String(chat) === s.main_chat || (s.rooms ?? []).includes(String(chat));

async function chatInfo(chat: any, me: any, old?: number) {
  await sql("tg_chat_seen", {
    p_chat: chat.id, p_title: chat.title ?? "", p_in: isIn(me), p_ban: me?.status === "administrator" && !!me.can_restrict_members,
    p_invite: me?.status === "administrator" && !!me.can_invite_users, p_old: old ?? null,
  });
  known = null;
}

const consentLine = (s: any) => (s.site_links === true ? `\n\nПравила и согласие на обработку данных: ${SITE}#/consent` : "");
// Сидит ли человек в основном чате прямо сейчас
async function seatNow(s: any, user: any) {
  if (!s.main_chat) return;
  const now = await tg("getChatMember", { chat_id: s.main_chat, user_id: user.id }).catch(() => null);
  if (now) await sql("tg_seen", { p_chat: s.main_chat, p_rows: [seat(now.user ?? user, isIn(now), { boss: isBoss(now) })] });
}

// Отметка «последний раз в сети». Боту Telegram этого не говорит, поэтому судим по тому, что человек делает сам
const active = (id: number, how: string) => sql("tg_active", { p_tg: id, p_how: how }).catch(() => null);

/* ---------- Трекер игроков: вход аккаунтом сайта и уведомления ---------- */
// Отдельный сайт со своей базой. Мы только проверяем роль в клане и передаём сообщения
const TRACKER = "https://rlhlyzhqyvzfaqqrbokh.supabase.co/functions/v1/api";
async function toTracker(body: Record<string, unknown>): Promise<void> {
  const k = await sql("tracker_key");
  const res = await fetch(TRACKER, { method: "POST", headers: { "Content-Type": "application/json", "x-bot": k.secret }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  await res.body?.cancel();
}
const TRACKER_MENU = "https://rlhlyzhqyvzfaqqrbokh.supabase.co/functions/v1/bot-menu";
async function trackerMenu(who: string, more: Record<string, unknown> = {}): Promise<any> {
  const k = await sql("tracker_key");
  const res = await fetch(TRACKER_MENU, { method: "POST", headers: { "Content-Type": "application/json", "x-bot": k.secret }, body: JSON.stringify({ via: "telegram", who, ...more }), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`tracker menu ${res.status}`); }
  return await res.json();
}
// Запросы самого трекера: чей это вход на сайт, у кого остался доступ и кому что отправить
async function onTracker(req: Request) {
  const body: any = await req.json().catch(() => null), isId = (x: unknown) => /^\d{1,25}$/.test(String(x));
  if (body?.action === "who" && typeof body.jwt === "string" && body.jwt.length < 5000) {
    const { data } = await db.auth.getUser(body.jwt).catch(() => ({ data: null as any }));
    if (!data?.user) return reply({ signed: false });
    return reply({ signed: true, who: (await sql("tracker_people", { p_user: data.user.id }))[0] ?? null });
  }
  if (body?.action === "access" && Array.isArray(body.ids) && body.ids.length <= 1000 && body.ids.every((x: unknown) => /^\d{5,25}$/.test(String(x)))) return reply({ ok: await sql("tracker_people", { p_discords: body.ids }), clan: await sql("tracker_clan") });
  // Нажатия в трекере для общей статистики
  if (body?.action === "usage" && isId(body.who) && Array.isArray(body.records) && body.records.length <= 100) return reply({ taken: await sql("tracker_usage", { p_discord: String(body.who), p_records: body.records }) });
  if (body?.action === "erase" && Array.isArray(body.list) && body.list.length <= 60 && body.list.every((x: any) => isId(x?.to) && isId(x.id) && (x.text === undefined || typeof x.text === "string" && x.text))) return reply({ done: await trackerErase(body.list) });
  if (body?.action !== "send" || !Array.isArray(body.list) || body.list.length > 50 || !body.list.every((x: any) => isId(x?.to) && typeof x.text === "string" && x.text)) return reply({ error: "Неверный запрос" }, 400);
  // Пишем только своим: даже с ключом трекера посторонним ничего не отправить
  const inTg = body.list.filter((x: any) => x.via !== "discord"), inDc = body.list.filter((x: any) => x.via === "discord"), ours = await sql("tracker_people", { p_tgs: inTg.map((x: any) => x.to), p_discords: inDc.map((x: any) => x.to) });
  const tgs = new Set(ours.map((x: any) => x.tg)), discords = new Set(ours.map((x: any) => x.discord)), closed: string[] = [], failed: string[] = [], dcClosed: string[] = [], dcFailed: string[] = [];
  // Номера отправленного в том же порядке: по ним сообщение потом можно убрать
  const ids: (string | null)[] = body.list.map(() => null);
  const toTg = async () => { for (const x of inTg) {
    const { to, text } = x;
    if (!tgs.has(String(to)) || !token()) { failed.push(String(to)); continue; }
    try { ids[body.list.indexOf(x)] = String((await tg("sendMessage", { chat_id: to, text: text.slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true } })).message_id); }
    catch (e) { ((e as TgError).code === 403 || /chat not found|deactivated/i.test((e as Error).message) ? closed : failed).push(String(to)); }
    await sleep(TELEGRAM_PAUSE);
  } };
  // Discord медленнее, поэтому идёт отдельно и Telegram не задерживает
  const toDc = async () => { const keys = inDc.length > 0 && await discordButtons(await state()).catch(() => false); for (const [i, x] of inDc.entries()) {
    const { to, text } = x;
    if (!discords.has(String(to))) { dcFailed.push(String(to)); continue; }
    if (i) await sleep(300);
    const { state, msgs } = await toDiscord(String(to), text.slice(0, 1900), [], keys ? DC_MENU : undefined);
    if (msgs) ids[body.list.indexOf(x)] = String(msgs.m[0]);
    if (state !== "sent") (state === "closed" ? dcClosed : dcFailed).push(String(to));
  } };
  await Promise.all([toTg(), toDc()]);
  return reply({ closed, failed, dcClosed, dcFailed, ids });
}
// Игрока убрали из трекера: удаляем сообщения о нём или переписываем без него. Только в личках, чужие чаты не трогаем
async function trackerErase(list: { via?: string; to: string; id: string; text?: string }[]): Promise<boolean[]> {
  const done = list.map(() => false), until = Date.now() + 25_000, gone = (e: unknown) => /not found|not modified|can't be deleted|MESSAGE_ID_INVALID|deactivated/i.test((e as Error).message) || (e as TgError).code === 403;
  const edit = (x: { to: string; id: string }, text: string) => tg("editMessageText", { chat_id: x.to, message_id: Number(x.id), text: text.slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  const inTg = async () => { for (const [i, x] of list.entries()) {
    if (x.via === "discord" || Date.now() > until) continue;
    try {
      if (x.text) await edit(x, x.text);
      else await tg("deleteMessage", { chat_id: x.to, message_id: Number(x.id) });
      done[i] = true;
    } catch (e) { done[i] = gone(e); }
    await sleep(TELEGRAM_PAUSE);
  } };
  const call = (path: string, method: string, body?: unknown) => fetch(DISCORD + path, { method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")?.trim()}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, "Content-Type": "application/json" } });
  const inDc = async () => {
    const rooms = new Map<string, string>();
    for (const [i, x] of list.entries()) {
      if (x.via !== "discord" || Date.now() > until) continue;
      try {
        if (!rooms.has(x.to)) { const r = await call("/users/@me/channels", "POST", { recipient_id: x.to }); rooms.set(x.to, r.ok ? String((await r.json()).id) : ""); }
        if (!rooms.get(x.to)) continue;
        const r = await call(`/channels/${rooms.get(x.to)}/messages/${x.id}`, x.text ? "PATCH" : "DELETE", x.text ? { content: x.text.slice(0, 1900), allowed_mentions: { parse: [] } } : undefined);
        await r.body?.cancel();
        done[i] = r.ok || r.status === 404;
        if (r.status === 429) await sleep(Math.min(10, Number(r.headers.get("retry-after") ?? 1)) * 1000);
      } catch { /* попробуем в следующий раз */ }
      await sleep(250);
    }
  };
  await Promise.all([inTg(), inDc()]);
  return done;
}
async function trackerOk(key: string) {
  const mark = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const k = await sql("tracker_key").catch(() => null);
  return !!k?.peer && same(mark, k.peer);
}

/* ---------- Меню ---------- */
type Key = { text: string; callback_data?: string; url?: string; style?: string };
// Под сообщением в Discord: там кнопки меню у поля ввода нет
const DC_MENU = [{ type: 1, components: [{ type: 2, style: 2, label: "Меню", custom_id: "n:open" }] }];
const MENU_TEXT = "Меню бота SPQR\n\nМешают уведомления об игроках? Отключи только их. Сборы и новости клана продолжат приходить.";
// Остановка без цвета и вполовину уже: главное здесь игроки
const MENU: Key[][] = [
  [{ text: "🔔 Уведомления по игрокам", callback_data: "n:list", style: "primary" }],
  [{ text: "🔕 Отключить по всем игрокам", callback_data: "n:none" }],
  [{ text: "🌐 Сайт SPQR", url: SITE }, { text: "остановить бота", callback_data: "n:stop" }],
];
const NOBODY = "Сейчас уведомления не включены ни по одному игроку. Отметить, о ком сообщать, можно на трекере.";
const listKeys = (r: any): Key[][] => [
  ...r.items.map((x: any) => [{ text: `${x.on ? "🔔" : "🔕"} ${x.k[0] === "t" ? "👥 " : ""}${x.name}`.slice(0, 64), callback_data: `n:${x.on ? "off" : "on"}:${x.k}` }]),
  ...(r.prev || r.next ? [[...(r.prev ? [{ text: "‹ Назад по списку", callback_data: `n:prev:${r.items[0].k}` }] : []), ...(r.next ? [{ text: "Ещё игроки ›", callback_data: `n:next:${r.items.at(-1).k}` }] : [])]] : []),
  [{ text: "← Меню", callback_data: "n:menu" }],
];
const listText = (r: any) => (r.items.length ? `О ком приходят уведомления. Нажми на игрока, чтобы отключить или включить. Галочка на сайте изменится сама.${r.live ? "" : "\n\nСейчас отправка в Telegram выключена на трекере целиком."}` : NOBODY);
const showMenu = (chat: number, text = MENU_TEXT) => tg("sendMessage", { chat_id: chat, text, reply_markup: { inline_keyboard: MENU } });

async function onMenu(c: any) {
  const m = String(c.data).match(/^n:(menu|list|none|stop|on|off|prev|next)(?::(yes|p\d{1,18}|t[0-9a-f]{16}))?$/), who = String(c.from.id), chat = c.message?.chat;
  // Меню живёт только в личке, и нажимает его только её хозяин
  if (!m || chat?.type !== "private") return void await tg("answerCallbackQuery", { callback_query_id: c.id }).catch(() => {});
  const [, act, arg] = m;
  let text = MENU_TEXT, keys = MENU, toast = "";
  try {
    if (act === "none" && arg === "yes") { await trackerMenu(who, { act: "none" }); text = "Уведомления по игрокам отключены, галочки на сайте сняты. Сборы и новости клана продолжат приходить."; toast = "Отключено"; }
    else if (act === "none") { text = "Отключить уведомления по всем игрокам?\n\nГалочки снимутся и на сайте. Бот продолжит присылать сборы и новости клана."; keys = [[{ text: "Да, отключить", callback_data: "n:none:yes" }], [{ text: "← Меню", callback_data: "n:menu" }]]; }
    else if (act === "stop" && arg === "yes") { await stopBot(c.from.id); text = STOPPED; keys = []; }
    else if (act === "stop") { text = "Остановить бота совсем?\n\nНе придёт ничего: ни сборы, ни новости клана. Если мешают только игроки, отключи их."; keys = [[{ text: "🔕 Отключить только игроков", callback_data: "n:none", style: "primary" }], [{ text: "← Меню", callback_data: "n:menu" }, { text: "остановить", callback_data: "n:stop:yes" }]]; }
    else if (act !== "menu") {
      const press = act === "on" || act === "off", keep = press ? (c.message.reply_markup?.inline_keyboard ?? []).flat().map((x: any) => String(x.callback_data ?? "").match(/^n:(?:on|off):(.+)$/)?.[1]).filter(Boolean) : undefined;
      const r = await trackerMenu(who, { act, item: arg, keep });
      text = listText(r); keys = listKeys(r);
      if (press) toast = `${r.name ? `${r.name}: ` : ""}уведомления ${act === "on" ? "включены" : "отключены"}${r.note ? `. ${r.note}` : ""}`;
    }
  } catch (e) {
    console.error("menu failed", (e as Error)?.message ?? "unknown");
    return void await tg("answerCallbackQuery", { callback_query_id: c.id, text: "Не получилось. Попробуй ещё раз", show_alert: true }).catch(() => {});
  }
  await tg("answerCallbackQuery", { callback_query_id: c.id, ...(toast ? { text: toast.slice(0, 190) } : {}) }).catch(() => {});
  await tg("editMessageText", { chat_id: chat.id, message_id: c.message.message_id, text, reply_markup: { inline_keyboard: keys } }).catch((e) => { if (!/not modified/i.test((e as Error).message)) throw e; });
}
const STOPPED = "Бот остановлен. Включить снова: /start";
async function stopBot(id: number) {
  await sql("tg_silent", { p_tg: id });
  // Отключил бота, значит, и из трекера писать не нужно
  await toTracker({ action: "stop", tg_id: String(id) }).catch(() => {});
}

// Нажали кнопку под сообщением
async function onButton(c: any) {
  await active(c.from.id, "button");
  if (String(c.data ?? "").startsWith("n:")) return await onMenu(c);
  const m = String(c.data ?? "").match(/^m:([0-9a-f-]{36}):(yes|maybe|no)$/);
  const r = m ? await sql("meet_reply", { p_via: "telegram", p_who: String(c.from.id), p_id: m[1], p_answer: m[2] }).catch(() => null) : null;
  await tg("answerCallbackQuery", { callback_query_id: c.id, text: (r?.text ?? "Не получилось записать ответ. Попробуй ещё раз").slice(0, 190), show_alert: !r?.ok });
}

async function onUpdate(u: any) {
  if (u.callback_query) return await onButton(u.callback_query);
  if (u.my_chat_member) {
    const { chat, from, new_chat_member: me } = u.my_chat_member;
    if (chat.type === "private") { if (me.status === "kicked") await sql("tg_silent", { p_tg: from.id }); return; }
    if (chat.type === "group" || chat.type === "supergroup") await chatInfo(chat, me);
    return;
  }
  const s = await state();
  if ((s.hook_version ?? 1) < HOOK) await hook(s).catch(() => {});
  if (u.chat_member) {
    const { chat, new_chat_member: m, invite_link } = u.chat_member;
    if (!isRoom(s, chat.id) || m.user.is_bot) return;
    await sql("tg_seen", { p_chat: chat.id, p_rows: [seat(m.user, isIn(m), { boss: isBoss(m), link: invite_link?.name ?? null, banned: isOut(m) })] });
    return;
  }
  if (u.message_reaction) {
    const r = u.message_reaction;
    if (r.user && !r.user.is_bot && r.new_reaction?.length && isRoom(s, r.chat.id)) await active(r.user.id, "reaction");
    return;
  }
  const m = u.message;
  if (!m) return;
  if (m.migrate_to_chat_id) {
    const id = m.migrate_to_chat_id;
    const me = await tg("getChatMember", { chat_id: id, user_id: Number(s.bot_id) }).catch(() => null);
    await chatInfo({ id, title: m.chat.title }, me, m.chat.id);
    return;
  }
  if (m.chat.type !== "private") {
    if (!isRoom(s, m.chat.id)) return;
    const rows = (m.new_chat_members ?? []).filter((x: any) => !x.is_bot).map((x: any) => seat(x, true));
    if (m.left_chat_member && !m.left_chat_member.is_bot) rows.push(seat(m.left_chat_member, false));
    // Написал в чат, значит, сидит в нём. Самого текста не касаемся
    else if (m.from && !m.from.is_bot && !m.sender_chat && Date.now() - (recent.get(`${m.chat.id}:${m.from.id}`) ?? 0) > 600_000) { recent.set(`${m.chat.id}:${m.from.id}`, Date.now()); rows.push(seat(m.from, true)); await active(m.from.id, "chat"); }
    if (rows.length) await sql("tg_seen", { p_chat: m.chat.id, p_rows: rows });
    return;
  }

  const say = (text: string) => tg("sendMessage", { chat_id: m.chat.id, text });
  const start = String(m.text ?? "").match(/^\/start(?:@\w+)?(?:\s+([0-9a-f]{32}))?\s*$/);
  if (start) {
    const r = await sql("tg_start", { p_code: start[1] ?? null, p_tg: m.from.id, p_name: nameOf(m.from), p_username: m.from.username ?? null });
    await active(m.from.id, "bot");
    // Пока сайт не открыт людям, ссылок на него бот не даёт
    const site = s.site_links === true;
    if (r.bad_code) return void await say(site ? `Ссылка устарела. Открой свой профиль на сайте и нажми «Привязать Telegram» ещё раз: ${SITE}#/me\nЕсли ссылку дал админ, попроси у него новую.` : "Ссылка устарела. Попроси у админа клана новую.");
    if (!r.on) return void await say(site ? `Привет! Это бот клана SPQR. Чтобы получать уведомления, открой свой профиль на сайте и нажми «Привязать Telegram»: ${SITE}#/me\n\nИли отправь админу клана свой Telegram ID, он привяжет сам: ${m.from.id}` : "Привет! Это бот клана SPQR. Уведомления подключает админ клана.");
    await showMenu(m.chat.id, `Готово, ${r.nick ?? nameOf(m.from)}! Сюда будут приходить уведомления клана SPQR. Настроить их можно здесь или командой /menu${consentLine(s)}`);
    await seatNow(s, m.from);
    return;
  }
  await active(m.from.id, "bot");
  if (/^\/id\b/.test(m.text ?? "")) return void await say(`Твой Telegram ID: ${m.from.id}`);
  if (/^\/stop\b/.test(m.text ?? "")) {
    await stopBot(m.from.id);
    return void await say(STOPPED);
  }
  await showMenu(m.chat.id, /^\/menu\b/.test(m.text ?? "") ? MENU_TEXT : "Я только присылаю уведомления и ответов не читаю. По делу пиши главам клана.");
}

/* ---------- Действия с сайта ---------- */
// Список событий, которые присылает Telegram. Добавил новое, подними версию: бот подпишется сам
const HOOK = 4;
// Команда /stop работает, но в списке её нет: случайно нажать не получится
const COMMANDS = [{ command: "menu", description: "Меню: уведомления и сайт" }, { command: "start", description: "Включить уведомления" }, { command: "id", description: "Узнать свой Telegram ID" }];
// Команда /menu в Discord. Ответ на неё видит только тот, кто её вызвал
async function discordCommand() {
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(DISCORD + path, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")?.trim()}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, "Content-Type": "application/json" } });
    if (!res.ok) { await res.body?.cancel(); throw new Error(`discord command ${res.status}`); }
    return await res.json();
  };
  const app = await call("/applications/@me");
  await call(`/applications/${app.id}/commands`, { name: "menu", type: 1, description: "Меню бота: уведомления и сайт", integration_types: [0], contexts: [0, 1] });
}
async function hook(s: any) {
  await tg("setWebhook", {
    url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram`, secret_token: s.secret, max_connections: 10,
    allowed_updates: ["message", "my_chat_member", "chat_member", "callback_query", "message_reaction"], drop_pending_updates: !s.connected_at,
  });
  await tg("setMyCommands", { commands: COMMANDS, scope: { type: "all_private_chats" } }).catch((e) => console.error("commands failed", (e as Error).message));
  await discordCommand().catch((e) => console.error((e as Error).message));
  await sql("tg_hooked", { p_version: HOOK });
  known = null;
}
async function setup() {
  const me = await tg("getMe");
  await hook(await state(true));
  await sql("tg_connected", { p_bot: me.id, p_username: me.username });
  known = null;
  return reply({ ok: true, bot: me.username });
}

// Сверить чат: права бота, админы и все, кого бот уже встречал. Списка участников Telegram ботам не даёт
async function check(id: string) {
  const s = await state(true), me = Number(s.bot_id);
  if (!id) return reply({ error: "Основной чат ещё не выбран" }, 409);
  if (!isRoom(s, id)) return reply({ error: "Бота нет в этом чате" }, 404);
  const chat = await tg("getChat", { chat_id: id });
  await chatInfo(chat, await tg("getChatMember", { chat_id: id, user_id: me }));
  const rows = (await tg("getChatAdministrators", { chat_id: id })).filter((a: any) => !a.user.is_bot).map((a: any) => seat(a.user, true, { boss: true }));
  const done = new Set(rows.map((r: any) => String(r.tg_id))), left = ((await sql("tg_known")) ?? []).filter((x: string) => !done.has(x)), until = Date.now() + 60_000;
  const one = async () => {
    for (let x = left.pop(); x && Date.now() < until; x = left.pop()) {
      const m = await tg("getChatMember", { chat_id: id, user_id: Number(x) }).catch((e) => { if (e.code === 400) return null; throw e; });
      if (m && !m.user.is_bot) rows.push(seat(m.user, isIn(m), { boss: isBoss(m), banned: isOut(m) }));
    }
  };
  await Promise.all([one(), one(), one(), one()]);
  await sql("tg_seen", { p_chat: id, p_rows: rows });
  // Бота в числе людей не считаем
  const total = await tg("getChatMemberCount", { chat_id: id }).then((n: number) => n - 1, () => null);
  await sql("tg_checked", { p_chat: id, p_total: total });
  return reply({ ok: true, total });
}
// Найти человека по ID или нику во всех чатах, если бот его ещё не видел
async function find(who: string) {
  const id = /^\d+$/.test(who) ? who : await sql("tg_by_name", { p_username: who.replace(/^@/, "") });
  if (!id) return reply({ error: "Этого ника бот ещё не встречал. Telegram разрешает искать по числовому ID" }, 404);
  const s = await state(true);
  let name = "", here = 0;
  for (const chat of s.rooms ?? []) {
    const m = await tg("getChatMember", { chat_id: chat, user_id: Number(id) }).catch((e) => { if (e.code === 400) return null; throw e; });
    if (!m || m.user.is_bot) continue;
    name = nameOf(m.user);
    if (isIn(m)) here++;
    await sql("tg_seen", { p_chat: chat, p_rows: [seat(m.user, isIn(m), { boss: isBoss(m), banned: isOut(m) })] });
  }
  return here ? reply({ ok: true, name, here }) : reply({ error: "В чатах клана такого человека нет" }, 404);
}

const RIGHTS = "Боту не хватает прав в чате. Сделай его админом чата с правами «Блокировка участников» и «Пригласительные ссылки»";
const rightsOr = (e: unknown, text: string) => (e instanceof TgError && /not enough rights|CHAT_ADMIN_REQUIRED|need administrator/i.test(e.message) ? RIGHTS : e instanceof TgError && !e.code ? e.message : text);

async function kick(user: string, id: number) {
  // База ещё раз сверяет: человек в чате, связан с Discord и гражданства у него сейчас нет
  const c = await sql("tg_kick_check", { p_user: user, p_tg: id });
  if (!c.admin) return reply({ error: "Нет доступа" }, 403);
  if (!c.ok) return reply({ error: "Этого человека удалять уже не нужно: обнови список" }, 409);
  try { await tg("banChatMember", { chat_id: c.chat, user_id: id }); } catch (e) { return reply({ error: rightsOr(e, "Telegram не дал удалить этого человека") }, 502); }
  await sql("tg_kicked", { p_tg: id, p_by: c.by });
  return reply({ ok: true });
}

// Исключить из выбранных чатов. back: человек сможет вернуться по ссылке
async function out(user: string, id: number, chats: number[], back: boolean, reason: string) {
  const c = await sql("tg_out_check", { p_user: user, p_tg: id, p_chats: chats });
  if (!c) return reply({ error: "Бот не знает этого человека: обнови список" }, 404);
  const done: string[] = [], bad: string[] = [];
  for (const chat of c.chats) {
    if (chat.boss) { bad.push(`${chat.title}: админа чата Telegram исключить не даст, сначала сними с него права`); continue; }
    if (!chat.inside) { bad.push(`${chat.title}: человека там уже нет`); continue; }
    try {
      await tg("banChatMember", { chat_id: chat.id, user_id: id });
      // В обычной группе запрета на вход нет, снимать нечего
      let kind = chat.locks ? "ban" : "out";
      if (back && chat.locks) {
        // Исключён, но снять запрет не вышло: так и запишем, чтобы его было видно в списке
        kind = await tg("unbanChatMember", { chat_id: chat.id, user_id: id, only_if_banned: true }).then(() => "out", () => "ban");
      }
      await sql("tg_out_done", { p_tg: id, p_chat: chat.id, p_kind: kind, p_by: c.by, p_reason: reason });
      done.push(chat.title);
    } catch (e) { bad.push(`${chat.title}: ${rightsOr(e, "Telegram не дал исключить")}`); }
  }
  return reply({ ok: done.length > 0, name: c.name, done, bad });
}
async function letBack(user: string, id: number, chat: number) {
  const c = await sql("tg_out_check", { p_user: user, p_tg: id, p_chats: [chat] });
  if (!c?.chats?.[0]?.banned) return reply({ error: "Запрета уже нет: обнови список" }, 409);
  await tg("unbanChatMember", { chat_id: chat, user_id: id, only_if_banned: true });
  await sql("tg_out_done", { p_tg: id, p_chat: chat, p_kind: "back", p_by: c.by, p_reason: "" });
  return reply({ ok: true });
}

// Админ привязывает Telegram по ID. Первым бот написать не может, поэтому заодно проверяем, нажат ли «Старт»
async function link(user: string, who: string, discord: string) {
  const id = /^\d+$/.test(who) ? who : await sql("tg_by_name", { p_username: who.replace(/^@/, "") });
  if (!id) return reply({ error: "Этого ника бот ещё не встречал. Вставь числовой ID или отправь человеку личную ссылку" }, 404);
  const missing = (e: unknown) => { if (e instanceof TgError && (e.code === 400 || e.code === 403)) return null; throw e; };
  const chat = await tg("getChat", { chat_id: Number(id) }).catch(missing);
  if (chat && chat.type !== "private") return reply({ error: "Это ID чата, а не человека" }, 400);
  const open = !!chat && !!await tg("sendChatAction", { chat_id: Number(id), action: "typing" }).catch(missing);
  const r = await sql("tg_link", { p_user: user, p_tg: Number(id), p_discord: discord, p_name: chat ? nameOf(chat) : "", p_username: chat?.username ?? null, p_open: open });
  if (r.error) return reply({ error: r.error }, 409);
  const s = await state();
  await seatNow(s, { id: Number(id), first_name: chat?.first_name, last_name: chat?.last_name, username: chat?.username });
  if (r.started) await tg("sendMessage", { chat_id: Number(id), text: `Готово, ${r.nick}! Админ клана SPQR привязал твой Telegram, сюда будут приходить уведомления. Настроить их можно командой /menu${consentLine(s)}` }).catch(() => {});
  return reply({ ok: true, started: r.started, known: !!chat });
}

async function invite(user: string, id: string) {
  const c = await sql("tg_invite_check", { p_user: user, p_id: id });
  if (!c.admin) return reply({ error: "Нет доступа" }, 403);
  if (!c.chat) return reply({ error: "Основной чат ещё не выбран" }, 409);
  if (!c.ok) return reply({ error: "Приглашение уже не нужно: обнови список" }, 409);
  let link: any;
  const name = `spqr-${crypto.randomUUID().slice(0, 18)}`;
  try {
    if (c.tg_id) await tg("unbanChatMember", { chat_id: c.chat, user_id: Number(c.tg_id), only_if_banned: true });
    link = await tg("createChatInviteLink", { chat_id: c.chat, name, member_limit: 1, expire_date: Math.floor(Date.now() / 1000) + 7 * 86400 });
  } catch (e) { return reply({ error: rightsOr(e, "Telegram не дал создать ссылку в чат") }, 502); }
  const text = "Привет! Ты теперь гражданин клана SPQR. Заходи в наш чат в Telegram. Ссылка личная, сработает один раз и действует 7 дней.";
  let via = "";
  if (c.tg_id && c.started && (await toTelegram(c.tg_id, text, [], [[{ text: "Войти в чат", url: link.invite_link }]])).state === "sent") via = "telegram";
  else if ((await toDiscord(c.discord_id, `${text}\n${link.invite_link}`, [])).state === "sent") via = "discord";
  await sql("tg_invited", { p_id: id, p_via: via || "manual", p_link: name, p_by: c.by });
  // Обе лички закрыты: ссылку передаст сам админ
  return reply(via ? { ok: true, via } : { ok: true, via: "manual", link: link.invite_link });
}

const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const later = (p: Promise<unknown>) => (globalThis as any).EdgeRuntime.waitUntil(p.catch((e) => console.error("telegram failed", (e as Error)?.message ?? "unknown")));

  // Сам Telegram: узнаём по секрету, который знаем только мы и он
  const hook = req.headers.get("x-telegram-bot-api-secret-token");
  if (hook !== null) {
    const s = await state().catch(() => null);
    if (!s?.secret || !same(hook, s.secret)) return reply({ error: "Нет доступа" }, 403);
    const update = await req.json().catch(() => null);
    if (update && token()) later(onUpdate(update));
    return reply({ ok: true });
  }

  const tracker = req.headers.get("x-tracker");
  if (tracker !== null) {
    if (!await trackerOk(tracker)) return reply({ error: "Нет доступа" }, 403);
    try { return await onTracker(req); } catch (e) { console.error("tracker request failed", (e as Error)?.message ?? "unknown"); return reply({ error: "Не получилось" }, 502); }
  }

  const cron = req.headers.get("x-cron-token");
  if (cron) {
    if (await sql("discord_cron_ok", { token: cron }).catch(() => false) !== true) return reply({ error: "Нет доступа" }, 403);
    // По отдельной просьбе расписания сверяем чаты, обычно разносим рассылку
    const job = await req.json().catch(() => null);
    later(job?.action === "check" ? (async () => { for (const id of (await state(true)).rooms ?? []) await check(id); })() : work());
    return reply({ ok: true });
  }

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt).catch(() => ({ data: null as any }));
  if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
  const access = await sql("is_admin_user", { p_user: auth.user.id }).catch(() => null);
  if (!access) return reply({ error: "Нет доступа" }, 403);
  const body: any = await req.json().catch(() => null);

  try {
    // Рассылка только в Discord работает и без бота Telegram
    if (body?.action === "work") { later(work()); return reply({ ok: true }); }
    if (!token()) return reply({ no_token: true });
    if (body?.action === "setup") return access === "owner" ? await setup() : reply({ error: "Бота подключает владелец сайта" }, 403);
    const isId = (x: unknown) => /^-?\d{1,16}$/.test(String(x));
    if (body?.action === "check") return await check(isId(body.chat) ? String(body.chat) : (await state(true)).main_chat);
    if (body?.action === "find" && /^(\d{3,16}|@?[A-Za-z]\w{3,31})$/.test(String(body.who))) return await find(String(body.who));
    if (body?.action === "out" && /^\d{1,16}$/.test(String(body.tg_id)) && Array.isArray(body.chats) && body.chats.length > 0 && body.chats.length <= 20 && body.chats.every(isId)) return await out(auth.user.id, Number(body.tg_id), body.chats.map(Number), body.back === true, String(body.reason ?? "").slice(0, 300));
    if (body?.action === "back" && /^\d{1,16}$/.test(String(body.tg_id)) && isId(body.chat)) return await letBack(auth.user.id, Number(body.tg_id), Number(body.chat));
    if (body?.action === "kick" && /^\d{1,16}$/.test(String(body.tg_id))) return await kick(auth.user.id, Number(body.tg_id));
    if (body?.action === "link" && /^(\d{3,16}|@?[A-Za-z]\w{3,31})$/.test(String(body.who)) && /^\d{5,25}$/.test(String(body.discord_id))) return await link(auth.user.id, String(body.who), String(body.discord_id));
    if (body?.action === "invite" && /^[0-9a-f-]{36}$/.test(String(body.id))) return await invite(auth.user.id, body.id);
    return reply({ error: "Неизвестное действие" }, 400);
  } catch (e) {
    console.error("telegram action failed", body?.action, (e as Error)?.message ?? "unknown");
    return reply({ error: e instanceof TgError ? rightsOr(e, `Telegram ответил отказом: ${e.message}`) : "Не получилось. Попробуй ещё раз" }, 502);
  }
});
