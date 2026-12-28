// Кто сейчас в голосовых каналах Discord. Бот ненадолго подключается к событиям сервера,
// пока страницу кто-то смотрит, и держит в базе только текущий список. Звук не слушает и историю не пишет.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const ADMINISTRATOR = 1n << 3n;
const VIEW = 1n << 10n;
const ALL = (1n << 60n) - 1n;
const INTENTS = (1 << 0) | (1 << 7); // сервер и голосовые каналы
const LIFE_MS = 120_000;
const KEEP_MS = 10_000;
// Discord даёт боту 1000 входов в сутки, и за перебор меняет токен. Держимся далеко от края
const SPARE = 150;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const token = () => Deno.env.get("DISCORD_BOT_TOKEN")!.trim();

// Виден ли человеку канал: роли сервера, потом исключения канала
function sees(guild: any, channel: any, user: string, roles: string[]): boolean {
  if (guild.owner_id === user) return true;
  const mine = new Set<string>([guild.id, ...roles]);
  let p = (guild.roles as any[]).filter((r) => mine.has(r.id)).reduce((a, r) => a | BigInt(r.permissions), 0n);
  if (p & ADMINISTRATOR) p = ALL;
  else {
    const over: any[] = channel.permission_overwrites ?? [];
    const all = over.find((o) => o.id === guild.id);
    if (all) p = (p & ~BigInt(all.deny)) | BigInt(all.allow);
    let deny = 0n, allow = 0n;
    for (const o of over) if (o.type === 0 && o.id !== guild.id && mine.has(o.id)) { deny |= BigInt(o.deny); allow |= BigInt(o.allow); }
    p = (p & ~deny) | allow;
    const own = over.find((o) => o.type === 1 && o.id === user);
    if (own) p = (p & ~BigInt(own.deny)) | BigInt(own.allow);
  }
  return (p & VIEW) !== 0n;
}

type Lease = { lease: string; guild: string; viewers: { id: string; roles: string[] }[] };

function hold({ lease, guild: guildId, viewers }: Lease) {
  let first!: (ok: boolean) => void;
  const ready = new Promise<boolean>((r) => { first = r; });
  const done = (async () => {
    const res = await fetch(`${API}/gateway/bot`, { headers: { Authorization: `Bot ${token()}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`gateway ${res.status}`);
    const gate = await res.json();
    if ((gate.session_start_limit?.remaining ?? 0) < SPARE) throw new Error("gateway limit");

    const ws = new WebSocket(`${gate.url}/?v=10&encoding=json`);
    const people = new Map<string, any>();
    let guild: any = null, seq: number | null = null, sent = "", busy = false, again = false, over = false;
    const timers: number[] = [];

    await new Promise<void>((finish) => {
      const end = () => { if (over) return; over = true; for (const t of timers) clearInterval(t); try { ws.close(1000); } catch { /* уже закрыт */ } finish(); };
      // Функцию скоро остановят: освобождаем место, чтобы страница сразу запустила новую
      addEventListener("beforeunload", end);
      timers.push(setTimeout(end, LIFE_MS));

      const list = () => (guild.channels as any[]).filter((c) => c.type === 2 || c.type === 13)
        .map((c) => ({ c, at: (guild.channels as any[]).find((x) => x.id === c.parent_id)?.position ?? -1 }))
        .sort((a, b) => a.at - b.at || a.c.position - b.c.position)
        .map(({ c }) => ({ id: c.id, name: c.name, sees: viewers.filter((v) => sees(guild, c, v.id, v.roles)).map((v) => v.id),
          people: [...people.values()].filter((p) => p.channel === c.id).map(({ channel: _, ...p }) => p) }));
      const save = async (force = false) => {
        if (!guild || over) return;
        if (busy) { again = true; return; }
        busy = true;
        const now = list(), text = JSON.stringify(now), fresh = text !== sent;
        if (fresh || force) {
          const { data, error } = await db.rpc("voice_keep", { p_lease: lease, p_channels: fresh ? now : null });
          if (!error) { sent = text; first(true); if (data !== true) end(); }
        }
        busy = false;
        if (again) { again = false; await save(); }
      };
      const put = (v: any, member?: any) => {
        if (!v.channel_id) { people.delete(v.user_id); return; }
        const u = member?.user, old = people.get(v.user_id);
        people.set(v.user_id, { id: v.user_id, channel: v.channel_id, mute: !!(v.mute || v.self_mute || v.suppress), deaf: !!(v.deaf || v.self_deaf), live: !!v.self_stream, cam: !!v.self_video,
          bot: u ? !!u.bot : old?.bot ?? false, name: u ? member.nick ?? u.global_name ?? u.username : old?.name ?? null });
      };

      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.s) seq = m.s;
        if (m.op === 10) {
          const beat = () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 1, d: seq })); };
          timers.push(setInterval(beat, m.d.heartbeat_interval));
          ws.send(JSON.stringify({ op: 2, d: { token: token(), intents: INTENTS, properties: { os: "linux", browser: "spqr", device: "spqr" }, presence: { status: "invisible", since: null, activities: [], afk: false } } }));
        } else if (m.op === 1) ws.send(JSON.stringify({ op: 1, d: seq }));
        else if (m.op === 7 || m.op === 9) end();
        else if (m.op !== 0) return;
        else if (m.t === "GUILD_CREATE" && m.d.id === guildId) {
          guild = { id: m.d.id, owner_id: m.d.owner_id, roles: m.d.roles, channels: m.d.channels };
          const who = new Map((m.d.members ?? []).map((x: any) => [x.user?.id, x]));
          for (const v of m.d.voice_states ?? []) put(v, who.get(v.user_id));
          save(true);
          timers.push(setInterval(() => save(true), KEEP_MS));
        } else if (!guild || (m.d.guild_id ?? m.d.id) !== guildId) return;
        else if (m.t === "VOICE_STATE_UPDATE") { put(m.d, m.d.member); save(); }
        else if (m.t === "CHANNEL_CREATE" || m.t === "CHANNEL_UPDATE") { guild.channels = [...guild.channels.filter((c: any) => c.id !== m.d.id), m.d]; save(); }
        else if (m.t === "CHANNEL_DELETE") { guild.channels = guild.channels.filter((c: any) => c.id !== m.d.id); save(); }
        else if (m.t === "GUILD_ROLE_CREATE" || m.t === "GUILD_ROLE_UPDATE") { guild.roles = [...guild.roles.filter((r: any) => r.id !== m.d.role.id), m.d.role]; save(); }
        else if (m.t === "GUILD_ROLE_DELETE") { guild.roles = guild.roles.filter((r: any) => r.id !== m.d.role_id); save(); }
      };
      ws.onclose = (e) => { if (!over) console.error("voice gateway closed", e.code); end(); };
      ws.onerror = () => end();
    });
  })().catch((e) => { console.error("voice failed", (e as Error)?.message ?? "unknown"); })
    .finally(async () => { first(false); await db.rpc("voice_stop", { p_lease: lease }); });
  return { ready, done };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  let user = "";
  const cron = req.headers.get("x-cron-token");
  if (cron) {
    // Проверка связи с сервера: ответ только «получилось» или «нет», самого списка в нём нет
    const { data: ok } = await db.rpc("discord_cron_ok", { token: cron });
    if (ok !== true) return reply({ error: "Нет доступа" }, 403);
    user = (await db.from("profiles").select("id").eq("access", "owner").limit(1).maybeSingle()).data?.id ?? "";
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getClaims(jwt).catch(() => ({ data: null }));
    if (auth?.claims?.sub && auth.claims.role === "authenticated") user = auth.claims.sub;
  }
  if (!user) return reply({ error: "Нужно войти" }, 401);
  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ error: "Бот Discord ещё не подключён" }, 409);

  const { data, error } = await db.rpc("voice_start", { p_user: user });
  if (error) { console.error("voice_start failed", error.code); return reply({ error: "Не удалось узнать, кто в голосовых" }, 500); }
  if (data.denied) return reply({ error: "Нет доступа" }, 403);
  if (data.busy) return reply({ ok: true });
  const { ready, done } = hold(data as Lease);
  (globalThis as any).EdgeRuntime.waitUntil(done);
  const ok = await Promise.race([ready, new Promise<boolean>((r) => setTimeout(() => r(false), 9_000))]);
  return ok ? reply({ ok: true }) : reply({ error: "Discord не ответил" }, 502);
});
