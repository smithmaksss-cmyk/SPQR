// Копия участников и ролей сервера Discord, изменение ролей и статусов клана с сайта.
// Токен хранится в секрете DISCORD_BOT_TOKEN и в браузер не попадает.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const MAX_PAGES = 20;
const ADMINISTRATOR = 1n << 3n;
const MANAGE_ROLES = 1n << 28n;
const BAN_MEMBERS = 1n << 2n;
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

async function discord(path: string, what: "guild" | "members" | "role" | "ban", init: RequestInit = {}): Promise<any> {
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
    if (what === "ban" && res.status === 403) throw new DiscordError("Discord не разрешил боту бан. Дай боту право «Банить участников» и подними его роль выше роли этого человека");
    if (what === "ban" && res.status === 404) throw new DiscordError("Этого бана в Discord уже нет");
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
  const canBan = (perms & (ADMINISTRATOR | BAN_MEMBERS)) !== 0n;
  await db.from("settings").update({ discord_can_ban: canBan }).eq("id", true).neq("discord_can_ban", canBan);
}

// Личное сообщение. sent: дошло, closed: личка закрыта, error: Discord сейчас не принял
async function dm(user: string, text: string): Promise<"sent" | "closed" | "error"> {
  const post = (path: string, body: unknown) => fetch(API + path, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bot ${botToken()}`, "Content-Type": "application/json", "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)" },
  });
  try {
    const ch = await post("/users/@me/channels", { recipient_id: user });
    if (ch.status === 400 || ch.status === 403) return "closed";
    if (!ch.ok) return "error";
    const res = await post(`/channels/${(await ch.json()).id}/messages`, { content: text, allowed_mentions: { parse: [] } });
    return res.ok ? "sent" : res.status === 403 ? "closed" : "error";
  } catch {
    return "error";
  }
}

// Одобренным кандидатам, которые уже на сервере, даём роль рекрута. Один раз: снятую роль бот обратно не вернёт
async function welcome(guild: string) {
  const { data: due } = await db.rpc("recruits_due");
  if (!due?.length) return;
  const { data: s } = await db.from("settings").select("recruit_role_id").single();
  const { data: role } = await db.from("discord_roles").select("editable, dangerous").eq("id", s?.recruit_role_id ?? "0").maybeSingle();
  if (!s || !role?.editable || role.dangerous) return;
  for (const { application_id, discord_id } of due) {
    try {
      await discord(`/guilds/${guild}/members/${discord_id}/roles/${s.recruit_role_id}`, "role", {
        method: "PUT", headers: { "X-Audit-Log-Reason": encodeURIComponent("Сайт SPQR: заявка одобрена") },
      });
      await db.from("applications").update({ recruit_at: new Date().toISOString() }).eq("id", application_id);
      const fresh = toMember(guild, await discord(`/guilds/${guild}/members/${discord_id}`, "role"));
      await db.rpc("discord_store_member", { member: fresh });
      await db.from("member_actions").insert({ kind: "recruit", discord_id, name: fresh.nick, reason: "Заявка одобрена", by_name: "Бот" });
    } catch (e) {
      console.error("welcome failed", (e as any)?.message ?? "unknown");
    }
  }
}

const KINDS = ["recruit", "citizen", "reserve", "out", "ban", "enemy"];

// Статус в клане: роли одним запросом, потом бан или сообщение, потом запись в журнал
async function setStatus(guild: string, body: any, who: { id: string; name: string; isOwner: boolean; discord: string | null }) {
  const { member, kind } = body;
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 1800) : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 2000) : "";
  const audit = { "X-Audit-Log-Reason": encodeURIComponent(`Сайт SPQR: ${who.name}${reason ? `. ${reason}` : ""}`.slice(0, 80)) };
  if (member === who.discord) return reply({ error: "Свой статус менять нельзя" }, 403);

  const [{ data: s }, { data: roles }, { data: ranks }, { data: target }, { data: known }] = await Promise.all([
    db.from("settings").select("citizen_role_id, reserve_role_id, recruit_role_id").single(),
    db.from("discord_roles").select("id, name, dangerous, editable"),
    db.from("ranks").select("discord_role_id, access"),
    db.from("profiles").select("access").eq("discord_id", member),
    db.from("discord_members").select("nick, roles").eq("id", member).maybeSingle(),
  ]);
  if (!s || !roles || !ranks || !target) return reply({ error: "База не отвечает" }, 500);
  if (target.some((p) => p.access === "owner")) return reply({ error: "Статус владельца сайта менять нельзя" }, 403);
  const info = new Map(roles.map((r) => [r.id, r]));
  const strong = target.some((p) => p.access === "admin") || (known?.roles ?? []).some((r: string) => info.get(r)?.dangerous);
  if (strong && !who.isOwner) return reply({ error: "У этого человека права управления. Его статус меняет только владелец сайта" }, 403);

  let left: string[] = [];
  const name = known?.nick || (typeof body.name === "string" ? body.name.slice(0, 80) : "") || member;
  if (kind === "ban" || kind === "enemy") {
    // Сообщения человека на сервере не трогаем
    await discord(`/guilds/${guild}/bans/${member}`, "ban", {
      method: "PUT", headers: { ...audit, "Content-Type": "application/json" }, body: JSON.stringify({ delete_message_seconds: 0 }),
    });
    await db.from("discord_members").delete().eq("id", member);
  } else {
    const add = kind === "citizen" ? s.citizen_role_id : kind === "reserve" ? s.reserve_role_id : kind === "recruit" ? s.recruit_role_id : null;
    if (kind !== "out" && !add) return reply({ error: "Не выбрана роль для этого статуса. Она задаётся в настройках, раздел «Статусы»" }, 409);
    if (add && !info.get(add)?.editable) return reply({ error: `Бот не может выдать роль «${info.get(add)?.name ?? ""}». Подними роль бота выше неё` }, 409);
    // Гражданин теряет резерв и роль рекрута. Рекрут, резервист и исключённый теряют все роли, открывающие базу клана
    const off = new Set<string>([...(kind === "citizen" ? [] : [s.citizen_role_id, ...ranks.map((r) => r.discord_role_id)]), s.reserve_role_id, s.recruit_role_id].filter((r) => r && r !== add));
    const now = await discord(`/guilds/${guild}/members/${member}`, "role");
    const drop = now.roles.filter((r: string) => off.has(r) && info.get(r)?.editable);
    left = now.roles.filter((r: string) => off.has(r) && !info.get(r)?.editable).map((r: string) => info.get(r)?.name ?? r);
    const next = now.roles.filter((r: string) => !drop.includes(r));
    if (add && !next.includes(add)) next.push(add);
    if (next.length !== now.roles.length || next.some((r: string) => !now.roles.includes(r))) {
      await discord(`/guilds/${guild}/members/${member}`, "role", {
        method: "PATCH", headers: { ...audit, "Content-Type": "application/json" }, body: JSON.stringify({ roles: next }),
      });
    }
    const fresh = await discord(`/guilds/${guild}/members/${member}`, "role");
    const { error } = await db.rpc("discord_store_member", { member: toMember(guild, fresh) });
    if (error) throw error;
  }
  const { error } = await db.rpc("status_applied", { p_discord: member, p_in_clan: ["recruit", "citizen", "reserve"].includes(kind) });
  if (error) throw error;
  const delivery = text && kind !== "ban" && kind !== "enemy" ? await dm(member, text) : null;
  await db.from("member_actions").insert({ kind, discord_id: member, name, reason, delivery, by_name: who.name });
  return reply({ ok: true, delivery, left });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  // Либо запуск по расписанию из базы, либо вошедший человек
  let isCron = false, access = "", who = "", me = { id: "", discord: null as string | null };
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
    const { data: profile } = await db.from("profiles").select("access, display_name, discord_id").eq("id", auth.user.id).maybeSingle();
    if (!profile) return reply({ error: "Нет доступа" }, 403);
    access = profile.access;
    who = profile.display_name;
    me = { id: auth.user.id, discord: profile.discord_id };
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

  if (body?.action === "status" || body?.action === "unban") {
    if (!isAdmin) return reply({ error: "Нет доступа" }, 403);
    try {
      if (body.action === "status") {
        if (typeof body.member !== "string" || !/^\d{15,21}$/.test(body.member) || !KINDS.includes(body.kind)) return reply({ error: "Неверный запрос" }, 400);
        return await setStatus(guild, body, { id: me.id, name: who, isOwner, discord: me.discord });
      }
      const { data: act } = await db.from("member_actions").select("id, discord_id, kind, undone_at").eq("id", String(body.id)).maybeSingle();
      if (!act || act.undone_at || !["ban", "enemy"].includes(act.kind)) return reply({ error: "Этот бан уже снят" }, 400);
      await discord(`/guilds/${guild}/bans/${act.discord_id}`, "ban", {
        method: "DELETE", headers: { "X-Audit-Log-Reason": encodeURIComponent(`Сайт SPQR: ${who}`.slice(0, 80)) },
      }).catch((e) => { if (!/уже нет/.test(e.message)) throw e; });
      await db.from("member_actions").update({ undone_at: new Date().toISOString() }).eq("discord_id", act.discord_id).in("kind", ["ban", "enemy"]).is("undone_at", null);
      return reply({ ok: true });
    } catch (e) {
      if (e instanceof DiscordError) return reply({ error: e.message }, 502);
      console.error("status failed", (e as any)?.message ?? "unknown");
      return reply({ error: "Не удалось изменить статус" }, 500);
    }
  }

  if (body?.action === "sync") {
    const { data: free } = await db.rpc("discord_claim", { min_seconds: isCron || (isAdmin && body.force) ? 5 : 45 });
    if (!free) return reply({ skipped: true });
    try {
      await sync(guild);
      await welcome(guild);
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
