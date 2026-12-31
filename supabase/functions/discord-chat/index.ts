// Текстовые чаты Discord на сайте: чтение, отправка от имени участника, удаление своего.
// Тексты берутся из Discord в момент просмотра и в базе не хранятся.
// Чат видит только тот, у кого в Discord есть одна из ролей, выбранных владельцем сайта.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const ADMINISTRATOR = 1n << 3n;
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const MANAGE_MESSAGES = 1n << 13n;
const ATTACH = 1n << 15n;
const HISTORY = 1n << 16n;
const WEBHOOKS = 1n << 29n;
const ALL = (1n << 60n) - 1n;
const CONTENT_FLAGS = (1 << 18) | (1 << 19);
const FRESH_MS = 4_000;
const MAX_FILES = 10;
const MAX_BYTES = 18 * 1024 * 1024;
// 0 обычное, 19 ответ, 20 и 23 команды ботов, остальное служебное: вход, закрепление, буст, ветка, итог опроса
const SHOWN = new Set([0, 6, 7, 8, 9, 10, 11, 18, 19, 20, 23, 46]);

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

class DiscordError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}
const botToken = () => Deno.env.get("DISCORD_BOT_TOKEN")!.trim();
const NO_WEBHOOK = "Боту не хватает права «Управлять вебхуками»";

async function discord(path: string, init: RequestInit = {}, what: "read" | "webhook" = "read"): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(API + path, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          // Адрес вебхука сам служит ключом, токен бота ему не нужен
          ...(path.startsWith("/webhooks/") ? {} : { Authorization: `Bot ${botToken()}` }),
          "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)",
        },
        signal: AbortSignal.timeout(init.body instanceof FormData ? 40_000 : 10_000),
      });
    } catch {
      throw new DiscordError("Discord не отвечает");
    }
    if (res.status === 204) return null;
    if (res.ok) return await res.json();
    if (res.status === 429 && attempt < 2) {
      const wait = Number(res.headers.get("retry-after") ?? 1);
      if (wait <= 5) { await new Promise((r) => setTimeout(r, wait * 1000 + 100)); continue; }
    }
    if (res.status === 401) throw new DiscordError("Discord не принял токен бота", 401);
    if (what === "webhook") {
      if (res.status === 403) throw new DiscordError(NO_WEBHOOK, 403);
      if (res.status === 404) throw new DiscordError("Discord не нашёл это сообщение или канал", 404);
      if (res.status === 413) throw new DiscordError("Картинки слишком большие для Discord", 413);
      if (res.status === 400) throw new DiscordError("Discord не принял сообщение", 400);
    }
    if (res.status === 403) throw new DiscordError("Боту закрыт этот канал. Ему нужны права «Просматривать канал» и «Читать историю сообщений»", 403);
    if (res.status === 404) throw new DiscordError("Такого канала больше нет в Discord", 404);
    if (res.status === 429) throw new DiscordError("Discord просит подождать", 429);
    throw new DiscordError(`Discord ответил ошибкой ${res.status}`, res.status);
  }
}

// Первая часть токена бота: его ID в base64
function botId() {
  const part = botToken().split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
  return atob(part + "=".repeat((4 - part.length % 4) % 4));
}

// Короткая память: одни и те же данные не запрашиваем у Discord на каждого зрителя
const memory = new Map<string, { at: number; value: Promise<any> }>();
function remember<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = load();
  memory.set(key, { at: Date.now(), value });
  value.catch(() => memory.delete(key));
  if (memory.size > 200) for (const [k, v] of memory) if (Date.now() - v.at > 120_000) memory.delete(k);
  return value;
}
const guildInfo = (guild: string) => remember(`g${guild}`, 60_000, () => discord(`/guilds/${guild}`));
const channelInfo = (id: string) => remember(`c${id}`, 60_000, () => discord(`/channels/${id}`));
const botMember = (guild: string) => remember(`b${guild}`, 60_000, () => discord(`/guilds/${guild}/members/${botId()}`));

// Права человека в канале: роли сервера, потом исключения канала
function permsIn(guild: any, channel: any, user: string, roleIds: string[]): bigint {
  if (guild.owner_id === user) return ALL;
  const mine = new Set<string>([guild.id, ...roleIds]);
  let p = (guild.roles as any[]).filter((r) => mine.has(r.id)).reduce((a, r) => a | BigInt(r.permissions), 0n);
  if (p & ADMINISTRATOR) return ALL;
  const over: any[] = channel.permission_overwrites ?? [];
  const all = over.find((o) => o.id === guild.id);
  if (all) p = (p & ~BigInt(all.deny)) | BigInt(all.allow);
  let deny = 0n, allow = 0n;
  for (const o of over) if (o.type === 0 && o.id !== guild.id && mine.has(o.id)) { deny |= BigInt(o.deny); allow |= BigInt(o.allow); }
  p = (p & ~deny) | allow;
  const own = over.find((o) => o.type === 1 && o.id === user);
  if (own) p = (p & ~BigInt(own.deny)) | BigInt(own.allow);
  return p;
}
const has = (p: bigint, need: bigint) => (p & need) === need;

// Каналы с текстом и то, может ли бот их читать. У голосовых каналов (тип 2) тоже есть чат
async function channels(guildId: string) {
  const [list, guild, me, app, { data: ranks }] = await Promise.all([
    discord(`/guilds/${guildId}/channels`), discord(`/guilds/${guildId}`), discord(`/guilds/${guildId}/members/${botId()}`), discord("/applications/@me"),
    db.from("ranks").select("discord_role_id"),
  ]);
  const ranked = (ranks ?? []).map((r) => r.discord_role_id).filter(Boolean);
  const parents = new Map((list as any[]).filter((c) => c.type === 4).map((c) => [c.id, c]));
  const order = (c: any) => [parents.get(c.parent_id)?.position ?? -1, c.type === 2 ? 1 : 0, c.position];
  return {
    content_on: ((app.flags ?? 0) & CONTENT_FLAGS) !== 0,
    channels: (list as any[]).filter((c) => [0, 2, 5].includes(c.type))
      .sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; })
      .map((c) => {
        const p = permsIn(guild, c, me.user.id, me.roles);
        return { id: c.id, name: c.name, voice: c.type === 2, group: parents.get(c.parent_id)?.name ?? null, readable: has(p, VIEW | HISTORY), writable: has(p, VIEW | WEBHOOKS),
          // Каким ролям клана канал открыт в самом Discord
          sees: ranked.filter((r) => has(permsIn(guild, c, "", [r]), VIEW)) };
      }),
  };
}

/* ---------- Чтение ---------- */
const avatarOf = (u: any) => (u?.avatar ? `${CDN}/avatars/${u.id}/${u.avatar}.png?size=80` : null);
const media = (m: any) => (m?.url ? { url: m.url, proxy: m.proxy_url ?? null, w: m.width ?? null, h: m.height ?? null } : null);
const fileOf = (a: any) => {
  const type = String(a.content_type ?? "");
  const kind = /^image\/(png|jpe?g|gif|webp|avif)/.test(type) && a.width ? "image" : type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "audio" : "file";
  return { id: a.id, name: a.title ?? a.filename, kind, url: a.url, proxy: a.proxy_url ?? null, w: a.width ?? null, h: a.height ?? null, size: a.size ?? 0, gif: type === "image/gif", spoiler: String(a.filename).startsWith("SPOILER_") };
};
const embedOf = (e: any) => ({
  type: e.type, title: e.title ?? null, text: e.description ?? null, url: e.url ?? null, color: e.color ?? null,
  author: e.author ? { name: e.author.name, url: e.author.url ?? null, icon: e.author.proxy_icon_url ?? null } : null,
  provider: e.provider?.name ?? null, footer: e.footer?.text ?? null,
  fields: (e.fields ?? []).map((f: any) => ({ name: f.name, value: f.value, inline: !!f.inline })),
  image: media(e.image), thumb: media(e.thumbnail), video: media(e.video),
});
const pollOf = (p: any) => p && {
  question: p.question?.text ?? "", done: !!p.results?.is_finalized,
  answers: (p.answers ?? []).map((a: any) => ({ text: a.poll_media?.text ?? "", emoji: a.poll_media?.emoji?.id ? null : a.poll_media?.emoji?.name ?? null, count: (p.results?.answer_counts ?? []).find((c: any) => c.id === a.answer_id)?.count ?? 0 })),
};
// Ответ с сайта: вебхук не умеет отвечать по-настоящему, поэтому первая строка ссылается на сообщение
const REPLY_LINE = /^-# ↪ (?:<@(\d+)>|\*\*(.{1,80}?)\*\*): \[(.{0,90}?)\]\(<?https:\/\/discord\.com\/channels\/\d+\/\d+\/(\d+)>?\)\n?/;

function shape(m: any, nick: (u: any) => string, face: (u: any) => string | null) {
  const webhook = !!m.webhook_id && m.type !== 20 && m.type !== 23;
  const own = webhook && m.application_id === botId();
  const quote = own ? String(m.content ?? "").match(REPLY_LINE) : null;
  const ref = m.type === 19 ? m.referenced_message : null;
  const from = m.message_snapshots?.[0]?.message;
  return {
    id: m.id, type: m.type, at: m.timestamp, edited: !!m.edited_timestamp,
    author: { id: webhook ? null : m.author.id, name: webhook ? m.author.username : nick(m.author), avatar: webhook ? avatarOf(m.author) : face(m.author), bot: !!m.author.bot || webhook },
    text: quote ? String(m.content).slice(quote[0].length) : String(m.content ?? ""),
    mentions: Object.fromEntries((m.mentions ?? []).map((u: any) => [u.id, nick(u)])),
    voice: ((m.flags ?? 0) & (1 << 13)) !== 0,
    files: (m.attachments ?? []).map(fileOf), embeds: (m.embeds ?? []).filter((e: any) => e.type !== "poll_result").map(embedOf),
    stickers: (m.sticker_items ?? []).map((x: any) => ({ id: x.id, name: x.name, format: x.format_type })),
    reactions: (m.reactions ?? []).map((r: any) => ({ id: r.emoji.id ?? null, name: r.emoji.name, animated: !!r.emoji.animated, count: r.count })),
    poll: pollOf(m.poll) ?? null,
    thread: m.thread?.name ?? null,
    forward: from ? { text: from.content ?? "", files: (from.attachments ?? []).map(fileOf), embeds: (from.embeds ?? []).map(embedOf) } : null,
    reply: quote ? { id: quote[4], who: quote[1] ?? null, name: quote[2] ?? null, text: quote[3], pics: false }
      : m.type !== 19 ? null
      : ref ? { id: ref.id, who: ref.webhook_id ? null : ref.author.id, name: ref.webhook_id ? ref.author.username : nick(ref.author), text: String(ref.content ?? "").replace(REPLY_LINE, "").slice(0, 200), pics: (ref.attachments ?? []).length > 0 || (ref.embeds ?? []).length > 0 }
      : { id: null, who: null, name: null, text: "", pics: false },
  };
}

async function page(channel: string, before: string | null) {
  return await remember(`m${channel}|${before ?? ""}`, before ? 60_000 : FRESH_MS, async () => {
    const got = (await discord(`/channels/${channel}/messages?limit=50${before ? `&before=${before}` : ""}`)) as any[];
    const raw = got.filter((m) => SHOWN.has(m.type)).reverse();
    return { raw, more: got.length === 50, no_content: raw.length > 0 && raw.every((m) => !m.content && !(m.attachments ?? []).length && !(m.embeds ?? []).length && m.type < 6) };
  });
}

async function dress(raw: any[], profile: string, guild: any) {
  const ids = new Set<string>();
  for (const m of raw) for (const u of [m.author, m.referenced_message?.author, ...(m.mentions ?? [])]) if (u) ids.add(u.id);
  const hooks = raw.filter((m) => m.webhook_id).map((m) => m.id);
  const { data: site } = hooks.length ? await db.from("site_messages").select("message_id, profile_id, discord_id").in("message_id", hooks) : { data: [] };
  for (const x of site ?? []) ids.add(x.discord_id);
  const { data: members } = await db.from("discord_members").select("id, nick, avatar_url, roles").in("id", [...ids]);
  const painted = (guild.roles as any[]).filter((r) => r.color).sort((a, b) => b.position - a.position);
  const colorOf = (id: string | null) => { const mine = id && known.get(id)?.roles; const r = mine && painted.find((x) => mine.includes(x.id)); return r ? "#" + r.color.toString(16).padStart(6, "0") : null; };
  const known = new Map((members ?? []).map((m) => [m.id, m]));
  const sent = new Map((site ?? []).map((x) => [x.message_id, x]));
  const nick = (u: any) => known.get(u?.id)?.nick ?? u?.global_name ?? u?.username ?? "Неизвестный";
  return raw.map((m) => {
    const out: any = shape(m, nick, (u) => known.get(u?.id)?.avatar_url ?? avatarOf(u));
    const by = sent.get(m.id);
    if (by) {
      out.author = { id: by.discord_id, name: known.get(by.discord_id)?.nick ?? out.author.name, avatar: known.get(by.discord_id)?.avatar_url ?? out.author.avatar, bot: false };
      out.site = true;
      out.mine = by.profile_id === profile;
    }
    out.author.color = colorOf(out.author.id);
    return out;
  });
}

// Ссылки на файлы Discord подписывает заново при каждом запросе, поэтому в отпечаток их не берём
function stamp(list: any[], extra: string) {
  let h = 2166136261;
  const text = extra + JSON.stringify(list, (k, v) => (["url", "proxy", "icon", "avatar"].includes(k) ? undefined : v));
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + text.length.toString(36);
}

// Можно ли писать. Право решает Discord: сайт не открывает рот тем, кому канал закрыт на запись
function talk(guild: any, channel: any, bot: any, user: string, roles: string[], until?: string | null) {
  const p = permsIn(guild, channel, user, roles);
  if (until && Date.parse(until) > Date.now()) return { state: "timeout", files: false };
  if (!has(p, VIEW | SEND)) return { state: "closed", files: false };
  // Право может быть у бота на сервере, но закрыто настройками самого канала
  if (!has(permsIn(guild, channel, bot.user.id, bot.roles), VIEW | WEBHOOKS)) {
    return { state: has(permsIn(guild, {}, bot.user.id, bot.roles), WEBHOOKS) ? "channel" : "bot", files: false, bot: bot.nick ?? bot.user.username, channel: channel.name };
  }
  return { state: "ok", files: has(p, ATTACH) };
}

/* ---------- Отправка ---------- */
const hookOf = (channel: string) => remember(`w${channel}`, 600_000, async () => {
  const list = await discord(`/channels/${channel}/webhooks`, {}, "webhook") as any[];
  const own = list.find((w) => w.type === 1 && w.token && w.application_id === botId());
  if (own) return { id: own.id, token: own.token };
  const made = await discord(`/channels/${channel}/webhooks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "SPQR" }) }, "webhook");
  return { id: made.id, token: made.token };
});

const PICTURE: [string, string, (b: Uint8Array) => boolean][] = [
  ["png", "image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["jpg", "image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["gif", "image/gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ["webp", "image/webp", (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45],
];
// Имя вебхука: Discord запрещает в нём свои названия и пустоту
const hookName = (name: string) => name.replace(/discord/gi, "disc0rd").replace(/clyde/gi, "clyd3").replace(/[@#:`]/g, "").trim().slice(0, 80) || "Участник";
const quoteText = (s: string) => s.replace(/<a?:(\w+):\d+>/g, ":$1:").replace(/<[@#][!&]?\d+>/g, "@…").replace(/https?:\/\/\S+/g, "ссылка").replace(/[\[\]()*_~`|>\\\n#]/g, " ").replace(/\s+/g, " ").trim();

async function send(guildId: string, chat: { channel_id: string; role_ids: string[] }, form: FormData, who: { profile: string; discord: string }) {
  const text = String(form.get("text") ?? "").replace(/\r\n/g, "\n").trim()
    // Служебную строку ответа руками подделать нельзя
    .replace(/^-#\s*↪/, "↪");
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  const to = String(form.get("reply") ?? "");
  if (!text && !files.length) return reply({ error: "Сообщение пустое" }, 400);
  if (text.length > 1800) return reply({ error: "Сообщение длиннее 1800 знаков" }, 400);
  if (files.length > MAX_FILES || files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return reply({ error: "Слишком много картинок для одного сообщения" }, 400);

  const [guild, channel, bot, member, { data: last }] = await Promise.all([
    guildInfo(guildId), channelInfo(chat.channel_id), botMember(guildId),
    discord(`/guilds/${guildId}/members/${who.discord}`).catch((e) => { if (e.status === 404) return null; throw e; }),
    db.from("site_messages").select("channel_id, created_at").eq("profile_id", who.profile).order("created_at", { ascending: false }).limit(20),
  ]);
  if (!member) return reply({ error: "Тебя нет на сервере Discord" }, 403);
  if (!chat.role_ids.some((r: string) => member.roles.includes(r))) return reply({ error: "Этот чат тебе недоступен" }, 403);
  const can = talk(guild, channel, bot, who.discord, member.roles, member.communication_disabled_until);
  if (can.state === "timeout") return reply({ error: "В Discord тебе временно запретили писать" }, 403);
  if (can.state === "closed") return reply({ error: "В Discord у тебя нет права писать в этот канал" }, 403);
  if (can.state === "bot" || can.state === "channel") return reply({ error: NO_WEBHOOK }, 409);
  if (files.length && !can.files) return reply({ error: "В Discord у тебя нет права отправлять картинки в этот канал" }, 403);

  const ago = (d: string) => (Date.now() - Date.parse(d)) / 1000;
  // Пять сообщений за 10 секунд: предел для обычных участников, админов сайта он не касается
  if ((last ?? []).filter((x) => ago(x.created_at) < 10).length >= 5) {
    const { data: me } = await db.from("profiles").select("access").eq("id", who.profile).maybeSingle();
    if (!["owner", "admin"].includes(me?.access)) return reply({ error: "Слишком быстро. Подожди несколько секунд" }, 429);
  }
  const slow = channel.rate_limit_per_user ?? 0, before = (last ?? []).find((x) => x.channel_id === chat.channel_id);
  if (slow && before && ago(before.created_at) < slow && !has(permsIn(guild, channel, who.discord, member.roles), MANAGE_MESSAGES)) {
    return reply({ error: `В канале медленный режим: подожди ещё ${Math.ceil(slow - ago(before.created_at))} с` }, 429);
  }

  const form2 = new FormData();
  const attachments: any[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const kind = PICTURE.find(([, , test]) => test(bytes));
    if (!kind) return reply({ error: "Можно отправить только картинки PNG, JPG, WebP или GIF" }, 400);
    const i = attachments.length;
    attachments.push({ id: i, filename: `spqr-${i + 1}.${kind[0]}` });
    form2.append(`files[${i}]`, new Blob([bytes], { type: kind[1] }), `spqr-${i + 1}.${kind[0]}`);
  }

  let line = "";
  const ping = new Set([...text.matchAll(/<@!?(\d{15,21})>/g)].map((m) => m[1]).slice(0, 10));
  if (/^\d{15,21}$/.test(to)) {
    const src = await discord(`/channels/${chat.channel_id}/messages/${to}`).catch((e) => { if (e.status === 404) return null; throw e; });
    if (!src) return reply({ error: "Сообщение, на которое ты отвечаешь, уже удалено" }, 400);
    let id = src.webhook_id ? null : src.author.id;
    if (src.webhook_id) { const { data } = await db.from("site_messages").select("discord_id").eq("message_id", to).maybeSingle(); id = data?.discord_id ?? null; }
    if (src.author.bot && !src.webhook_id) id = null;
    const short = quoteText(String(src.content ?? "").replace(REPLY_LINE, "")).slice(0, 70) || "картинка";
    line = `-# ↪ ${id ? `<@${id}>` : `**${quoteText(src.author.username) || "бот"}**`}: [${short}](https://discord.com/channels/${guildId}/${chat.channel_id}/${to})\n`;
    if (id && id !== who.discord) ping.add(id);
  }

  const { data: known } = await db.from("discord_members").select("nick, avatar_url").eq("id", who.discord).maybeSingle();
  const u = member.user;
  form2.append("payload_json", JSON.stringify({
    content: line + text, username: hookName(known?.nick ?? member.nick ?? u.global_name ?? u.username), avatar_url: known?.avatar_url ?? avatarOf(u) ?? undefined,
    // Общие вызовы @everyone и @here с сайта не срабатывают
    allowed_mentions: { parse: [], users: [...ping] }, attachments,
  }));
  const post = async () => { const h = await hookOf(chat.channel_id); return await discord(`/webhooks/${h.id}/${h.token}?wait=true`, { method: "POST", body: form2 }, "webhook"); };
  // Вебхук могли удалить в настройках канала: тогда создаём новый
  const made = await post().catch((e) => { if (e.status !== 404) throw e; memory.delete(`w${chat.channel_id}`); return post(); });
  const { error } = await db.from("site_messages").insert({ message_id: made.id, channel_id: chat.channel_id, profile_id: who.profile, discord_id: who.discord });
  if (error) console.error("site_messages insert failed", error.message);
  memory.delete(`m${chat.channel_id}|`);
  return reply({ message: (await dress([made], who.profile, guild))[0] });
}

async function remove(chat: any, message: string, profile: string) {
  const { data: row } = await db.from("site_messages").select("message_id").eq("message_id", message).eq("channel_id", chat.channel_id).eq("profile_id", profile).maybeSingle();
  if (!row) return reply({ error: "Удалить можно только своё сообщение, отправленное с сайта" }, 403);
  const h = await hookOf(chat.channel_id);
  await discord(`/webhooks/${h.id}/${h.token}/messages/${message}`, { method: "DELETE" }, "webhook").catch((e) => { if (e.status !== 404) throw e; });
  await db.from("site_messages").delete().eq("message_id", message);
  memory.delete(`m${chat.channel_id}|`);
  return reply({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  let isCron = false, profileId = "";
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    isCron = true;
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    // Подпись входа проверяем на месте, без лишнего похода в сервис входа. Доступ всё равно решает база
    const { data: auth } = await db.auth.getClaims(jwt).catch(() => ({ data: null }));
    if (!auth?.claims?.sub || auth.claims.role !== "authenticated") return reply({ error: "Нужно войти" }, 401);
    profileId = auth.claims.sub;
  }
  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ error: "Бот Discord ещё не подключён" }, 409);

  // Отправка приходит формой, потому что внутри файлы
  let form: FormData | null = null, body: any = {};
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 100_000) return reply({ error: "Картинки слишком большие" }, 413);
    form = await req.formData().catch(() => null);
    if (!form) return reply({ error: "Неверный запрос" }, 400);
    body = { action: String(form.get("action")), chat: String(form.get("chat")) };
  } else body = (await req.json().catch(() => null)) ?? {};

  try {
    if (body.action === "channels") {
      if (!isCron) {
        const { data: p } = await db.from("profiles").select("access").eq("id", profileId).maybeSingle();
        if (p?.access !== "owner") return reply({ error: "Нет доступа" }, 403);
      }
      const { data: s } = await db.from("settings").select("discord_guild_id").single();
      if (!s?.discord_guild_id) return reply({ error: "Сервер Discord ещё не выбран" }, 409);
      return reply(await channels(s.discord_guild_id));
    }
    if (isCron) return reply({ error: "Неверный запрос" }, 400);

    if (!/^[0-9a-f-]{36}$/.test(String(body.chat))) return reply({ error: "Неверный запрос" }, 400);
    // Кому какой чат открыт, решает база: гражданам по ролям чата, резерву и рекрутам только их собственный
    const { data: gate, error } = await db.rpc("chat_gate", { p_user: profileId, p_chat: body.chat });
    if (error) throw error;
    if (!gate?.guild_id) return reply({ error: "Этот чат тебе недоступен" }, 403);
    const guildId = gate.guild_id, discordId = gate.discord_id;
    const chat = { channel_id: gate.channel_id, role_ids: gate.need as string[] };

    if (body.action === "feed") {
      const before = typeof body.before === "string" && /^\d{15,21}$/.test(body.before) ? body.before : null;
      const [got, guild, channel, bot] = await Promise.all([page(chat.channel_id, before), guildInfo(guildId), channelInfo(chat.channel_id), botMember(guildId)]);
      // Канал, закрытый человеку в Discord, на сайте тоже не показываем
      if (!has(permsIn(guild, channel, discordId, gate.roles), VIEW)) return reply({ error: "В Discord этот канал тебе закрыт" }, 403);
      const messages = await dress(got.raw, profileId, guild);
      if (before) return reply({ messages, more: got.more });
      const can = talk(guild, channel, bot, discordId, gate.roles);
      const tag = stamp(messages, `${can.state}${can.files}${channel.topic ?? ""}`);
      if (body.tag === tag) return reply({ same: true });
      return reply({
        tag, messages, more: got.more, no_content: got.no_content, can, topic: channel.topic ?? "", roles: gate.full ? gate.role_ids : [], link: `https://discord.com/channels/${guildId}/${chat.channel_id}`,
        ...(body.tag ? {} : { emojis: (guild.emojis ?? []).filter((e: any) => e.available !== false && !(e.roles ?? []).length).map((e: any) => ({ id: e.id, name: e.name, animated: !!e.animated })) }),
      });
    }
    if (body.action === "send" && form) return await send(guildId, chat, form, { profile: profileId, discord: discordId });
    if (body.action === "delete" && /^\d{15,21}$/.test(String(body.message))) return await remove(chat, body.message, profileId);
    return reply({ error: "Обнови страницу: чат на сайте изменился" }, 400);
  } catch (e) {
    if (e instanceof DiscordError) return reply({ error: e.message }, 502);
    console.error("discord-chat failed", (e as any)?.message ?? "unknown");
    return reply({ error: body.action === "send" ? "Сообщение не отправилось" : "Не удалось загрузить чат" }, 500);
  }
});
