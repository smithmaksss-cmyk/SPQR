// Текстовые чаты Discord на сайте. Сообщения берутся из Discord в момент просмотра и в базе не хранятся.
// Чат видит только тот, у кого в Discord есть одна из ролей, выбранных владельцем сайта.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const ADMINISTRATOR = 1n << 3n;
const VIEW = 1n << 10n;
const HISTORY = 1n << 16n;
const CONTENT_FLAGS = (1 << 18) | (1 << 19);
const FRESH_MS = 5_000;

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

class DiscordError extends Error {}
const botToken = () => Deno.env.get("DISCORD_BOT_TOKEN")!.trim();

async function discord(path: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(API + path, {
        headers: { Authorization: `Bot ${botToken()}`, "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new DiscordError("Discord не отвечает");
    }
    if (res.ok) return await res.json();
    if (res.status === 429 && attempt < 2) {
      const wait = Number(res.headers.get("retry-after") ?? 1);
      if (wait <= 5) { await new Promise((r) => setTimeout(r, wait * 1000 + 100)); continue; }
    }
    if (res.status === 401) throw new DiscordError("Discord не принял токен бота");
    if (res.status === 403) throw new DiscordError("Боту закрыт этот канал. Ему нужны права «Просматривать канал» и «Читать историю сообщений»");
    if (res.status === 404) throw new DiscordError("Такого канала больше нет в Discord");
    if (res.status === 429) throw new DiscordError("Discord просит подождать");
    throw new DiscordError(`Discord ответил ошибкой ${res.status}`);
  }
}

// Первая часть токена бота: его ID в base64
function botId() {
  const part = botToken().split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
  return atob(part + "=".repeat((4 - part.length % 4) % 4));
}

// Каналы с текстом и то, может ли бот их читать. У голосовых каналов (тип 2) тоже есть чат
async function channels(guild: string) {
  const [list, roles, me, app] = await Promise.all([
    discord(`/guilds/${guild}/channels`), discord(`/guilds/${guild}/roles`), discord(`/guilds/${guild}/members/${botId()}`), discord("/applications/@me"),
  ]);
  const mine = new Set<string>([guild, ...me.roles]);
  const base = (roles as any[]).filter((r) => mine.has(r.id)).reduce((p, r) => p | BigInt(r.permissions), 0n);
  const allowed = (c: any) => {
    if (base & ADMINISTRATOR) return true;
    let p = base;
    const over: any[] = c.permission_overwrites ?? [];
    const all = over.find((o) => o.id === guild);
    if (all) p = (p & ~BigInt(all.deny)) | BigInt(all.allow);
    let deny = 0n, allow = 0n;
    for (const o of over) if (o.type === 0 && o.id !== guild && mine.has(o.id)) { deny |= BigInt(o.deny); allow |= BigInt(o.allow); }
    p = (p & ~deny) | allow;
    const own = over.find((o) => o.type === 1 && o.id === me.user.id);
    if (own) p = (p & ~BigInt(own.deny)) | BigInt(own.allow);
    return (p & VIEW) !== 0n && (p & HISTORY) !== 0n;
  };
  const parents = new Map((list as any[]).filter((c) => c.type === 4).map((c) => [c.id, c]));
  const order = (c: any) => [parents.get(c.parent_id)?.position ?? -1, c.type === 2 ? 1 : 0, c.position];
  return {
    content_on: ((app.flags ?? 0) & CONTENT_FLAGS) !== 0,
    channels: (list as any[]).filter((c) => [0, 2, 5].includes(c.type))
      .sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; })
      .map((c) => ({ id: c.id, name: c.name, voice: c.type === 2, group: parents.get(c.parent_id)?.name ?? null, readable: allowed(c) })),
  };
}

const when = (sec: string) => new Date(Number(sec) * 1000).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

const cache = new Map<string, { at: number; data: unknown }>();
async function messages(channel: string) {
  const hit = cache.get(channel);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.data;
  // 0: обычное сообщение, 19: ответ. Остальное служебное
  const raw = ((await discord(`/channels/${channel}/messages?limit=50`)) as any[]).filter((m) => m.type === 0 || m.type === 19);
  const ids = new Set<string>();
  for (const m of raw) for (const u of [m.author, m.referenced_message?.author, ...(m.mentions ?? [])]) if (u) ids.add(u.id);
  const [{ data: members }, { data: roles }] = await Promise.all([
    db.from("discord_members").select("id, nick, avatar_url").in("id", [...ids]),
    db.from("discord_roles").select("id, name"),
  ]);
  const known = new Map((members ?? []).map((m) => [m.id, m]));
  const roleOf = new Map((roles ?? []).map((r) => [r.id, r.name]));
  const nick = (u: any) => known.get(u?.id)?.nick ?? u?.global_name ?? u?.username ?? "Неизвестный";
  const clean = (m: any) => {
    const at = new Map((m.mentions ?? []).map((u: any) => [u.id, nick(u)]));
    return String(m.content ?? "")
      .replace(/<@!?(\d+)>/g, (_, id) => `@${at.get(id) ?? known.get(id)?.nick ?? "участник"}`)
      .replace(/<@&(\d+)>/g, (_, id) => `@${roleOf.get(id) ?? "роль"}`)
      .replace(/<#\d+>/g, "#канал")
      .replace(/<a?:(\w+):\d+>/g, ":$1:")
      .replace(/<t:(\d{1,11})(?::\w)?>/g, (_, s) => when(s))
      .replace(/\*\*|__|~~/g, "");
  };
  const data = {
    // Без Message Content Intent текст приходит пустым у всех
    no_content: raw.length > 0 && raw.every((m) => !m.content),
    messages: raw.reverse().map((m) => ({
      id: m.id, at: m.timestamp, edited: !!m.edited_timestamp, name: nick(m.author),
      avatar: known.get(m.author.id)?.avatar_url ?? (m.author.avatar ? `${CDN}/avatars/${m.author.id}/${m.author.avatar}.png?size=64` : null),
      text: clean(m),
      images: (m.attachments ?? []).filter((a: any) => String(a.content_type ?? "").startsWith("image/")).length,
      files: (m.attachments ?? []).filter((a: any) => !String(a.content_type ?? "").startsWith("image/")).length,
      extra: !m.content && ((m.embeds ?? []).length > 0 || (m.sticker_items ?? []).length > 0 || !!m.poll),
      reply: m.referenced_message ? { name: nick(m.referenced_message.author), text: clean(m.referenced_message).slice(0, 120) } : null,
    })),
  };
  cache.set(channel, { at: Date.now(), data });
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  let isCron = false, access = "", discordId: string | null = null;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    isCron = true;
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    // Берём только Discord, через который человек вошёл сам
    const { data: profile } = await db.from("profiles").select("access, discord_id").eq("id", auth.user.id).maybeSingle();
    access = profile?.access ?? "";
    discordId = profile?.discord_id ?? null;
    if (!["viewer", "admin", "owner"].includes(access)) return reply({ error: "Нет доступа" }, 403);
  }
  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ error: "Бот Discord ещё не подключён" }, 409);
  const body = await req.json().catch(() => ({}));

  try {
    if (body.action === "channels") {
      if (!isCron && access !== "owner") return reply({ error: "Нет доступа" }, 403);
      const { data: s } = await db.from("settings").select("discord_guild_id").single();
      if (!s?.discord_guild_id) return reply({ error: "Сервер Discord ещё не выбран" }, 409);
      return reply(await channels(s.discord_guild_id));
    }
    if (isCron) return reply({ error: "Неверный запрос" }, 400);

    const [{ data: chats, error }, { data: member }] = await Promise.all([
      db.from("chats").select("id, channel_id, name, role_ids").order("sort").order("created_at"),
      db.from("discord_members").select("roles").eq("id", discordId ?? "0").maybeSingle(),
    ]);
    if (error) throw error;
    const mine = (chats ?? []).filter((c) => c.role_ids.some((r: string) => member?.roles?.includes(r)));
    if (body.action === "list") return reply({ chats: mine.map((c) => ({ id: c.id, name: c.name })) });
    if (body.action === "messages") {
      const chat = mine.find((c) => c.id === body.chat);
      if (!chat) return reply({ error: "Этот чат тебе недоступен" }, 403);
      return reply(await messages(chat.channel_id));
    }
    return reply({ error: "Неверный запрос" }, 400);
  } catch (e) {
    if (e instanceof DiscordError) return reply({ error: e.message }, 502);
    console.error("discord-chat failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось загрузить чат" }, 500);
  }
});
