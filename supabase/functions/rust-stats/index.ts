// Статистика Rust из Steam для игроков клана и поиск сервера по названию.
// Steam хранит счётчики за всё время, разницу за вайп считает база.
import { createClient } from "npm:@supabase/supabase-js@2";

const RUST = "252490";
const STEAM = "https://api.steampowered.com";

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
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

class SteamError extends Error {}

async function steam(path: string, params: Record<string, string>) {
  const url = `${STEAM}${path}?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), ...params })}`;
  try {
    return await fetch(url, { signal: AbortSignal.timeout(12_000) });
  } catch {
    // В тексте исходной ошибки может быть адрес с ключом
    throw new SteamError("Steam не отвечает");
  }
}

// undefined: временный сбой, null: статистика скрыта
async function statsOf(steamId: string): Promise<Record<string, number> | null | undefined> {
  const res = await steam("/ISteamUserStats/GetUserStatsForGame/v2/", { appid: RUST, steamid: steamId });
  // На закрытую игровую информацию Steam отвечает и 403, и пустым 400
  if (res.status === 403 || res.status === 400) return null;
  if (res.status === 429) throw new SteamError("Steam просит подождать");
  if (!res.ok) return undefined;
  const list = (await res.json())?.playerstats?.stats;
  if (!Array.isArray(list) || !list.length) return null;
  const out: Record<string, number> = {};
  for (const s of list) if (typeof s.name === "string" && Number.isFinite(s.value)) out[s.name] = s.value;
  return out;
}

async function sync() {
  const { data, error } = await db.from("players").select("steam_id").eq("side", "clan")
    .order("stats_at", { ascending: true, nullsFirst: true }).limit(200);
  if (error) throw error;
  let done = 0;
  for (let i = 0; i < data.length; i += 8) {
    const rows = (await Promise.all(data.slice(i, i + 8).map(async ({ steam_id }) => ({ steam_id, stats: await statsOf(steam_id) }))))
      .filter((r) => r.stats !== undefined);
    if (!rows.length) continue;
    const { error } = await db.rpc("stats_apply", { rows });
    if (error) throw error;
    done += rows.length;
  }
  return done;
}

async function servers(query: string) {
  // Звёздочки и слэши в фильтре Steam служебные
  const clean = query.replace(/[\\*]/g, " ").trim().slice(0, 60);
  const res = await steam("/IGameServersService/GetServerList/v1/", { filter: `\\appid\\${RUST}\\name_match\\*${clean}*`, limit: "200" });
  if (!res.ok) throw new SteamError(`Steam ответил ошибкой ${res.status}`);
  const list = (await res.json())?.response?.servers ?? [];
  return list
    .map((s: any) => ({ name: String(s.name ?? "").slice(0, 160), addr: `${String(s.addr ?? "").split(":")[0]}:${s.gameport}`, players: s.players ?? 0, max: s.max_players ?? 0 }))
    .filter((s: any) => s.name && s.max > 0)
    .sort((a: any, b: any) => b.players - a.players)
    .slice(0, 100);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  let isCron = false, access = "";
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    isCron = true;
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    const { data: profile } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
    access = profile?.access ?? "";
    if (!["viewer", "admin", "owner"].includes(access)) return reply({ error: "Нет доступа" }, 403);
  }
  const isAdmin = access === "admin" || access === "owner";
  if (!Deno.env.get("STEAM_API_KEY")?.trim()) return reply({ no_key: true });
  const body = await req.json().catch(() => ({}));

  try {
    if (body.action === "sync") {
      const { data: free } = await db.rpc("stats_claim", { min_seconds: isCron || (isAdmin && body.force) ? 15 : 600 });
      if (!free) return reply({ skipped: true });
      return reply({ updated: await sync() });
    }
    if (body.action === "servers" && (isAdmin || isCron)) {
      if (typeof body.query !== "string" || body.query.trim().length < 2) return reply({ servers: [] });
      return reply({ servers: await servers(body.query) });
    }
    return reply({ error: "Неверный запрос" }, 400);
  } catch (e) {
    if (e instanceof SteamError) return reply({ error: e.message }, 502);
    console.error("rust-stats failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить статистику" }, 500);
  }
});
