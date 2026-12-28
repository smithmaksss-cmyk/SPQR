// Данные Steam для сайта: ник, аватар, статус, текущий сервер, баны, часы.
// Ключ хранится в секрете STEAM_API_KEY и в браузер не попадает.
import { createClient } from "npm:@supabase/supabase-js@2";

const RUST_APP_ID = 252490;
const STEAM = "https://api.steampowered.com";
const FULL_SYNC_SECONDS = 110;
const HOURS_PER_RUN = 30;
const HOURS_FRESH_MS = 6 * 3_600_000;
const ME_PAUSE_MS = 20_000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const secretKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();

const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

class SteamError extends Error {}

async function ask(path: string, params: Record<string, string>) {
  const url = new URL(STEAM + path);
  url.searchParams.set("key", Deno.env.get("STEAM_API_KEY")!.trim());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    return await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch {
    // Текст исходной ошибки не показываем: в нём может быть адрес с ключом
    throw new SteamError("Steam не отвечает");
  }
}

async function steam(path: string, params: Record<string, string>) {
  const res = await ask(path, params);
  if (res.status === 401 || res.status === 403) throw new SteamError("Steam не принял ключ");
  if (res.status === 429) throw new SteamError("Steam просит подождать: слишком много запросов");
  if (!res.ok) throw new SteamError(`Steam ответил ошибкой ${res.status}`);
  return await res.json();
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const isRust = (p: any) => String(p.gameid ?? "") === String(RUST_APP_ID);
const addrOf = (p: any): string | null =>
  isRust(p) && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(p.gameserverip ?? "") && !p.gameserverip.startsWith("0.0.0.0") ? p.gameserverip : null;

// Названия серверов по адресу. Запоминаем на сутки, чтобы не спрашивать Steam лишний раз
async function serverNames(addrs: string[]) {
  const names = new Map<string, string | null>();
  if (!addrs.length) return names;
  const dayAgo = Date.now() - 86_400_000;
  const { data } = await db.from("game_servers").select("addr, name, checked_at").in("addr", addrs);
  for (const s of data ?? []) if (Date.parse(s.checked_at) > dayAgo) names.set(s.addr, s.name);
  for (const addr of addrs.filter((a) => !names.has(a)).slice(0, 10)) {
    try {
      const [ip, port] = addr.split(":");
      const r = await steam("/IGameServersService/GetServerList/v1/", { filter: `\\appid\\${RUST_APP_ID}\\gameaddr\\${ip}`, limit: "100" });
      const hit = (r?.response?.servers ?? []).find((s: any) => String(s.gameport) === port);
      const name = hit?.name ? String(hit.name).slice(0, 160) : null;
      names.set(addr, name);
      await db.from("game_servers").upsert({ addr, name, checked_at: new Date().toISOString() });
    } catch { /* без названия покажем адрес */ }
  }
  return names;
}

async function syncProfiles(ids: string[]) {
  let changed = 0;
  for (const part of chunks(ids, 100)) {
    const [sum, bans] = await Promise.all([
      steam("/ISteamUser/GetPlayerSummaries/v2/", { steamids: part.join(",") }),
      steam("/ISteamUser/GetPlayerBans/v1/", { steamids: part.join(",") }).catch(() => null),
    ]);
    const people: any[] = sum?.response?.players ?? [];
    const names = await serverNames([...new Set(people.map(addrOf).filter((a): a is string => !!a))]);
    const banOf = new Map<string, any>((bans?.players ?? []).map((b: any) => [b.SteamId, b]));
    const rows = people.map((p: any) => {
      const b = banOf.get(p.steamid);
      const addr = addrOf(p);
      return {
        steam_id: p.steamid,
        nickname: p.personaname,
        avatar_url: p.avatarfull,
        profile_url: p.profileurl,
        is_public: p.communityvisibilitystate === 3,
        persona_state: p.personastate ?? 0,
        game_id: p.gameid ?? null,
        game_name: p.gameextrainfo ?? null,
        server_addr: addr,
        server_name: addr ? names.get(addr) ?? null : null,
        steam_created_at: p.timecreated ? new Date(p.timecreated * 1000).toISOString() : null,
        vac_bans: b ? b.NumberOfVACBans : null,
        game_bans: b ? b.NumberOfGameBans : null,
        days_since_ban: b ? b.DaysSinceLastBan : null,
      };
    });
    if (!rows.length) continue;
    const { data, error } = await db.rpc("steam_apply", { rows });
    if (error) throw error;
    changed += data ?? 0;
  }
  return changed;
}

const tenth = (minutes: number) => Math.round(minutes / 6) / 10;

// Возвращает минуты в Rust за всё время, если они открыты
async function hoursOf(steam_id: string): Promise<number> {
  const r = await steam("/IPlayerService/GetOwnedGames/v1/", { steamid: steam_id, include_played_free_games: "1" });
  const patch: Record<string, unknown> = { hours_synced_at: new Date().toISOString() };
  const games: any[] | undefined = r?.response?.games;
  let minutes = 0;
  if (games?.length) {
    const total = games.reduce((n, g) => n + (g.playtime_forever ?? 0), 0);
    // Нули при открытом списке игр значат, что время скрыто настройками приватности
    if (total > 0) {
      const rust = games.find((g) => g.appid === RUST_APP_ID);
      patch.steam_hours = Math.round(total / 60);
      patch.steam_hours_2w = tenth(games.reduce((n, g) => n + (g.playtime_2weeks ?? 0), 0));
      if (rust) {
        minutes = rust.playtime_forever ?? 0;
        patch.rust_hours = Math.round(minutes / 60);
        patch.rust_hours_2w = tenth(rust.playtime_2weeks ?? 0);
      }
    }
  }
  await db.from("players").update(patch).eq("steam_id", steam_id);
  return minutes;
}

// Часы запрашиваются по одному игроку, поэтому раз в 6 часов и небольшими порциями
async function syncHours(ids: string[] | null) {
  const old = new Date(Date.now() - HOURS_FRESH_MS).toISOString();
  let q = db.from("players").select("steam_id")
    .or(`hours_synced_at.is.null,hours_synced_at.lt.${old}`)
    .order("hours_synced_at", { ascending: true, nullsFirst: true })
    .limit(HOURS_PER_RUN);
  if (ids) q = q.in("steam_id", ids.slice(0, 100));
  const { data, error } = await q;
  if (error) throw error;
  for (const part of chunks(data ?? [], 5)) await Promise.all(part.map(({ steam_id }) => hoursOf(steam_id)));
}

// Кнопка «Обновить» в личном профиле: только свой Steam, привязанный к этому входу
async function syncMe(steamId: string) {
  const { data: p, error } = await db.from("players").select("hours_synced_at").eq("steam_id", steamId).maybeSingle();
  if (error) throw error;
  if (!p) return reply({ error: "Твоего Steam нет в базе" }, 404);
  if (p.hours_synced_at && Date.now() - Date.parse(p.hours_synced_at) < ME_PAUSE_MS) return reply({ skipped: true });
  const [, minutes] = await Promise.all([syncProfiles([steamId]), hoursOf(steamId)]);

  const res = await ask("/ISteamUserStats/GetUserStatsForGame/v2/", { appid: String(RUST_APP_ID), steamid: steamId });
  let stats: Record<string, number> | null = null;
  if (res.ok) {
    const list = (await res.json())?.playerstats?.stats;
    if (Array.isArray(list) && list.length) {
      stats = {};
      for (const s of list) if (typeof s.name === "string" && Number.isFinite(s.value)) stats[s.name] = s.value;
      if (minutes > 0) stats.rust_minutes = minutes;
    }
  } else if (res.status !== 403 && res.status !== 400) {
    // 403 и пустой 400 значат, что игровая информация закрыта. Остальное: временный сбой
    return reply({ stats: "error" });
  }
  const { error: failed } = await db.rpc("stats_apply", { rows: [{ steam_id: steamId, stats }] });
  if (failed) throw failed;
  return reply({ stats: stats ? "open" : "hidden" });
}

// Проверка одного игрока для админа: что именно Steam отдаёт, а что скрывает. Заодно обновляет его данные
async function check(steamId: string) {
  const { data: p, error } = await db.from("players").select("id").eq("steam_id", steamId).maybeSingle();
  if (error) throw error;
  if (!p) return reply({ error: "Этого Steam нет в базе" }, 404);
  const [sum, owned, last, res] = await Promise.all([
    steam("/ISteamUser/GetPlayerSummaries/v2/", { steamids: steamId }),
    steam("/IPlayerService/GetOwnedGames/v1/", { steamid: steamId, include_played_free_games: "1", include_appinfo: "1" }),
    steam("/IPlayerService/GetRecentlyPlayedGames/v1/", { steamid: steamId }).catch(() => null),
    ask("/ISteamUserStats/GetUserStatsForGame/v2/", { appid: String(RUST_APP_ID), steamid: steamId }),
    syncProfiles([steamId]),
  ]);
  const who = sum?.response?.players?.[0];
  if (!who) return reply({ error: "Steam не нашёл такой аккаунт" }, 404);

  const all: any[] = owned?.response?.games ?? [];
  const played = all.filter((g) => g.playtime_forever > 0).sort((a, b) => b.playtime_forever - a.playtime_forever);
  const of = (id: number) => played.find((g) => g.appid === id)?.playtime_forever ?? 0;
  const recent: any[] = last?.response?.games ?? [];
  const minutes = of(RUST_APP_ID);
  if (played.length) {
    // CS2 и Dota 2 подробно обновит функция games: ставим запись в начало её очереди
    const { error } = await db.from("player_games").upsert({
      player_id: p.id, hidden: false, total_minutes: played.reduce((n, g) => n + g.playtime_forever, 0),
      recent_minutes: all.reduce((n, g) => n + (g.playtime_2weeks ?? 0), 0),
      rust_minutes: minutes, cs_minutes: of(730), dota_minutes: of(570), played: played.length,
      games: played.slice(0, 200).map((g) => ({ id: g.appid, name: String(g.name ?? g.appid).slice(0, 120), min: g.playtime_forever, two: g.playtime_2weeks ?? 0, last: g.rtime_last_played ?? 0 })),
      synced_at: new Date(Date.now() - HOURS_FRESH_MS).toISOString(),
    });
    if (error) throw error;
  }

  let state = "error", stats: Record<string, number> | null = null;
  if (res.ok) {
    const list = (await res.json())?.playerstats?.stats;
    state = Array.isArray(list) && list.length ? "open" : "empty";
    if (state === "open") {
      stats = {};
      for (const s of list) if (typeof s.name === "string" && Number.isFinite(s.value)) stats[s.name] = s.value;
      if (minutes > 0) stats.rust_minutes = minutes;
    }
  } else if (res.status === 403 || res.status === 400) state = "closed";
  if (state !== "error") {
    const { error } = await db.rpc("stats_apply", { rows: [{ steam_id: steamId, stats }] });
    if (error) throw error;
  }
  return reply({
    name: who.personaname, open: who.communityvisibilitystate === 3, playing: who.gameextrainfo ?? null,
    games: { state: !all.length ? "hidden" : played.length ? "open" : "no_hours", count: all.length, played: played.length, minutes: played.reduce((n, g) => n + g.playtime_forever, 0) },
    rust: { listed: all.some((g) => g.appid === RUST_APP_ID), minutes, recent: recent.find((g) => g.appid === RUST_APP_ID)?.playtime_forever ?? null },
    recent: recent.slice(0, 5).map((g) => ({ name: String(g.name ?? g.appid).slice(0, 80), two: g.playtime_2weeks ?? 0 })),
    stats: { state, code: res.status },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  // Кто спрашивает: проверяем вход и доступ сами. База ходит со своим ключом
  let access = "", mySteam: string | null = null;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
    access = "admin";
  } else {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return reply({ error: "Нужно войти" }, 401);
    const { data: auth } = await db.auth.getUser(token);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    const { data: profile } = await db.from("profiles").select("access, steam_id").eq("id", auth.user.id).maybeSingle();
    access = profile?.access ?? "";
    mySteam = profile?.steam_id ?? null;
  }
  const isAdmin = access === "admin" || access === "owner";

  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Неверный запрос" }, 400); }

  const forMe = body?.action === "me";
  if (!isAdmin && access !== "viewer" && !forMe) return reply({ error: "Нет доступа" }, 403);
  if (forMe && !mySteam) return reply({ error: "Сначала привяжи Steam" }, 400);
  if (!Deno.env.get("STEAM_API_KEY")?.trim()) return reply({ no_key: true });

  try {
    if (forMe) return await syncMe(mySteam!);

    if (body?.action === "check") {
      if (!isAdmin) return reply({ error: "Нет доступа" }, 403);
      if (typeof body.id !== "string" || !/^7656119\d{10}$/.test(body.id)) return reply({ error: "Неверный запрос" }, 400);
      return await check(body.id);
    }

    if (body?.action === "resolve") {
      if (!isAdmin) return reply({ error: "Нет доступа" }, 403);
      const names = (Array.isArray(body.names) ? body.names : [])
        .filter((n: unknown) => typeof n === "string" && /^[\w-]{2,64}$/.test(n)).slice(0, 50);
      const found: Record<string, string | null> = {};
      for (const part of chunks(names as string[], 5)) {
        await Promise.all(part.map(async (name) => {
          const r = await steam("/ISteamUser/ResolveVanityURL/v1/", { vanityurl: name });
          found[name] = r?.response?.success === 1 ? r.response.steamid : null;
        }));
      }
      return reply({ found });
    }

    if (body?.action === "sync") {
      let ids: string[] | null = null;
      if (isAdmin && Array.isArray(body.ids) && body.ids.length) {
        ids = body.ids.filter((x: unknown) => typeof x === "string" && /^7656119\d{10}$/.test(x)).slice(0, 200);
      } else {
        const { data: mine, error } = await db.rpc("steam_claim", { min_seconds: FULL_SYNC_SECONDS });
        if (error) throw error;
        if (!mine) return reply({ skipped: true });
      }
      let all = ids;
      if (!all) {
        const { data, error } = await db.from("players").select("steam_id").limit(1000);
        if (error) throw error;
        all = (data ?? []).map((p) => p.steam_id);
      }
      const changed = all.length ? await syncProfiles(all) : 0;
      await syncHours(ids);
      return reply({ changed });
    }
    return reply({ error: "Неизвестное действие" }, 400);
  } catch (e) {
    if (e instanceof SteamError) return reply({ error: e.message }, 502);
    console.error("steam function failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить данные Steam" }, 500);
  }
});
