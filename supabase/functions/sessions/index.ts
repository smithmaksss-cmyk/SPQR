// Раз в минуту спрашивает у Steam, на каком сервере Rust сейчас играют участники клана,
// которые привязали Steam и дали согласие. О невидимках Steam молчит: их ищем на серверах через трекер (BattleMetrics).
// Сеансы складывает база.
import { createClient } from "npm:@supabase/supabase-js@2";

const RUST = "252490";
const STEAM = "https://api.steampowered.com";

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function steam(path: string, params: Record<string, string>) {
  const res = await fetch(`${STEAM}${path}?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), ...params })}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Steam ${res.status}`);
  return await res.json();
}

// Названия серверов храним сутки, их же показывает список игроков
async function serverNames(addrs: string[]) {
  const names = new Map<string, string | null>();
  if (!addrs.length) return names;
  const { data } = await db.from("game_servers").select("addr, name, checked_at").in("addr", addrs);
  for (const s of data ?? []) if (Date.parse(s.checked_at) > Date.now() - 86_400_000) names.set(s.addr, s.name);
  for (const addr of addrs.filter((a) => !names.has(a)).slice(0, 10)) {
    try {
      const [ip, port] = addr.split(":");
      const r = await steam("/IGameServersService/GetServerList/v1/", { filter: `\\appid\\${RUST}\\gameaddr\\${ip}`, limit: "100" });
      const hit = (r?.response?.servers ?? []).find((s: any) => String(s.gameport) === port);
      const name = hit?.name ? String(hit.name).slice(0, 160) : null;
      names.set(addr, name);
      await db.from("game_servers").upsert({ addr, name, checked_at: new Date().toISOString() });
    } catch { /* без названия покажем адрес */ }
  }
  return names;
}

type Seen = { s: string; bm: string | null; rust: boolean; addr: string | null; name: string | null; since: string | null };
const CLAN = "https://rlhlyzhqyvzfaqqrbokh.supabase.co/functions/v1/clan";
// Трекер не ответил: обходимся тем, что сказал Steam
async function onServers(people: any[], due: any[]): Promise<Map<string, Seen>> {
  try {
    const { data: k } = await db.rpc("tracker_key"), bm = new Map(due.map((x) => [x.steam_id, x.bm_id]));
    const res = await fetch(CLAN, { method: "POST", headers: { "Content-Type": "application/json", "x-bot": k.secret }, body: JSON.stringify({ people: people.map((p) => ({ s: p.steamid, n: p.personaname, b: bm.get(p.steamid) ?? null })) }), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) { await res.body?.cancel(); throw new Error(`clan ${res.status}`); }
    return new Map(((await res.json()).people as Seen[]).map((x) => [x.s, x]));
  } catch (e) { console.error("tracker failed", /^clan \d+$/.test((e as Error)?.message ?? "") ? (e as Error).message : (e as Error)?.name ?? "unknown"); return new Map(); }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const { data: ok } = await db.rpc("discord_cron_ok", { token: req.headers.get("x-cron-token") ?? "" });
  if (ok !== true) return reply({ error: "Нет доступа" }, 403);
  if (!Deno.env.get("STEAM_API_KEY")?.trim()) return reply({ no_key: true });
  try {
    const { data, error } = await db.rpc("play_people");
    if (error) throw error;
    const ids = (data ?? []).map((x: any) => x.steam_id as string);
    const people: any[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const r = await steam("/ISteamUser/GetPlayerSummaries/v2/", { steamids: ids.slice(i, i + 100).join(",") });
      people.push(...(r?.response?.players ?? []));
    }
    const addrOf = (p: any) => (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(p.gameserverip ?? "") && !p.gameserverip.startsWith("0.0.0.0") ? p.gameserverip as string : null);
    const inRust = people.filter((p) => String(p.gameid ?? "") === RUST);
    const names = await serverNames([...new Set(inRust.map(addrOf).filter((a): a is string => !!a))]);
    const seen = people.length ? await onServers(people, data ?? []) : new Map<string, Seen>();
    // Трекер нашёл профиль BattleMetrics, а в карточке его нет: записываем
    for (const x of data ?? []) { const bm = seen.get(x.steam_id)?.bm; if (bm && !x.bm_id) await db.from("players").update({ bm_id: bm }).eq("steam_id", x.steam_id).is("bm_id", null); }
    const rows = people.map((p) => {
      const rust = String(p.gameid ?? "") === RUST, addr = rust ? addrOf(p) : null, t = seen.get(p.steamid);
      const row = { steam_id: p.steamid, rust, addr, name: addr ? names.get(addr) ?? null : null, since: null as string | null };
      // Steam открыто показывает другую игру: ему и верим
      if (!t?.rust || (p.gameid && !rust)) return row;
      // Невидимка или сервер скрыт: берём то, что видно на серверах. Если сервер известен обоим, уточняем время входа
      if (!addr && (t.addr || !rust)) return { ...row, rust: true, addr: t.addr, name: t.name, since: t.since };
      return addr && addr === t.addr ? { ...row, since: t.since } : row;
    });
    if (rows.length) {
      const { error } = await db.rpc("play_apply", { rows });
      if (error) throw error;
    }
    return reply({ seen: rows.length, rust: rows.filter((x) => x.rust).length, hidden: rows.filter((x) => x.rust).length - inRust.length });
  } catch (e) {
    // В тексте ошибки сети может быть адрес с ключом, поэтому пишем только вид ошибки
    console.error("sessions failed", (e as any)?.code ?? (e as Error)?.name ?? "unknown");
    return reply({ error: "Не удалось обновить сеансы" }, 502);
  }
});
