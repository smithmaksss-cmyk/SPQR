import { createClient } from "npm:@supabase/supabase-js@2";

// Монументы для карты плана. Берём их из файла карты, который сервер сам раздаёт игрокам.
// Файл карты Rust: заголовок, дальше независимые блоки LZ4, внутри protobuf. Рельеф занимает почти всё место,
// он нам не нужен, поэтому такие блоки пропускаем не распаковывая
function unlz4(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let i = 0, o = 0;
  while (i < src.length) {
    const t = src[i++];
    let n = t >> 4;
    if (n === 15) { let b; do { b = src[i++]; n += b; } while (b === 255); }
    out.set(src.subarray(i, i + n), o); i += n; o += n;
    if (i >= src.length) break;
    const back = src[i] | (src[i + 1] << 8); i += 2;
    let m = (t & 15) + 4;
    if (m === 19) { let b; do { b = src[i++]; m += b; } while (b === 255); }
    let from = o - back;
    if (!back || from < 0 || o + m > size) throw new Error("lz4");
    while (m--) out[o++] = out[from++];
  }
  if (o !== size) throw new Error("lz4 size");
  return out;
}
// Больше этого файл карты не бывает: чужой сервер мог бы подсунуть бесконечный
const MAX_FILE = 300e6;
class Raw {
  buf = new Uint8Array(0); at = 0; got = 0;
  constructor(private src: ReadableStreamDefaultReader<Uint8Array>) {}
  async need(n: number) {
    if (this.buf.length - this.at >= n) return true;
    const parts = [this.buf.subarray(this.at)]; let have = parts[0].length;
    while (have < n) { const { done, value } = await this.src.read(); if (done) break; parts.push(value); have += value.length; this.got += value.length; if (this.got > MAX_FILE) { await this.src.cancel().catch(() => {}); throw new Error("file too big"); } }
    const b = new Uint8Array(have); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; }
    this.buf = b; this.at = 0;
    return have >= n;
  }
  async take(n: number) { if (!await this.need(n)) throw new Error("short file"); const r = this.buf.subarray(this.at, this.at + n); this.at += n; return r; }
  async varint() { let v = 0, m = 1; for (;;) { const b = (await this.take(1))[0]; v += (b & 127) * m; if (b < 128) return v; m *= 128; } }
}
class World {
  cur = new Uint8Array(0); at = 0; pend: { data: Uint8Array; size: number; packed: boolean } | null = null;
  constructor(private raw: Raw) {}
  private async block() {
    if (!await this.raw.need(1)) return false;
    const flags = await this.raw.varint(), size = await this.raw.varint(), packed = (flags & 1) > 0, len = packed ? await this.raw.varint() : size;
    if (size > 64e6 || len > 64e6) throw new Error(`block ${flags} ${size} ${len}`);
    this.pend = { data: await this.raw.take(len), size, packed };
    return true;
  }
  private async open() { if (!this.pend && !await this.block()) return false; const p = this.pend!; this.cur = p.packed ? unlz4(p.data, p.size) : p.data.slice(); this.at = 0; this.pend = null; return true; }
  async byte(): Promise<number> { while (this.at >= this.cur.length) if (!await this.open()) return -1; return this.cur[this.at++]; }
  async varint() { let v = 0, m = 1; for (;;) { const b = await this.byte(); if (b < 0) return m === 1 ? -1 : Promise.reject(new Error("eof")); v += (b & 127) * m; if (b < 128) return v; m *= 128; } }
  async bytes(n: number) { if (this.cur.length - this.at >= n) { const r = this.cur.subarray(this.at, this.at + n); this.at += n; return r; } const r = new Uint8Array(n); for (let i = 0; i < n; i++) r[i] = await this.byte(); return r; }
  async skip(n: number) {
    const k = Math.min(n, this.cur.length - this.at); this.at += k; n -= k;
    while (n > 0) { if (!this.pend && !await this.block()) throw new Error("eof"); if (this.pend!.size <= n) { n -= this.pend!.size; this.pend = null; } else { await this.open(); this.at = n; n = 0; } }
  }
}
type Prefab = { cat: string; id: number; x: number; z: number };
function prefab(b: Uint8Array): Prefab {
  const v = new DataView(b.buffer, b.byteOffset, b.length), r: Prefab = { cat: "", id: 0, x: 0, z: 0 };
  let i = 0;
  const num = () => { let x = 0, m = 1; for (;;) { const c = b[i++]; x += (c & 127) * m; if (c < 128) return x; m *= 128; } };
  while (i < b.length) {
    const tag = num(), f = tag >> 3, w = tag & 7;
    if (w === 0) { const x = num(); if (f === 2) r.id = x; }
    else if (w === 5) { if (f === 2) r.id = v.getUint32(i, true); i += 4; }
    else if (w === 2) {
      const n = num(), end = i + n;
      if (f === 1) r.cat = new TextDecoder().decode(b.subarray(i, end));
      if (f === 3) while (i < end) { const t = num(); if ((t & 7) !== 5) break; const x = v.getFloat32(i, true); i += 4; if (t >> 3 === 1) r.x = x; if (t >> 3 === 3) r.z = x; }
      i = end;
    } else if (w === 1) i += 8; else throw new Error("wire");
  }
  return r;
}
async function readMap(res: Response) {
  const raw = new Raw(res.body!.getReader()), h = await raw.take(4), version = h[0] | (h[1] << 8) | (h[2] << 16) | (h[3] << 24);
  if (version >= 10) await raw.take(8);
  const w = new World(raw), list: Prefab[] = [];
  let size = 0;
  for (;;) {
    const tag = await w.varint();
    if (tag < 0) break;
    const f = tag >> 3, t = tag & 7;
    if (t === 0) { const v = await w.varint(); if (f === 1) size = v; continue; }
    if (t !== 2) throw new Error(`tag ${tag}`);
    const n = await w.varint();
    if (f === 3) list.push(prefab(await w.bytes(n))); else await w.skip(n);
  }
  return { size, list };
}

// Номер объекта в Rust: хеш его пути в файлах игры, от карты к карте он не меняется
const KINDS: Record<string, number[]> = {
  airfield: [2720666271],
  launch: [1073114437],
  power: [158704173],
  train: [4273840478],
  water: [3422899798],
  outpost: [1879405026],
  bandit: [2074025910],
  silo: [454470717],
  excavator: [1309495556],
  junkyard: [2200048243],
  dome: [3903103539],
  dish: [182769745],
  sewer: [3257319375],
  harbor_big: [2958463062],
  harbor: [3348191966],
  ferry: [779654519],
  oil_big: [2839094107],
  oil: [2038914978],
  arctic: [3968358155],
  base: [3965959566, 2778438472, 2940558852, 63296637],
  tunnels: [72186600],
  radtown: [400079324],
  ziggurat: [3810520938],
  flats: [2486362524],
  gas: [973576591],
  market: [4255620866],
  warehouse: [891304283],
  lighthouse: [610633799],
  fishing: [1873767918, 3605784707, 179019713],
  ranch: [2250041975],
  barn: [2973946649],
  q_sulfur: [2148214341],
  q_stone: [2046822015],
  q_hqm: [3899974108],
  cabins: [2563750503],
  well: [3653679896, 833926741, 1213154741, 976058547, 2765648982],
  metro: [1413930663],
  lab: [2859012016, 693730846, 1462376378, 2357885450],
  ruin: [2495573051, 3485432612, 990927492, 2063757536, 526021709],
  iceberg: [1507700658, 3185742535, 84019840],
  ice_lake: [2739477726, 2844422939, 944262640, 3242506542],
  swamp: [873508118, 3530204693],
  cave: [654103635, 2624480487, 1556711445, 1547444377, 3870020960, 2203204346, 198044338, 2838540317, 1017425168],
  lake: [675967600, 3563180799],
  canyon: [1272520358],
  oasis: [1241151746, 1464688103],
  sub_big: [4254972482, 2915130455],
  sub: [4110266940, 1816998299],
  pylon: [3101594928, 4033141811, 3572220154, 162783028],
  rock: [2515908409, 2713318896, 3297956486],
  rock_small: [3806991594, 291142845],
};
const KIND = new Map(Object.entries(KINDS).flatMap(([k, l]) => l.map((id) => [id, k] as const)));

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const body: any = await req.json().catch(() => null), cron = req.headers.get("x-cron-token");
  const service = !!cron && (await db.rpc("discord_cron_ok", { token: cron })).data === true;
  if (!service) {
    const { data: auth } = await db.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "")).catch(() => ({ data: null as any }));
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    if ((await db.rpc("hq_member", { p_user: auth.user.id })).data !== true) return reply({ error: "Нет доступа" }, 403);
  }
  if (!/^[0-9a-f-]{36}$/.test(String(body?.plan))) return reply({ error: "Неизвестная карта" }, 400);
  // Адрес файла берём только из сохранённой карты, а не из запроса
  const { data: world } = await db.rpc("plan_world", { p_plan: body.plan });
  if (!world) return reply({ points: null });
  // Файл весит десятки мегабайт: одну карту разом читает только один запуск, остальные ждут готовое
  const { data: free, error: noSlot } = await db.rpc("slot_take", { p_key: `map:${body.plan}`, p_seconds: 60 });
  if (!noSlot && free === false) return reply({ wait: true });
  try {
    const res = await fetch(world, { signal: AbortSignal.timeout(90_000), headers: { Accept: "application/octet-stream" } });
    if (!res.ok || !res.body) throw new Error(`file ${res.status}`);
    if (Number(res.headers.get("content-length") ?? 0) > 250e6) throw new Error("file too big");
    const { size, list } = await readMap(res);
    if (size < 1000 || size > 8000) throw new Error("size");
    const part = (v: number) => Math.round((v / size + 0.5) * 1e4) / 1e4, points: [string, number, number][] = [];
    for (const p of list) {
      const k = KIND.get(p.id), x = part(p.x), y = part(-p.z);
      if (k && x >= 0 && x <= 1 && y >= 0 && y <= 1) points.push([k, x, y]);
    }
    if (!points.length) throw new Error("no points");
    await db.rpc("points_save", { p_world: world, p_size: size, p_points: points.slice(0, 1500) });
    return reply({ points: points.slice(0, 1500) });
  } catch (e) {
    console.error("monuments failed", (e as Error)?.message ?? "unknown");
    return reply({ error: "Монументы прочитать не вышло" }, 502);
  }
});
