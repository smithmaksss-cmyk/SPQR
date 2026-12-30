// Часы во всех играх Steam, статистика CS2 (Steam) и Dota 2 (OpenDota).
// Steam по Dota счётчиков не отдаёт, поэтому матчи берём у OpenDota: он видит только открытую историю.
import { createClient } from "npm:@supabase/supabase-js@2";

const STEAM = "https://api.steampowered.com";
const DOTA = "https://api.opendota.com/api";
// Без этого OpenDota не считает Turbo, а у некоторых в клане это почти все матчи
const ALL_MODES = "?significant=0";
const RUST = 252490, CS = 730, DOTA2 = 570;
// OpenDota без ключа: 60 запросов в минуту и 3000 в день на адрес, а адрес у функций общий. На игрока уходит до пяти
const PER_RUN = 10;
const FRESH_MIN = 360;
const DOTA_FRESH_MS = 5 * 3_600_000;
const ME_PAUSE_MS = 20_000;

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

class SourceError extends Error {}
type Due = { id: string; steam_id: string; dota_at: string | null };

async function steam(path: string, params: Record<string, string>) {
  const url = `${STEAM}${path}?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), ...params })}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  } catch {
    // В тексте исходной ошибки может быть адрес с ключом
    throw new SourceError("Steam не отвечает");
  }
  if (res.status === 429) throw new SourceError("Steam просит подождать");
  return res;
}

async function save(table: string, row: Record<string, unknown>) {
  const { error } = await db.from(table).upsert(row);
  if (error) throw error;
}
const now = () => new Date().toISOString();

// Возвращает минуты по играм. null: список игр скрыт
async function library(p: Due) {
  const res = await steam("/IPlayerService/GetOwnedGames/v1/", { steamid: p.steam_id, include_played_free_games: "1", include_free_sub: "1", skip_unvetted_apps: "0", include_appinfo: "1" });
  if (!res.ok) return undefined;
  const games: any[] = (await res.json())?.response?.games ?? [];
  const played = games.filter((g) => g.playtime_forever > 0).sort((a, b) => b.playtime_forever - a.playtime_forever);
  if (!played.length) {
    await save("player_games", { player_id: p.id, hidden: true, total_minutes: null, recent_minutes: null, rust_minutes: null, cs_minutes: null, dota_minutes: null, played: null, games: [], synced_at: now() });
    return null;
  }
  const of = (id: number) => played.find((g) => g.appid === id)?.playtime_forever ?? 0;
  const row = {
    player_id: p.id, hidden: false,
    total_minutes: played.reduce((n, g) => n + g.playtime_forever, 0),
    recent_minutes: games.reduce((n, g) => n + (g.playtime_2weeks ?? 0), 0),
    rust_minutes: of(RUST), cs_minutes: of(CS), dota_minutes: of(DOTA2),
    played: played.length,
    games: played.slice(0, 200).map((g) => ({ id: g.appid, name: String(g.name ?? g.appid).slice(0, 120), min: g.playtime_forever, two: g.playtime_2weeks ?? 0, last: g.rtime_last_played ?? 0 })),
    synced_at: now(),
  };
  await save("player_games", row);
  return row;
}

async function cs(p: Due) {
  const res = await steam("/ISteamUserStats/GetUserStatsForGame/v2/", { appid: String(CS), steamid: p.steam_id });
  const list = res.ok ? (await res.json())?.playerstats?.stats : null;
  if (!res.ok && res.status !== 403 && res.status !== 400) return;
  if (!Array.isArray(list) || !list.length) return await save("game_stats", { player_id: p.id, game: "cs", status: "hidden", stats: {}, updated_at: now() });
  const stats: Record<string, number> = {};
  for (const s of list) if (typeof s.name === "string" && /^total_/.test(s.name) && Number.isFinite(s.value) && s.value) stats[s.name] = s.value;
  await save("game_stats", { player_id: p.id, game: "cs", status: "ok", stats, updated_at: now() });
}

// Запросы с ключом платные, поэтому сначала спрашиваем бесплатно, а ключ достаём, только когда лимит кончился
const dotaKey = () => { const all = Deno.env.toObject(); return (all.OPENDOTA_API_KEY ?? all[Object.keys(all).find((k) => /dota/i.test(k)) ?? ""] ?? "").trim(); };
async function openDota(path: string, method = "GET", paid = false): Promise<Response> {
  const key = dotaKey();
  let res: Response;
  try {
    res = await fetch(DOTA + path, { method, headers: paid && key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(15_000) });
  } catch { throw new SourceError("OpenDota не отвечает"); }
  if (res.status === 429 && key && !paid) return await openDota(path, method, true);
  if (res.status === 429) throw new SourceError("OpenDota просит подождать");
  if (res.status === 400 && paid) { console.error("opendota key refused"); throw new SourceError("OpenDota не принял ключ"); }
  return res;
}

// Имена героев одни на весь запуск: новые герои появляются сами
let heroNames: Promise<Map<number, string>> | null = null;
function heroes() {
  heroNames ??= openDota("/heroes").then(async (r) => {
    if (!r.ok) throw new SourceError("OpenDota не отвечает");
    return new Map<number, string>((await r.json()).map((h: any) => [h.id, h.localized_name]));
  }).catch(() => { heroNames = null; return new Map<number, string>(); });
  return heroNames;
}

// Steam не у всех показывает Dota 2 в списке игр, поэтому спрашиваем OpenDota про каждого. seen: Steam видит часы в Dota 2
const SEARCH_MS = 15_000;
async function dota(p: Due, seen: boolean, wait: boolean) {
  const account = String(BigInt(p.steam_id) - 76561197960265728n);
  const get = (path: string, method = "GET") => openDota(`/players/${account}${path}`, method);
  const score = async () => { const r = await get(`/wl${ALL_MODES}`); return r.ok ? await r.json() : null; };
  const about = await get("");
  if (!about.ok && about.status !== 404) return;
  let info = about.ok ? await about.json() : null, wl = info && await score();
  if (info && !wl) return;
  if (!info || !(wl.win + wl.lose)) {
    // OpenDota не ищет матчи сам, пока не попросят. Просим и смотрим ещё раз: если история открыта, матчи появляются за секунды
    await get("/refresh", "POST").catch(() => {});
    if (wait) {
      await new Promise((ok) => setTimeout(ok, SEARCH_MS));
      const again = await get("");
      if (again.ok) { info = await again.json(); wl = await score(); }
    }
  }
  if (!wl || !(wl.win + wl.lose)) {
    // Матчей не видно. Звание бывает открыто и без них: значит, человек играет, а история закрыта
    const rank = info?.rank_tier ?? null;
    return await save("game_stats", { player_id: p.id, game: "dota", status: seen || rank ? "hidden" : "none", stats: rank ? { rank, place: info.leaderboard_rank ?? null } : {}, updated_at: now() });
  }
  const names = await heroes();
  const [totals, played] = await Promise.all(["/totals", "/heroes"].map(async (x) => { const r = await get(x + ALL_MODES); return r.ok ? await r.json() : null; }));
  if (!Array.isArray(totals) || !Array.isArray(played)) return;
  const avg: Record<string, number> = {}, sum: Record<string, number> = {};
  for (const t of totals) if (t.n > 0) { avg[t.field] = Math.round((t.sum / t.n) * 100) / 100; sum[t.field] = Math.round(t.sum); }
  await save("game_stats", {
    player_id: p.id, game: "dota", status: "ok", updated_at: now(),
    stats: {
      rank: info.rank_tier ?? null, place: info.leaderboard_rank ?? null, win: wl.win, lose: wl.lose, avg, sum,
      heroes: played.filter((h: any) => h.games > 0).slice(0, 10).map((h: any) => ({ name: names.get(Number(h.hero_id)) ?? `Герой ${h.hero_id}`, games: h.games, win: h.win, last: h.last_played ?? 0 })),
    },
  });
}

async function one(p: Due, askDota: boolean, wait = true) {
  const lib = await library(p);
  if (lib === undefined) return;
  if (lib) await (lib.cs_minutes ? cs(p) : save("game_stats", { player_id: p.id, game: "cs", status: "none", stats: {}, updated_at: now() }));
  if (askDota) await dota(p, !!lib?.dota_minutes, wait);
}

async function sync() {
  const { data, error } = await db.rpc("games_due", { fresh_minutes: FRESH_MIN, max_rows: PER_RUN });
  if (error) throw error;
  const due = (data ?? []) as Due[];
  let done = 0;
  for (let i = 0; i < due.length; i += 4) {
    const part = due.slice(i, i + 4);
    const res = await Promise.allSettled(part.map((p) => one(p, !p.dota_at || Date.now() - Date.parse(p.dota_at) > DOTA_FRESH_MS)));
    for (const r of res) {
      if (r.status === "fulfilled") done++;
      else if (!(r.reason instanceof SourceError)) console.error("games player failed", r.reason?.message ?? "unknown");
    }
  }
  return done;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  let isCron = false, mySteam: string | null = null, member = false;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    isCron = true;
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    const { data: profile } = await db.from("profiles").select("access, steam_id").eq("id", auth.user.id).maybeSingle();
    member = ["viewer", "admin", "owner"].includes(profile?.access ?? "");
    mySteam = profile?.steam_id ?? null;
    if (!member) return reply({ error: "Нет доступа" }, 403);
  }
  if (!Deno.env.get("STEAM_API_KEY")?.trim()) return reply({ no_key: true });
  const body = await req.json().catch(() => ({}));

  try {
    if (body.action === "me" && !isCron) {
      if (!mySteam) return reply({ error: "Сначала привяжи Steam" }, 400);
      const { data: p } = await db.from("players").select("id, main_id").eq("steam_id", mySteam).maybeSingle();
      if (!p) return reply({ error: "Твоего Steam нет в базе" }, 404);
      // Вместе с основным обновляем и остальные аккаунты этого человека
      const main = p.main_id ?? p.id;
      const { data: all, error } = await db.from("players").select("id, steam_id, player_games(synced_at)").or(`id.eq.${main},main_id.eq.${main}`).limit(6);
      if (error) throw error;
      const mine = (all ?? []).filter((x: any) => !x.player_games?.synced_at || Date.now() - Date.parse(x.player_games.synced_at) >= ME_PAUSE_MS);
      if (!mine.length) return reply({ skipped: true });
      const res = await Promise.allSettled(mine.map((x: any) => one({ id: x.id, steam_id: x.steam_id, dota_at: null }, true, body.dota === true)));
      const bad = res.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (bad && res.every((r) => r.status === "rejected")) throw bad.reason;
      return reply({ updated: res.filter((r) => r.status === "fulfilled").length });
    }
    // Проверка ключа OpenDota: есть ли он и принимают ли его. Сам ключ не показываем
    if (body.action === "dota_key" && isCron) return reply({ has: !!dotaKey(), ok: dotaKey() ? await openDota("/heroes", "GET", true).then((r) => r.ok, () => false) : false });
    if (body.action !== "sync") return reply({ error: "Неверный запрос" }, 400);
    const { data: free } = await db.rpc("games_claim", { min_seconds: isCron ? 60 : 300 });
    if (!free) return reply({ skipped: true });
    return reply({ updated: await sync() });
  } catch (e) {
    if (e instanceof SourceError) return reply({ error: e.message }, 502);
    console.error("games failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить игры" }, 500);
  }
});
