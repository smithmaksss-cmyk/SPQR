// Раз в 5 минут отмечает, когда человек последний раз был в сети Steam и когда писал в Discord клана или сидел в голосовом.
// Только те, кто дал согласие на сайте. Тексты сообщений не читаем в базу и нигде не пишем: нужны автор и время.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

type Row = { src: "discord" | "steam"; id: string; at: string; how: string };

async function discord(path: string): Promise<any> {
  for (let n = 0; ; n++) {
    const res = await fetch(API + path, { headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")!.trim()}`, "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)" }, signal: AbortSignal.timeout(10_000) });
    if (res.ok) return await res.json();
    await res.body?.cancel();
    if (res.status === 429 && n < 2) {
      const wait = Number(res.headers.get("retry-after") ?? 1);
      if (wait <= 5) { await new Promise((r) => setTimeout(r, wait * 1000 + 100)); continue; }
    }
    // Канал закрыт для бота или человек не в голосовом
    if (res.status === 403 || res.status === 404) return null;
    throw new Error(`Discord ${res.status}`);
  }
}
const timeOf = (id: string) => Number(BigInt(id) >> 22n) + 1420070400000;
const newer = (a: string, b?: string) => !b || BigInt(a) > BigInt(b);

async function fromDiscord(due: any, rows: Row[], channels: Record<string, string>) {
  const mine = new Set<string>(due.discord), last = new Map<string, number>();
  if (!due.guild || !mine.size) return 0;
  const [list, threads] = await Promise.all([discord(`/guilds/${due.guild}/channels`), discord(`/guilds/${due.guild}/threads/active`)]);
  const fresh = [...(list ?? []), ...(threads?.threads ?? [])].filter((c: any) => c.last_message_id && newer(c.last_message_id, due.channels[c.id])).slice(0, 40);
  let read = 0;
  for (const c of fresh) {
    // На первый раз и после долгого перерыва хватает последней сотни: нужна только самая свежая отметка
    const got = await discord(`/channels/${c.id}/messages?limit=100`);
    channels[c.id] = c.last_message_id;
    if (!got) continue;
    read++;
    for (const m of got) if (!m.webhook_id && !m.author?.bot && mine.has(m.author?.id)) last.set(m.author.id, Math.max(last.get(m.author.id) ?? 0, timeOf(m.id)));
  }
  for (const [id, at] of last) rows.push({ src: "discord", id, at: new Date(at).toISOString(), how: "message" });
  for (const id of mine) {
    const v = await discord(`/guilds/${due.guild}/voice-states/${id}`);
    if (v?.channel_id) rows.push({ src: "discord", id, at: new Date().toISOString(), how: "voice" });
  }
  return read;
}

async function fromSteam(due: any, rows: Row[]) {
  const key = Deno.env.get("STEAM_API_KEY")?.trim(), ids: string[] = due.steam;
  if (!key) return;
  for (let i = 0; i < ids.length; i += 100) {
    const res = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${new URLSearchParams({ key, steamids: ids.slice(i, i + 100).join(",") })}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Steam ${res.status}`);
    for (const p of (await res.json())?.response?.players ?? []) {
      if (p.personastate > 0 || p.gameid) rows.push({ src: "steam", id: p.steamid, at: new Date().toISOString(), how: String(p.gameid ?? "") === "252490" ? "rust" : "online" });
      // Steam почти никому это не отдаёт, но если отдал, отметка точная
      else if (p.lastlogoff) rows.push({ src: "steam", id: p.steamid, at: new Date(p.lastlogoff * 1000).toISOString(), how: "online" });
    }
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const { data: ok } = await db.rpc("discord_cron_ok", { token: req.headers.get("x-cron-token") ?? "" });
  if (ok !== true) return reply({ error: "Нет доступа" }, 403);
  const { data: due, error } = await db.rpc("seen_due");
  if (error) return reply({ error: "База не ответила" }, 502);
  const rows: Row[] = [], channels: Record<string, string> = {}, failed: string[] = [];
  let read = 0;
  // В тексте ошибки сети может быть адрес с ключом, поэтому пишем только её вид
  const part = async (name: string, run: () => Promise<unknown>) => { try { await run(); } catch (e) { failed.push(name); console.error(`last-seen ${name} failed`, /^(Discord|Steam) \d+$/.test((e as Error)?.message ?? "") ? (e as Error).message : (e as Error)?.name ?? "unknown"); } };
  await Promise.all([part("discord", async () => { read = await fromDiscord(due, rows, channels); }), part("steam", () => fromSteam(due, rows))]);
  const { error: bad } = await db.rpc("seen_store", { p_rows: rows, p_channels: channels });
  if (bad) return reply({ error: "Не удалось записать" }, 502);
  return reply({ discord: rows.filter((r) => r.src === "discord").length, steam: rows.filter((r) => r.src === "steam").length, read, failed });
});
