// Ник и аватарка Steam для карточек «Базы игроков» и «Врагов народа». Зовёт сама база, когда в карточке появился Steam.
// Ещё переводит короткие ссылки steamcommunity.com/id/… в номер для граждан, которые заводят карточку.
// Статус «в сети» и игру из ответа Steam не берём и не храним.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function resolve(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getClaims(jwt).catch(() => ({ data: null }));
  if (!auth?.claims?.sub || auth.claims.role !== "authenticated") return reply({ error: "Нужно войти" }, 401);
  const { data: me } = await db.from("profiles").select("access").eq("id", auth.claims.sub).maybeSingle();
  if (!["viewer", "admin", "owner"].includes(me?.access)) return reply({ error: "Нет доступа" }, 403);
  const body = await req.json().catch(() => null);
  const names = (Array.isArray(body?.names) ? body.names : []).filter((n: unknown) => typeof n === "string" && /^[\w-]{2,64}$/.test(n)).slice(0, 21) as string[];
  const found: Record<string, string | null> = {};
  for (const name of names) {
    const res = await fetch(`https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), vanityurl: name })}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok) return reply({ error: "Steam не отвечает" }, 502);
    const r = (await res.json())?.response;
    found[name] = r?.success === 1 ? r.steamid : null;
  }
  return reply({ found });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  if (!req.headers.get("x-cron-token")) return await resolve(req);
  const { data: ok } = await db.rpc("discord_cron_ok", { token: req.headers.get("x-cron-token") ?? "" });
  if (ok !== true) return reply({ error: "Нет доступа" }, 403);
  try {
    const { data: ids, error } = await db.rpc("cards_due");
    if (error) throw error;
    if (!ids?.length) return reply({ updated: 0 });
    const res = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), steamids: ids.join(",") })}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok) return reply({ error: "Steam не отвечает" }, 502);
    const rows = ((await res.json())?.response?.players ?? []).map((p: any) => ({ id: p.steamid, name: String(p.personaname ?? "").slice(0, 80), avatar: p.avatarfull }));
    const { error: bad } = await db.rpc("cards_apply", { rows });
    if (bad) throw bad;
    return reply({ updated: rows.length });
  } catch (e) {
    console.error("cards failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить карточки" }, 500);
  }
});
