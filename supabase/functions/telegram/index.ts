// Бот Telegram: привязка людей, учёт основного чата, удаление и приглашения по решению админа,
// рассылка уведомлений в личку Telegram и Discord. Тексты сообщений из чата не читает и не хранит.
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
type Pic = { bytes: Uint8Array; file?: string };

/* ---------- Отправка в личку ---------- */
async function toTelegram(chat: string, text: string, pics: Pic[], button?: { text: string; url: string }): Promise<Sent> {
  const keys = button ? { reply_markup: { inline_keyboard: [[button]] } } : {};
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
        pics[0].file = biggest(await tg("sendPhoto", form)) ?? pics[0].file;
      } else {
        form.append("media", JSON.stringify(pics.map((p, i) => ({ type: "photo", media: src(p, i), ...(i === 0 && caption ? { caption } : {}) }))));
        const made = await tg("sendMediaGroup", form);
        pics.forEach((p, i) => { p.file = biggest(made[i]) ?? p.file; });
      }
    }
    if (text && !caption) await tg("sendMessage", { chat_id: chat, text, ...keys });
    return "sent";
  } catch (e) {
    const code = (e as TgError).code;
    if (code === 403) { await sql("tg_silent", { p_tg: chat }).catch(() => {}); return "closed"; }
    if (code === 400 && /chat not found|user is deactivated/i.test((e as Error).message)) return "closed";
    console.error("telegram send failed", code);
    return "error";
  }
}

async function toDiscord(user: string, text: string, pics: Pic[]): Promise<Sent> {
  const key = Deno.env.get("DISCORD_BOT_TOKEN")?.trim();
  if (!key) return "error";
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
    const ch = await post("/users/@me/channels", () => JSON.stringify({ recipient_id: user }), true);
    if (!ch.ok) {
      const why = (await ch.json().catch(() => null))?.code;
      // 40003: слишком быстро открываем личные чаты. Возвращаем в очередь и делаем паузу
      if (ch.status === 429 || why === 40003) return "wait";
      return ch.status === 400 || ch.status === 403 ? "closed" : "error";
    }
    const id = (await ch.json()).id;
    const payload = { content: text, allowed_mentions: { parse: [] }, ...(pics.length ? { attachments: pics.map((_, i) => ({ id: i, filename: `spqr-${i + 1}.jpg` })) } : {}) };
    const res = await post(`/channels/${id}/messages`, () => {
      if (!pics.length) return JSON.stringify(payload);
      const form = new FormData();
      pics.forEach((p, i) => form.append(`files[${i}]`, new Blob([p.bytes], { type: "image/jpeg" }), `spqr-${i + 1}.jpg`));
      form.append("payload_json", JSON.stringify(payload));
      return form;
    }, !pics.length);
    if (res.ok) return "sent";
    if (res.status === 429) return "wait";
    return res.status === 403 ? "closed" : "error";
  } catch {
    return "error";
  }
}

// Разносим очередь рассылки. Не успели за раз, продолжит расписание
async function work() {
  const until = Date.now() + WORK_MS;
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
    for (const t of list) {
      let state: Sent = "wait";
      if (Date.now() < until + 20_000 && !rest) {
        try {
          const pics = t.pictures.length ? await load(t.pictures) : [];
          if (t.via === "telegram") { state = t.tg_id && t.started ? await toTelegram(t.tg_id, t.body, pics) : "closed"; await sleep(TELEGRAM_PAUSE); }
          else { state = await toDiscord(t.to, t.body, pics); if (state === "wait") rest = 1; await sleep(DISCORD_PAUSE); }
        } catch { state = "error"; }
      }
      await sql("notice_done", { p_notice: t.notice, p_to: t.to, p_via: t.via, p_state: state });
    }
    // Discord попросил притормозить: остальное заберёт запуск по расписанию
    if (rest) return;
  }
}

/* ---------- События из Telegram ---------- */
const nameOf = (u: any) => [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || String(u.id);
const seat = (u: any, inside: boolean, more: Record<string, unknown> = {}) => ({ tg_id: u.id, name: nameOf(u), username: u.username ?? null, inside, ...more });
const isIn = (m: any) => ["creator", "administrator", "member"].includes(m?.status) || (m?.status === "restricted" && m.is_member === true);
const isBoss = (m: any) => ["creator", "administrator"].includes(m?.status);

let known: { at: number; value: any } | null = null;
async function state(fresh = false) {
  if (!known || fresh || Date.now() - known.at > 30_000) known = { at: Date.now(), value: await sql("tg_state") };
  return known.value;
}
const recent = new Map<number, number>();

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

async function onUpdate(u: any) {
  if (u.my_chat_member) {
    const { chat, from, new_chat_member: me } = u.my_chat_member;
    if (chat.type === "private") { if (me.status === "kicked") await sql("tg_silent", { p_tg: from.id }); return; }
    if (chat.type === "group" || chat.type === "supergroup") await chatInfo(chat, me);
    return;
  }
  const s = await state();
  if (u.chat_member) {
    const { chat, new_chat_member: m, invite_link } = u.chat_member;
    if (String(chat.id) !== s.main_chat || m.user.is_bot) return;
    await sql("tg_seen", { p_chat: chat.id, p_rows: [seat(m.user, isIn(m), { boss: isBoss(m), link: invite_link?.name ?? null })] });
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
    if (String(m.chat.id) !== s.main_chat) return;
    const rows = (m.new_chat_members ?? []).filter((x: any) => !x.is_bot).map((x: any) => seat(x, true));
    if (m.left_chat_member && !m.left_chat_member.is_bot) rows.push(seat(m.left_chat_member, false));
    // Написал в чат, значит, сидит в нём. Самого текста не касаемся
    else if (m.from && !m.from.is_bot && !m.sender_chat && Date.now() - (recent.get(m.from.id) ?? 0) > 600_000) { recent.set(m.from.id, Date.now()); rows.push(seat(m.from, true)); }
    if (rows.length) await sql("tg_seen", { p_chat: m.chat.id, p_rows: rows });
    return;
  }

  const say = (text: string) => tg("sendMessage", { chat_id: m.chat.id, text });
  const start = String(m.text ?? "").match(/^\/start(?:@\w+)?(?:\s+([0-9a-f]{32}))?\s*$/);
  if (start) {
    const r = await sql("tg_start", { p_code: start[1] ?? null, p_tg: m.from.id, p_name: nameOf(m.from), p_username: m.from.username ?? null });
    // Пока сайт не открыт людям, ссылок на него бот не даёт
    const site = s.site_links === true;
    if (r.bad_code) return void await say(site ? `Ссылка устарела. Открой свой профиль на сайте и нажми «Привязать Telegram» ещё раз: ${SITE}#/me\nЕсли ссылку дал админ, попроси у него новую.` : "Ссылка устарела. Попроси у админа клана новую.");
    if (!r.on) return void await say(site ? `Привет! Это бот клана SPQR. Чтобы получать уведомления, открой свой профиль на сайте и нажми «Привязать Telegram»: ${SITE}#/me\n\nИли отправь админу клана свой Telegram ID, он привяжет сам: ${m.from.id}` : "Привет! Это бот клана SPQR. Уведомления подключает админ клана.");
    await say(`Готово, ${r.nick ?? nameOf(m.from)}! Сюда будут приходить уведомления клана SPQR. Отключить их можно командой /stop${consentLine(s)}`);
    await seatNow(s, m.from);
    return;
  }
  if (/^\/id\b/.test(m.text ?? "")) return void await say(`Твой Telegram ID: ${m.from.id}`);
  if (/^\/stop\b/.test(m.text ?? "")) { await sql("tg_silent", { p_tg: m.from.id }); await say("Уведомления отключены. Включить снова: /start"); return; }
  await say("Я только присылаю уведомления и ответов не читаю. По делу пиши главам клана.");
}

/* ---------- Действия с сайта ---------- */
async function setup() {
  const me = await tg("getMe");
  const s = await state(true);
  await tg("setWebhook", {
    url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram`, secret_token: s.secret, max_connections: 10,
    allowed_updates: ["message", "my_chat_member", "chat_member"], drop_pending_updates: !s.connected_at,
  });
  await tg("setMyCommands", { commands: [{ command: "start", description: "Включить уведомления" }, { command: "stop", description: "Отключить уведомления" }, { command: "id", description: "Узнать свой Telegram ID" }], scope: { type: "all_private_chats" } }).catch(() => {});
  await sql("tg_connected", { p_bot: me.id, p_username: me.username });
  known = null;
  return reply({ ok: true, bot: me.username });
}

// Сверить чат: права бота, админы чата и все, кого уже знаем
async function check() {
  const s = await state(true);
  if (!s.main_chat) return reply({ error: "Основной чат ещё не выбран" }, 409);
  const chat = await tg("getChat", { chat_id: s.main_chat });
  await chatInfo(chat, await tg("getChatMember", { chat_id: s.main_chat, user_id: Number(s.bot_id) }));
  const rows = (await tg("getChatAdministrators", { chat_id: s.main_chat })).filter((a: any) => !a.user.is_bot).map((a: any) => seat(a.user, true, { boss: true }));
  const done = new Set(rows.map((r: any) => String(r.tg_id)));
  for (const { tg_id } of await sql("tg_linked") ?? []) {
    if (done.has(tg_id)) continue;
    const m = await tg("getChatMember", { chat_id: s.main_chat, user_id: Number(tg_id) }).catch((e) => { if (e.code === 400) return null; throw e; });
    if (m) rows.push(seat(m.user, isIn(m), { boss: isBoss(m) }));
    await sleep(40);
  }
  await sql("tg_seen", { p_chat: s.main_chat, p_rows: rows });
  const total = await tg("getChatMemberCount", { chat_id: s.main_chat }).catch(() => null);
  return reply({ ok: true, total });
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
  if (r.started) await tg("sendMessage", { chat_id: Number(id), text: `Готово, ${r.nick}! Админ клана SPQR привязал твой Telegram, сюда будут приходить уведомления. Отключить их можно командой /stop${consentLine(s)}` }).catch(() => {});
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
  if (c.tg_id && c.started && await toTelegram(c.tg_id, text, [], { text: "Войти в чат", url: link.invite_link }) === "sent") via = "telegram";
  else if (await toDiscord(c.discord_id, `${text}\n${link.invite_link}`, []) === "sent") via = "discord";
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

  const cron = req.headers.get("x-cron-token");
  if (cron) {
    if (await sql("discord_cron_ok", { token: cron }).catch(() => false) !== true) return reply({ error: "Нет доступа" }, 403);
    later(work());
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
    if (body?.action === "check") return await check();
    if (body?.action === "kick" && /^\d{1,16}$/.test(String(body.tg_id))) return await kick(auth.user.id, Number(body.tg_id));
    if (body?.action === "link" && /^(\d{3,16}|@?[A-Za-z]\w{3,31})$/.test(String(body.who)) && /^\d{5,25}$/.test(String(body.discord_id))) return await link(auth.user.id, String(body.who), String(body.discord_id));
    if (body?.action === "invite" && /^[0-9a-f-]{36}$/.test(String(body.id))) return await invite(auth.user.id, body.id);
    return reply({ error: "Неизвестное действие" }, 400);
  } catch (e) {
    console.error("telegram action failed", body?.action, (e as Error)?.message ?? "unknown");
    return reply({ error: e instanceof TgError ? rightsOr(e, `Telegram ответил отказом: ${e.message}`) : "Не получилось. Попробуй ещё раз" }, 502);
  }
});
