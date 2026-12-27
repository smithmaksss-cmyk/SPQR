// Копия участников и ролей сервера Discord, изменение ролей с сайта.
// Токен хранится в секрете DISCORD_BOT_TOKEN и в браузер не попадает.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const MAX_PAGES = 20;
const ADMINISTRATOR = 1n << 3n;
const MANAGE_ROLES = 1n << 28n;
// Кик, бан, админ, каналы, сервер, сообщения, роли, вебхуки, тайм-аут
const DANGEROUS = (1n << 1n) | (1n << 2n) | ADMINISTRATOR | (1n << 4n) | (1n << 5n) | (1n << 13n) | MANAGE_ROLES | (1n << 29n) | (1n << 40n);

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
const botToken = () => Deno.env.get("DISCORD_BOT_TOKEN")!.trim();

async function discord(path: string, what: "guild" | "members" | "role", init: RequestInit = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(API + path, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bot ${botToken()}`,
          "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)",
        },
        signal: AbortSignal.timeout(10_000),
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
    if (res.status === 401) throw new DiscordError("Discord не принял токен бота. Проверь секрет DISCORD_BOT_TOKEN");
    if (what === "role" && res.status === 403) throw new DiscordError("Discord не разрешил боту менять эту роль. Подними роль бота выше неё в настройках сервера");
    if (what === "role" && res.status === 404) throw new DiscordError("Человека или роли больше нет на сервере Discord");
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
  return {
    id: u.id, username: u.username, nick: m.nick || u.global_name || u.username,
    avatar, roles: m.roles as string[], joined_at: m.joined_at ?? null,
  };
}

async function rawMembers(guild: string) {
  const out: any[] = [];
  let after = "0";
  for (let page = 0; page < MAX_PAGES; page++) {
    const list = await discord(`/guilds/${guild}/members?limit=1000&after=${after}`, "members");
    out.push(...list);
    if (list.length < 1000) return out;
    after = list[list.length - 1].user.id;
  }
  // Неполный список нельзя применять: люди за его пределами потеряли бы доступ
  throw new DiscordError("На сервере слишком много участников");
}

// Первая часть токена бота: его ID в base64
function botId() {
  const part = botToken().split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
  try { return atob(part + "=".repeat((4 - part.length % 4) % 4)); } catch { return ""; }
}

async function sync(guild: string) {
  const info = await discord(`/guilds/${guild}`, "guild");
  const raw = await rawMembers(guild);

  const mine = new Set<string>([guild, ...(raw.find((m) => m.user.id === botId())?.roles ?? [])]);
  let perms = 0n, top = 0;
  for (const r of info.roles) {
    if (!mine.has(r.id)) continue;
    perms |= BigInt(r.permissions);
    top = Math.max(top, r.position);
  }
  const canEdit = (perms & (ADMINISTRATOR | MANAGE_ROLES)) !== 0n;

  const roles = (info.roles as any[])
    .filter((r) => r.id !== guild && !r.managed)
    .map((r) => ({
      id: r.id, name: r.name, color: hex(r.color ?? r.colors?.primary_color ?? 0), position: r.position,
      dangerous: (BigInt(r.permissions) & DANGEROUS) !== 0n,
      editable: canEdit && r.position < top,
    }));
  const { error } = await db.rpc("discord_store", {
    guild_name: info.name,
    can_edit: canEdit,
    roles,
    members: raw.filter((m) => !m.user.bot).map((m) => toMember(guild, m)),
  });
  if (error) throw error;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  // Либо запуск по расписанию из базы, либо вошедший человек
  let isCron = false, access = "", who = "";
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
    const { data: profile } = await db.from("profiles").select("access, display_name").eq("id", auth.user.id).maybeSingle();
    if (!profile) return reply({ error: "Нет доступа" }, 403);
    access = profile.access;
    who = profile.display_name;
  }
  const isOwner = access === "owner";
  const isAdmin = isOwner || access === "admin";

  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Неверный запрос" }, 400); }

  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ no_token: true });
  const { data: settings, error } = await db.from("settings").select("discord_guild_id").single();
  if (error) return reply({ error: "База не отвечает" }, 500);
  const guild = settings.discord_guild_id;
  if (!guild) return reply({ no_guild: true });

  if (body?.action === "set_role") {
    if (!isAdmin) return reply({ error: "Нет доступа" }, 403);
    const { member, role, on } = body;
    if (![member, role].every((x) => typeof x === "string" && /^\d{15,21}$/.test(x)) || typeof on !== "boolean") {
      return reply({ error: "Неверный запрос" }, 400);
    }
    const { data: info } = await db.from("discord_roles").select("dangerous, editable").eq("id", role).maybeSingle();
    if (!info) return reply({ error: "Такой роли нет" }, 400);
    const { data: rank } = await db.from("ranks").select("access").eq("discord_role_id", role).maybeSingle();
    if (!isOwner && (info.dangerous || rank?.access === "admin")) {
      return reply({ error: "Эту роль может менять только владелец сайта: она даёт права управления" }, 403);
    }
    if (!info.editable) return reply({ error: "Бот не может менять эту роль. Дай ему право «Управлять ролями» и подними его роль выше" }, 409);
    try {
      await discord(`/guilds/${guild}/members/${member}/roles/${role}`, "role", {
        method: on ? "PUT" : "DELETE",
        headers: { "X-Audit-Log-Reason": encodeURIComponent(`Сайт SPQR: ${who}`).slice(0, 500) },
      });
      const fresh = await discord(`/guilds/${guild}/members/${member}`, "role");
      const { error } = await db.rpc("discord_store_member", { member: toMember(guild, fresh) });
      if (error) throw error;
      return reply({ ok: true });
    } catch (e) {
      if (e instanceof DiscordError) return reply({ error: e.message }, 502);
      console.error("set_role failed", (e as any)?.message ?? "unknown");
      return reply({ error: "Не удалось изменить роль" }, 500);
    }
  }

  if (body?.action === "sync") {
    const { data: free } = await db.rpc("discord_claim", { min_seconds: isCron || (isAdmin && body.force) ? 5 : 45 });
    if (!free) return reply({ skipped: true });
    try {
      await sync(guild);
      return reply({ ok: true });
    } catch (e) {
      const known = e instanceof DiscordError;
      const text = known ? (e as Error).message : "Не удалось обновить роли из Discord";
      if (!known) console.error("sync failed", (e as any)?.message ?? "unknown");
      await db.from("settings").update({ discord_error: text }).eq("id", true).or(`discord_error.is.null,discord_error.neq."${text}"`);
      return reply({ error: text }, 502);
    }
  }
  return reply({ error: "Неизвестное действие" }, 400);
});
