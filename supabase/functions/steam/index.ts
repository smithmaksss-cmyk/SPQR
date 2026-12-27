// Данные Steam для сайта: ник, аватар, статус, баны, часы в Rust.
// Ключ хранится в секрете STEAM_API_KEY и в браузер не попадает.
import { createClient } from "npm:@supabase/supabase-js@2";

const RUST_APP_ID = 252490;
const STEAM = "https://api.steampowered.com";
const FULL_SYNC_SECONDS = 110;
const HOURS_PER_RUN = 30;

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

async function steam(path: string, params: Record<string, string>) {
  const url = new URL(STEAM + path);
  url.searchParams.set("key", Deno.env.get("STEAM_API_KEY")!.trim());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch {
    // Текст исходной ошибки не показываем: в нём может быть адрес с ключом
    throw new SteamError("Steam не отвечает");
  }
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

async function syncProfiles(ids: string[]) {
  let changed = 0;
  for (const part of chunks(ids, 100)) {
    const [sum, bans] = await Promise.all([
      steam("/ISteamUser/GetPlayerSummaries/v2/", { steamids: part.join(",") }),
      steam("/ISteamUser/GetPlayerBans/v1/", { steamids: part.join(",") }).catch(() => null),
    ]);
    const banOf = new Map<string, any>((bans?.players ?? []).map((b: any) => [b.SteamId, b]));
    const rows = (sum?.response?.players ?? []).map((p: any) => {
      const b = banOf.get(p.steamid);
      return {
        steam_id: p.steamid,
        nickname: p.personaname,
        avatar_url: p.avatarfull,
        profile_url: p.profileurl,
        is_public: p.communityvisibilitystate === 3,
        persona_state: p.personastate ?? 0,
        game_id: p.gameid ?? null,
        game_name: p.gameextrainfo ?? null,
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

// Часы запрашиваются по одному игроку, поэтому раз в сутки и небольшими порциями
async function syncHours(ids: string[] | null) {
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  let q = db.from("players").select("steam_id")
    .or(`hours_synced_at.is.null,hours_synced_at.lt.${dayAgo}`)
    .order("hours_synced_at", { ascending: true, nullsFirst: true })
    .limit(HOURS_PER_RUN);
  if (ids) q = q.in("steam_id", ids.slice(0, 100));
  const { data, error } = await q;
  if (error) throw error;
  for (const part of chunks(data ?? [], 5)) {
    await Promise.all(part.map(async ({ steam_id }) => {
      const r = await steam("/IPlayerService/GetOwnedGames/v1/", {
        steamid: steam_id,
        include_played_free_games: "1",
        "appids_filter[0]": String(RUST_APP_ID),
      });
      const game = (r?.response?.games ?? []).find((g: any) => g.appid === RUST_APP_ID);
      const patch: Record<string, unknown> = { hours_synced_at: new Date().toISOString() };
      if (game) patch.rust_hours = Math.round(game.playtime_forever / 60);
      await db.from("players").update(patch).eq("steam_id", steam_id);
    }));
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  // Кто спрашивает: проверяем вход и доступ сами
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "Нужно войти" }, 401);
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
  const { data: profile } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
  const access = profile?.access;
  const isAdmin = access === "admin" || access === "owner";
  if (!isAdmin && access !== "viewer") return reply({ error: "Нет доступа" }, 403);

  if (!Deno.env.get("STEAM_API_KEY")?.trim()) return reply({ no_key: true });

  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Неверный запрос" }, 400); }

  try {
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
