// Серверы и время игры по ссылке BattleMetrics, которую админ добавил вручную.
// Нужен секрет BATTLEMETRICS_TOKEN: API доступен только по подписке.
import { createClient } from "npm:@supabase/supabase-js@2";

const FRESH_MINUTES = 10;
const PER_RUN = 25;
const KEEP_SERVERS = 25;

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

// Ошибка, из-за которой нет смысла пробовать остальных
class StopError extends Error {}

async function load(bmId: string) {
  let res: Response;
  try {
    res = await fetch(`https://api.battlemetrics.com/players/${bmId}?include=server&fields[server]=name,ip,port`, {
      headers: { Authorization: `Bearer ${Deno.env.get("BATTLEMETRICS_TOKEN")!.trim()}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new StopError("BattleMetrics не отвечает");
  }
  if (res.status === 401) throw new StopError("BattleMetrics не принял токен");
  if (res.status === 403) throw new StopError("BattleMetrics требует активную подписку");
  if (res.status === 429) throw new StopError("BattleMetrics просит подождать");
  if (res.status === 404) return { bm_error: "Такого профиля нет на BattleMetrics" };
  if (!res.ok) throw new StopError(`BattleMetrics ответил ошибкой ${res.status}`);

  const body = await res.json();
  const servers = new Map<string, any>((body.included ?? []).filter((x: any) => x.type === "server").map((x: any) => [x.id, x]));
  const list = (body.data?.relationships?.servers?.data ?? [])
    .map((ref: any) => {
      const s = servers.get(ref.id);
      return {
        id: ref.id,
        name: s?.attributes?.name ?? "Сервер",
        game: s?.relationships?.game?.data?.id ?? null,
        hours: Math.round((ref.meta?.timePlayed ?? 0) / 360) / 10,
        first: ref.meta?.firstSeen ?? null,
        last: ref.meta?.lastSeen ?? null,
        online: ref.meta?.online === true,
      };
    })
    .filter((s: any) => !s.game || s.game === "rust")
    .sort((a: any, b: any) => Number(b.online) - Number(a.online) || String(b.last).localeCompare(String(a.last)))
    .slice(0, KEEP_SERVERS);
  return { bm_name: body.data?.attributes?.name ?? null, bm_servers: list, bm_error: null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return reply({ error: "Нужно войти" }, 401);
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
  const { data: profile } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
  if (!["viewer", "admin", "owner"].includes(profile?.access)) return reply({ error: "Нет доступа" }, 403);

  if (!Deno.env.get("BATTLEMETRICS_TOKEN")?.trim()) return reply({ no_token: true });

  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Неверный запрос" }, 400); }
  const ids = (Array.isArray(body?.ids) ? body.ids : [])
    .filter((x: unknown) => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x)).slice(0, PER_RUN);

  const old = new Date(Date.now() - FRESH_MINUTES * 60_000).toISOString();
  let q = db.from("players").select("id, bm_id").not("bm_id", "is", null)
    .or(`bm_synced_at.is.null,bm_synced_at.lt.${old}`)
    .order("bm_synced_at", { ascending: true, nullsFirst: true }).limit(PER_RUN);
  if (ids.length) q = q.in("id", ids);
  const { data: players, error } = await q;
  if (error) return reply({ error: "База не отвечает" }, 500);

  try {
    for (let i = 0; i < players.length; i += 5) {
      await Promise.all(players.slice(i, i + 5).map(async (p) => {
        const patch = await load(p.bm_id);
        // Ссылку могли сменить, пока шёл запрос
        await db.from("players").update({ ...patch, bm_synced_at: new Date().toISOString() }).eq("id", p.id).eq("bm_id", p.bm_id);
      }));
    }
    return reply({ updated: players.length });
  } catch (e) {
    if (e instanceof StopError) return reply({ error: e.message }, 502);
    console.error("battlemetrics failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить данные BattleMetrics" }, 500);
  }
});
