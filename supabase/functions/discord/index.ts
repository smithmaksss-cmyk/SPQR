// Роли и участники сервера Discord. Бот только читает.
// Токен хранится в секрете DISCORD_BOT_TOKEN и в браузер не попадает.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const MAX_PAGES = 20;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();

const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

class DiscordError extends Error {}

async function discord(path: string, what: "guild" | "members"): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(API + path, {
        headers: {
          Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")!.trim()}`,
          "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)",
        },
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
    if (res.status === 401) throw new DiscordError("Discord не принял токен бота. Проверь секрет DISCORD_BOT_TOKEN");
    if (res.status === 403 && what === "members") throw new DiscordError("Боту закрыт список участников. Включи Server Members Intent в разделе Bot");
    if (res.status === 403 || res.status === 404) throw new DiscordError("Бота нет на сервере Discord. Добавь его по ссылке-приглашению");
    if (res.status === 429) throw new DiscordError("Discord просит подождать: слишком много запросов");
    throw new DiscordError(`Discord ответил ошибкой ${res.status}`);
  }
}

const hex = (n: number) => (n ? "#" + n.toString(16).padStart(6, "0") : null);

function toMember(guild: string, m: any) {
  const u = m.user;
  const avatar = m.avatar
    ? `${CDN}/guilds/${guild}/users/${u.id}/avatars/${m.avatar}.png?size=128`
    : u.avatar ? `${CDN}/avatars/${u.id}/${u.avatar}.png?size=128` : null;
  return { id: u.id, nick: m.nick || u.global_name || u.username, username: u.username, avatar, roles: m.roles as string[] };
}

async function allMembers(guild: string) {
  const out = [];
  let after = "0";
  for (let page = 0; page < MAX_PAGES; page++) {
    const list = await discord(`/guilds/${guild}/members?limit=1000&after=${after}`, "members");
    for (const m of list) if (!m.user.bot) out.push(toMember(guild, m));
    if (list.length < 1000) return out;
    after = list[list.length - 1].user.id;
  }
  // Неполный список нельзя применять: люди за его пределами потеряли бы ранги
  throw new DiscordError("На сервере слишком много участников");
}

async function sync(guild: string) {
  const info = await discord(`/guilds/${guild}`, "guild");
  const roles = (info.roles as any[])
    .filter((r) => r.id !== guild && !r.managed)
    .map((r) => ({ id: r.id, name: r.name, color: hex(r.color ?? r.colors?.primary_color ?? 0), position: r.position }));
  const members = await allMembers(guild);

  const need = new Set<string>();
  for (const table of ["players", "profiles"]) {
    const { data, error } = await db.from(table).select("discord_id").not("discord_id", "is", null).limit(1000);
    if (error) throw error;
    for (const r of data) need.add(r.discord_id);
  }
  const { error } = await db.rpc("discord_apply", {
    guild_name: info.name,
    roles,
    members: members.filter((m) => need.has(m.id)).map(({ id, nick, avatar, roles }) => ({ id, nick, avatar, roles })),
  });
  if (error) throw error;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  // Либо запуск по расписанию из базы, либо вошедший человек
  let isCron = false, isAdmin = false;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    isCron = true;
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return reply({ error: "Нужно войти" }, 401);
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    const { data: profile } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
    if (!profile) return reply({ error: "Нет доступа" }, 403);
    isAdmin = profile.access === "admin" || profile.access === "owner";
  }

  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Неверный запрос" }, 400); }

  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ no_token: true });
  const { data: settings, error } = await db.from("settings").select("discord_guild_id").single();
  if (error) return reply({ error: "База не отвечает" }, 500);
  const guild = settings.discord_guild_id;
  if (!guild) return reply({ no_guild: true });

  try {
    if (body?.action === "members") {
      if (!isAdmin) return reply({ error: "Нет доступа" }, 403);
      const members = await allMembers(guild);
      return reply({ members: members.map(({ id, nick, username, avatar }) => ({ id, nick, username, avatar })) });
    }
    if (body?.action === "sync") {
      const { data: mine } = await db.rpc("discord_claim", { min_seconds: isCron || (isAdmin && body.force) ? 5 : 60 });
      if (!mine) return reply({ skipped: true });
      await sync(guild);
      return reply({ ok: true });
    }
    return reply({ error: "Неизвестное действие" }, 400);
  } catch (e) {
    const known = e instanceof DiscordError;
    const text = known ? (e as Error).message : "Не удалось обновить роли из Discord";
    if (!known) console.error("discord function failed", (e as any)?.message ?? "unknown");
    await db.from("settings").update({ discord_error: text }).eq("id", true);
    return reply({ error: text }, 502);
  }
});
