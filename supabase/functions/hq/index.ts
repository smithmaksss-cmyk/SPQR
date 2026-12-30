// Штаб: поиск серверов Rust, сведения о сервере и карте, публикация приказа в Discord.
// Серверы ищем в Steam. Каждый сервер Rust сам объявляет файл своей карты, этот ответ показывает lagnetic.net. Картинки: RustMaps и сама игра.
import { createClient } from "npm:@supabase/supabase-js@2";

const RUST = 252490;
const DISCORD = "https://discord.com/api/v10";
const SITE = "https://smithmaksss-cmyk.github.io/SPQR/";
const ADMINISTRATOR = 1n << 3n, VIEW = 1n << 10n, SEND = 1n << 11n, EMBED = 1n << 14n, MENTION = 1n << 17n;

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
async function sql(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code ?? "error"}`);
  return data;
}
class Say extends Error {}

// Одни и те же сведения не спрашиваем на каждого зрителя
const memory = new Map<string, { at: number; value: Promise<any> }>();
function remember<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = load();
  memory.set(key, { at: Date.now(), value });
  value.catch(() => memory.delete(key));
  if (memory.size > 200) for (const [k, v] of memory) if (Date.now() - v.at > 900_000) memory.delete(k);
  return value;
}

/* ---------- Серверы ---------- */
async function steamList(filter: string, limit: number): Promise<any[]> {
  const key = Deno.env.get("STEAM_API_KEY")?.trim();
  if (!key) throw new Say("Ключ Steam не настроен");
  let r: any;
  try {
    const res = await fetch(`https://api.steampowered.com/IGameServersService/GetServerList/v1/?key=${key}&limit=${limit}&filter=${encodeURIComponent(`\\appid\\${RUST}${filter}`)}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error();
    r = await res.json();
  } catch {
    // В тексте сетевой ошибки может быть адрес с ключом
    throw new Say("Steam сейчас не отвечает, попробуй ещё раз");
  }
  return r?.response?.servers ?? [];
}
// Rust прячет подробности в метках: очередь, размер команды, время последнего вайпа
function shape(s: any) {
  const tags = String(s.gametype ?? "").split(","), num = (re: RegExp) => { const t = tags.map((x) => x.match(re)).find(Boolean); return t ? Number(t[1]) : null; };
  const born = num(/^born(\d{9,11})$/), team = num(/^ts(\d{1,3})$/);
  return {
    name: String(s.name ?? "").trim().slice(0, 160), addr: `${String(s.addr).split(":")[0]}:${s.gameport}`,
    players: s.players ?? 0, max: s.max_players ?? 0, queue: num(/^qp(\d{1,5})$/) ?? 0, team: team || null, wiped: born ? new Date(born * 1000).toISOString() : null,
  };
}
async function search(q: string) {
  const where = q.match(/^(?:client\.)?(?:connect\s+)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/i);
  if (where) return (await steamList(`\\gameaddr\\${where[1]}`, 50)).map(shape).filter((s) => !where[2] || s.addr.endsWith(`:${where[2]}`));
  const words = q.replace(/[\\*]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.join("").length < 2) return [];
  const list = await remember(`q${words.join(" ").toLowerCase()}`, 60_000, () => steamList(`\\name_match\\*${words.join("*")}*`, 200));
  return list.map(shape).filter((s) => s.max > 0).sort((a, b) => b.players - a.players).slice(0, 40);
}
async function live(addr: string) {
  const [ip] = addr.split(":");
  return (await remember(`a${ip}`, 60_000, () => steamList(`\\gameaddr\\${ip}`, 50))).map(shape).find((s) => s.addr === addr) ?? null;
}
/* ---------- Карта ---------- */
const mapId = (t: string) => t.match(/^(?:https?:\/\/)?(?:www\.)?rustmaps\.com\/map\/([0-9a-f]{32}|\d{4}_\d{1,10})(?:[/?#].*)?$/i)?.[1]?.toLowerCase() ?? null;
// Картинка с подписанными монументами
async function signed(base: string): Promise<string | null> {
  const h = await fetch(`${base}map_icons.png`, { method: "HEAD", signal: AbortSignal.timeout(6_000) }).catch(() => null);
  return h?.ok && Number(h.headers.get("content-length") ?? 0) < 9_000_000 ? `${base}map_icons.png` : null;
}
// Ссылка, которую человек вставил сам: один раз смотрим, что по ней
const card = (id: string) => remember(`m${id}`, 900_000, async () => {
  const url = `https://rustmaps.com/map/${id}`;
  let res: Response;
  try { res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { Accept: "text/html" } }); } catch { throw new Say("RustMaps сейчас не отвечает"); }
  if (res.status === 404) throw new Say("Такой карты на RustMaps нет");
  if (!res.ok) throw new Say("RustMaps не отдал карту. Ссылку можно оставить без картинки");
  const page = (await res.text()).slice(0, 60_000);
  const meta = (name: string) => page.match(new RegExp(`<meta property="${name}" content="([^"]*)"`))?.[1] ?? "";
  const t = meta("og:title").match(/Size (\d{4}) \| Seed (\d{1,10})/);
  const base = meta("og:image").match(/^https:\/\/content\.rustmaps\.com\/maps\/\d{1,6}\/[0-9a-f]{32}\//)?.[0];
  const image: string | null = base ? await signed(base) ?? meta("og:image") : null;
  return { url, image, size: t ? Number(t[1]) : null, seed: t ? Number(t[2]) : null };
});

const page = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; SPQR clan site)" } });
  if (!res.ok) throw new Error(`page ${res.status}`);
  return (await res.text()).replaceAll("\\", "");
};
// world: файл карты для монументов. sharp: крупная картинка, которую Rust рисует сам, без значков и с полосой океана по краям
type Card = { url: string | null; image: string | null; size: number | null; seed: number | null; sharp?: string | null; world?: string | null };
// Карта, которая стоит на сервере на самом деле. born: чей это вайп, чтобы не показать прошлую карту
const real = (addr: string) => remember(`w${addr}`, 240_000, async (): Promise<{ map: Card; born: number } | null> => {
  const t = await page(`https://lagnetic.net/en/rust/servers/addr/${addr}`), rule = (k: string) => t.match(new RegExp(`"${k}":"([^"]*)"`))?.[1] ?? "";
  const born = Number(t.match(/"last_wipe":(\d{9,11})/)?.[1] ?? 0), level = rule("level_url"), size = Number(rule("world.size")) || null;
  const id = level.match(/^https:\/\/maps\.rustmaps\.com\/\d{1,6}\/([0-9a-f]{32})\//)?.[1];
  const image = rule("map_image_url").match(/^https:\/\/files\.facepunch\.com\/rust\/map-images\/[0-9a-f]{64}\/[\w.-]{1,250}\.(?:jpg|png)$/)?.[0] ?? null;
  // Seed верен, только когда карту создал сам сервер. У готового файла карты там случайное число
  const made = !level || /^https:\/\/files\.facepunch\.com\/rust\/maps\/[0-9a-f]{64}\/proceduralmap\./.test(level);
  const world = /^https:\/\/([a-z0-9-]{1,60}\.){1,4}[a-z]{2,20}\/[\w.\/%-]+\.map$/.test(level) ? level : null, more = { size, sharp: image, world };
  // Страницы RustMaps сами не открываем: хватает ссылки и адреса картинки из имени файла
  if (id) { const pic = level.match(/^https:\/\/maps\.rustmaps\.com\/(\d{1,6})\//)![1]; return { map: { url: `https://rustmaps.com/map/${id}`, image: await signed(`https://content.rustmaps.com/maps/${pic}/${id}/`) ?? image, seed: null, ...more }, born }; }
  const seed = made && /^\d{4}$/.test(String(size)) && /^\d{1,10}$/.test(rule("world.seed")) ? Number(rule("world.seed")) : null;
  if (seed !== null) return { map: { url: `https://rustmaps.com/map/${size}_${seed}`, image, seed, ...more }, born };
  return image ? { map: { url: null, image, seed: null, ...more }, born } : null;
});
// Rustoria выбирает карту следующего вайпа голосованием, поэтому её видно заранее
const vote = (name: string) => remember(`v${name}`, 240_000, async () => {
  const id = [...(await page("https://rustoria.co/servers")).matchAll(/"id":"([a-z0-9_]{1,60})","ip":"[^"]*","port":\d+,"status":\w+,"name":"([^"]*)"/g)].find((m) => m[2] === name)?.[1];
  if (!id) return null;
  const url = `https://rustoria.co/maps/${id}`, t = await page(url), at = t.indexOf('"votingOpen":');
  if (at < 0) return null;
  const part = t.slice(at), date = (k: string) => part.match(new RegExp(`"${k}":"(\\d{4}-[0-9T:.-]+Z)"`))?.[1] ?? null;
  const maps = [...part.matchAll(/"rustMapsUrl":"https:\/\/rustmaps\.com\/map\/([0-9a-f]{32})","rustMapsLevelUrl":"(https:\/\/maps\.rustmaps\.com\/(\d{1,6})\/[0-9a-f]{32}\/[\w.-]+\.map)?[^"]*","votes":(\d+)/g)]
    .map((m) => ({ id: m[1], world: m[2] ?? null, ver: m[3], size: Number(m[2]?.match(/_(\d{4})_/)?.[1]) || null, votes: Number(m[4]) })).sort((a, b) => b.votes - a.votes);
  return { url, open: part.startsWith('"votingOpen":true'), starts: date("starts"), ends: date("ends"), maps };
});
async function look(addr: string) {
  const [server, now] = await Promise.all([live(addr).catch(() => null), real(addr).catch(() => null)]);
  const wiped = server?.wiped ? Date.parse(server.wiped) : 0;
  const map = now && (!wiped || Math.abs(wiped / 1000 - now.born) < 3600) ? now.map : null;
  let next: Record<string, unknown> | null = null;
  const v = server && wiped && server.name.startsWith("Rustoria.co - ") ? await vote(server.name).catch(() => null) : null;
  if (v) {
    // Итог, подведённый до последнего вайпа, это уже нынешняя карта
    const top = v.maps[0]?.votes && (v.open || Date.parse(v.ends ?? "") > wiped) ? v.maps[0] : null;
    const shown = top ? { url: `https://rustmaps.com/map/${top.id}`, image: top.ver ? await signed(`https://content.rustmaps.com/maps/${top.ver}/${top.id}/`) : null, size: top.size, seed: null, world: top.world } : null;
    if (shown || (!v.open && Date.parse(v.starts ?? "") > Date.now())) next = { url: v.url, open: v.open, starts: v.starts, ends: v.ends, map: shown, votes: top?.votes ?? 0, total: v.maps.reduce((a, m) => a + m.votes, 0) };
  }
  return { server, map, next };
}

/* ---------- Discord ---------- */
const token = () => Deno.env.get("DISCORD_BOT_TOKEN")?.trim() ?? "";
async function discord(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(DISCORD + path, {
        method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000),
        headers: { Authorization: `Bot ${token()}`, "User-Agent": `DiscordBot (${SITE}, 1.0)`, ...(body ? { "Content-Type": "application/json" } : {}) },
      });
    } catch { throw new Say("Discord не отвечает"); }
    const wait = Number(res.headers.get("retry-after") ?? 1);
    if (res.status === 429 && attempt < 2 && wait <= 10) { await new Promise((r) => setTimeout(r, wait * 1000 + 100)); continue; }
    return { status: res.status, data: await res.json().catch(() => null) };
  }
}
// Что бот может в канале Штаба: писать, прикладывать карту, тегать роли
async function rights(place: any) {
  if (!token() || !place?.channel || !place?.guild) return { send: false, embed: false, ping: false };
  return await remember(`r${place.channel}`, 60_000, async () => {
    const [guild, channel, app] = await Promise.all([discord("GET", `/guilds/${place.guild}`), discord("GET", `/channels/${place.channel}`), discord("GET", "/users/@me")]);
    const me = await discord("GET", `/guilds/${place.guild}/members/${app.data?.id}`);
    if (channel.status !== 200 || guild.status !== 200 || me.status !== 200) return { send: false, embed: false, ping: false };
    const mine = new Set<string>([place.guild, ...me.data.roles]), roles = guild.data.roles as any[], over = (channel.data.permission_overwrites ?? []) as any[];
    let p = roles.filter((r) => mine.has(r.id)).reduce((a, r) => a | BigInt(r.permissions), 0n);
    if (p & ADMINISTRATOR) return { send: true, embed: true, ping: true };
    const apply = (list: any[]) => { let deny = 0n, allow = 0n; for (const o of list) { deny |= BigInt(o.deny); allow |= BigInt(o.allow); } p = (p & ~deny) | allow; };
    apply(over.filter((o) => o.id === place.guild));
    apply(over.filter((o) => o.type === 0 && o.id !== place.guild && mine.has(o.id)));
    apply(over.filter((o) => o.type === 1 && o.id === app.data.id));
    const can = (x: bigint) => (p & x) === x;
    return { send: can(VIEW | SEND), embed: can(EMBED), ping: can(MENTION) || (place.ping ?? []).every((id: string) => roles.find((r) => r.id === id)?.mentionable) };
  });
}
const plain = (t: string) => t.replace(/[`|]/g, "ʼ");
function letter(o: any, ping: string[], embed: boolean) {
  const tags = ping.map((id) => `<@&${id}>`).join(" "), quiet = { parse: [] as string[] };
  if (o.closed_at) {
    const text = `Приказ снят: ${o.server_name}`;
    return { content: embed ? "" : text, embeds: embed ? [{ title: text.slice(0, 250), description: o.goal ? `Цель была: ${o.goal}` : undefined, color: 0x6b7384 }] : [], allowed_mentions: quiet };
  }
  const at = o.starts_at ? Math.floor(Date.parse(o.starts_at) / 1000) : 0;
  const fields = [
    { name: "Сервер", value: `${o.server_name}${o.server_addr ? `\n\`client.connect ${o.server_addr}\`` : ""}` },
    at && { name: "Начинаем", value: `<t:${at}:F>, <t:${at}:R>` },
    o.goal && { name: "Цель на вайп", value: o.goal },
    // Пароль открывается по клику, поэтому не попадёт на стрим или скриншот
    o.pass_discord && o.passes.length && { name: "Пароли", value: o.passes.map((x: any) => `${x.name ? `${plain(x.name)}: ` : ""}||\`${plain(x.code)}\`||`).join("\n") },
    o.map && { name: "Карта", value: `${[[o.map.size && `Размер ${o.map.size}`, o.map.seed != null && `seed ${o.map.seed}`].filter(Boolean).join(", "), o.map.url].filter(Boolean).join("\n") || "На картинке"}` },
  ].filter(Boolean) as { name: string; value: string }[];
  const mentions = { parse: [] as string[], roles: ping };
  if (embed) {
    return { content: tags, allowed_mentions: mentions, embeds: [{ title: "Приказ на вайп", description: o.body || undefined, color: 0xf0b63c, fields, image: o.map?.image ? { url: o.map.image } : undefined, footer: { text: `Подписал ${o.by_name}` } }] };
  }
  const text = [`${tags}\n**Приказ на вайп**`, ...fields.map((f) => `**${f.name}**\n${f.value}`), o.body].filter(Boolean).join("\n\n");
  return { content: text.slice(0, 1990), embeds: [], allowed_mentions: mentions };
}
const WHY: Record<number, string> = { 401: "Discord не принял ключ бота", 403: "Боту нельзя писать в канал Штаба. Дай ему там права «Просматривать канал», «Отправлять сообщения» и «Встраивать ссылки»", 404: "Канал Штаба в Discord не найден" };

// fresh: этот приказ разрешили отправить новым сообщением. Остальные только правим
async function post(fresh: string | null) {
  const place = await sql("hq_place");
  let error: string | null = null;
  for (let round = 0; round < 3; round++) {
    const list: any[] = await sql("orders_take", { p_new: fresh });
    if (!list.length) break;
    const may = await rights(place).catch(() => ({ send: true, embed: true, ping: true }));
    for (const o of list) {
      const at = new Date().toISOString();
      let channel = o.channel_id, message = o.message_id, bad: string | null = null;
      try {
        if (message) {
          const r = await discord("PATCH", `/channels/${channel}/messages/${message}`, letter(o, place.ping ?? [], may.embed));
          // Сообщение удалили в Discord: само оно заново не появится
          if (r.status === 404) { message = null; if (!o.closed_at) bad = "Сообщение с приказом удалили в Discord"; } else if (r.status !== 200) bad = WHY[r.status] ?? `Discord ответил ошибкой ${r.status}`;
        } else if (!place.channel) bad = "Канал для приказов не выбран";
        else {
          channel = place.channel;
          // По этой метке Discord не примет то же сообщение дважды
          const r = await discord("POST", `/channels/${channel}/messages`, { ...letter(o, place.ping ?? [], may.embed), nonce: o.id.replace(/-/g, "").slice(0, 24), enforce_nonce: true });
          if (r.status === 200) message = r.data.id; else bad = WHY[r.status] ?? `Discord ответил ошибкой ${r.status}`;
        }
      } catch (e) { bad = e instanceof Say ? e.message : "Не получилось отправить"; }
      await sql("order_posted", { p_id: o.id, p_at: at, p_channel: channel, p_message: message, p_error: bad });
      if (bad) { console.error("order failed", bad); if (!o.closed_at) error = bad; }
    }
    if (error) break;
  }
  return error ? reply({ error }, 502) : reply({ ok: true });
}

// Сервер вайпнулся: ставим его карту в приказ и правим уже отправленное сообщение. Новых сообщений и тегов отсюда не бывает
async function tick() {
  const due = await sql("order_map_due");
  if (!due) return reply({ ok: true });
  const { server, map } = await look(due.addr);
  if (!map || !server?.wiped || Date.parse(server.wiped) < Date.parse(due.after)) return reply({ wait: true });
  await sql("order_map_set", { p_id: due.id, p_map: map });
  return await post(null);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const body: any = await req.json().catch(() => null);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  // Служебная проверка источников: ключ знает только база, публиковать приказ с ним нельзя
  const probe = !!req.headers.get("x-cron-token") && await sql("discord_cron_ok", { token: req.headers.get("x-cron-token") }).catch(() => false) === true;
  const { data: auth } = probe ? { data: null as any } : await db.auth.getUser(jwt).catch(() => ({ data: null as any }));
  if (!probe && !auth?.user) return reply({ error: "Нужно войти" }, 401);
  try {
    const addr = /^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(String(body?.addr)) ? String(body.addr) : null;
    if (body?.action === "look" && addr) {
      if (!probe && await sql("hq_member", { p_user: auth.user.id }) !== true) return reply({ error: "Нет доступа" }, 403);
      return reply(await look(addr));
    }
    if (body?.action === "tick" && probe) return await tick();
    if (!probe && await sql("hq_can", { p_user: auth.user.id }) !== true) return reply({ error: "Нет доступа" }, 403);
    if (body?.action === "search") return reply({ list: await search(String(body.q ?? "").slice(0, 80)) });
    if (body?.action === "map") {
      const id = mapId(String(body.url ?? "").trim());
      if (!id) return reply({ error: "Нужна ссылка вида rustmaps.com/map/…" }, 400);
      return reply({ map: await card(id) });
    }
    if (body?.action === "rights") return reply(await rights(await sql("hq_place")));
    if (body?.action === "post" && !probe) return await post(/^[0-9a-f-]{36}$/.test(String(body.id)) ? body.id : null);
    return reply({ error: "Неизвестное действие" }, 400);
  } catch (e) {
    if (e instanceof Say) return reply({ error: e.message }, 502);
    console.error("hq failed", body?.action, (e as Error)?.message ?? "unknown");
    return reply({ error: "Не получилось. Попробуй ещё раз" }, 500);
  }
});
