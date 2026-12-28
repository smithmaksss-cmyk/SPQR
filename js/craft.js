/* Что выгоднее скрафтить из того, что лежит на складе. Без картинок и страниц, только счёт.
   Рецепты: порох 20 серы и 30 угля на 10 штук; взрывчатое вещество 50 пороха, 10 серы, 10 металла, 3 топлива;
   C4 20 веществ, 5 ткани, 2 микросхемы; ракета 10 веществ, 150 пороха, 2 трубы; сатчель 4 бобовки, 10 ткани, верёвка;
   2 разрывных патрона 20 пороха, 10 серы, 10 металла; бобовка 60 пороха, 20 металла */
import { targetOf, BOOMS, boomOf, boomDamage, boomCount } from './raid-data.js';

export const KINDS = ['c4', 'rocket', 'satchel', 'ammo', 'beancan'];
const RAW = ['sulfur', 'coal', 'metal', 'fuel', 'pipe', 'tech', 'cloth', 'rope'];
const VALUE = [2200, 1400, 0, 25, 120]; // серы на штуку. Сатчель считаем через его бобовки
const BIG = 1e15;

const fill = (stock) => Object.fromEntries([...KINDS, ...RAW, 'powder', 'expl'].map((k) => [k, Math.max(0, Math.floor(stock?.[k] || 0))]));

/* Расход на крафт. Бобовки на сатчели сначала берём готовые: spare, сколько их не занято */
const raw = new Array(8);
let explMade = 0, powderMade = 0, beansMade = 0;
function price(S, c4, rocket, satchel, ammo, bean, spare) {
  const pair = Math.ceil(ammo / 2) * 2;
  beansMade = bean + Math.max(0, 4 * satchel - spare);
  explMade = Math.max(0, 20 * c4 + 10 * rocket - S.expl);
  powderMade = Math.ceil(Math.max(0, 50 * explMade + 150 * rocket + 10 * pair + 60 * beansMade - S.powder) / 10) * 10;
  raw[0] = 10 * explMade + 5 * pair + 2 * powderMade;
  raw[1] = 3 * powderMade;
  raw[2] = 10 * explMade + 5 * pair + 20 * beansMade;
  raw[3] = 3 * explMade;
  raw[4] = 2 * rocket;
  raw[5] = 2 * c4;
  raw[6] = 5 * c4 + 10 * satchel;
  raw[7] = satchel;
  return VALUE[0] * c4 + VALUE[1] * rocket + VALUE[3] * pair + VALUE[4] * beansMade;
}
const fits = (have) => { for (let i = 0; i < 8; i += 1) if (raw[i] > have[i]) return false; return true; };
const haveOf = (S) => RAW.map((k) => S[k]);

// Полный отчёт о крафте для страницы
function report(S, craft) {
  const spare = craft.spare ?? S.beancan;
  price(S, craft.c4, craft.rocket, craft.satchel, craft.ammo, craft.beancan, spare);
  const pair = Math.ceil(craft.ammo / 2) * 2, powder = 50 * explMade + 150 * craft.rocket + 10 * pair + 60 * beansMade, expl = 20 * craft.c4 + 10 * craft.rocket;
  const bill = [['powder', Math.min(powder, S.powder)], ['expl', Math.min(expl, S.expl)], ['beancan', Math.min(4 * craft.satchel, spare)], ...RAW.map((k, i) => [k, raw[i]])]
    .filter(([, n]) => n > 0).map(([id, need]) => ({ id, need, have: S[id], left: Math.max(0, S[id] - need), lack: Math.max(0, need - S[id]) }));
  // Полуфабрикаты в том порядке, в каком их крафтят
  const steps = [['powder', powderMade], ['expl', explMade], ['beancan', beansMade - craft.beancan]].filter(([, n]) => n > 0).map(([id, n]) => ({ id, n }));
  return { craft: { c4: craft.c4, rocket: craft.rocket, satchel: craft.satchel, ammo: pair, beancan: craft.beancan }, bill, steps };
}

/* ---------- План рейда ---------- */
// Разумные наборы на одну цель: одним видом и смеси, которые не сильно дороже лучшей
function kits(t, S, can, full) {
  const dmg = BOOMS.map((b) => boomDamage(t, b)), list = [], seen = new Set(), use = KINDS.map((k) => can.has(k) || S[k] > 0);
  const top = BOOMS.map((b) => boomCount(t, b)), left = (hp, i) => Math.max(0, Math.ceil(hp / dmg[i] - 1e-6));
  const worth = (k) => 2200 * k[0] + 1400 * k[1] + 480 * k[2] + 25 * k[3] + 120 * k[4];
  const add = (k, one) => { if (k.some((n, i) => n > 0 && (!use[i] || (!can.has(KINDS[i]) && n > S[KINDS[i]])))) return; const key = k.join(); if (!seen.has(key)) { seen.add(key); list.push({ k, w: worth(k), one }); } };
  top.forEach((n, i) => { const k = [0, 0, 0, 0, 0]; k[i] = n; add(k, true); });
  const sat = [...new Set([...Array(Math.min(top[2], full ? 60 : 12) + 1).keys(), Math.min(top[2], S.satchel)])], spare = full ? [...Array(Math.min(S.beancan, 40)).keys()].map((x) => x + 1) : S.beancan ? [S.beancan] : [];
  for (let c = 0; c <= (use[0] ? top[0] : 0); c += 1) for (let r = 0; r <= (use[1] ? top[1] : 0); r += 1) {
    const hp = t.hp - c * dmg[0] - r * dmg[1];
    if (hp <= 1e-6) { add([c, r, 0, 0, 0]); break; }
    for (const s of use[2] ? sat : [0]) {
      const h = hp - s * dmg[2];
      if (h <= 1e-6) { add([c, r, left(hp, 2), 0, 0]); break; }
      add([c, r, s, left(h, 3), 0]); add([c, r, s, 0, left(h, 4)]);
      for (const b of spare) if (h - b * dmg[4] > 0) add([c, r, s, left(h - b * dmg[4], 3), b]);
      if (S.ammo && h - S.ammo * dmg[3] > 0) add([c, r, s, S.ammo, left(h - S.ammo * dmg[3], 4)]);
    }
  }
  if (full) return list.sort((a, b) => a.w - b.w).slice(0, 4000).map((x) => x.k);
  const best = Math.min(...list.map((x) => x.w));
  // Отдельно берём наборы, дешёвые за счёт готового со склада
  const near = list.filter((x) => x.one || x.w <= best * 1.7).sort((a, b) => a.w - b.w).slice(0, 400);
  const make = (k) => worth(k.map((n, i) => Math.max(0, n - S[KINDS[i]])));
  const own = KINDS.some((k) => S[k]) ? [...list].map((x) => ({ x, m: make(x.k) })).sort((a, b) => a.m - b.m).slice(0, 200).map(({ x }) => x) : [];
  return [...new Set([...near, ...own])].map((x) => x.k);
}
// Много одинаковых целей делим на пачки: сначала крупные, под конец по одной
function packs(n) { const out = []; let k = n; while (k > 0) { const x = k > 8 ? Math.ceil(k / 4) : 1; out.push(x); k -= x; } return out; }

/* Идём по целям и держим лучшие варианты. pull: насколько бережём то, чего мало. loose: сырья не хватает, ищем, чего добыть меньше всего */
const WEIGHT = [1, 0.05, 0.05, 0.5, 40, 60, 1, 10];
function walk(S, can, jobs, { pull, loose, width }) {
  const have = haveOf(S), bans = KINDS.map((k) => !can.has(k));
  let states = [{ u: [0, 0, 0, 0, 0], s: 0 }];
  for (const [list, times] of jobs) {
    let next = [], bar = BIG;
    const trim = () => {
      next.sort((a, b) => a.s - b.s);
      const keep = []; const keys = new Set();
      for (const x of next) { const key = x.u.join(); if (!keys.has(key)) { keys.add(key); keep.push(x); if (keep.length >= width) break; } }
      next = keep; if (keep.length >= width) bar = keep[keep.length - 1].s;
    };
    for (const { u } of states) for (const k of list) {
      const a = u[0] + k[0] * times, b = u[1] + k[1] * times, c = u[2] + k[2] * times, d = u[3] + k[3] * times, e = u[4] + k[4] * times;
      const m0 = Math.max(0, a - S.c4), m1 = Math.max(0, b - S.rocket), m2 = Math.max(0, c - S.satchel), m3 = Math.max(0, d - S.ammo), m4 = Math.max(0, e - S.beancan);
      if ((bans[0] && m0) || (bans[1] && m1) || (bans[2] && m2) || (bans[3] && m3) || (bans[4] && m4)) continue;
      let s = price(S, m0, m1, m2, m3, m4, Math.max(0, S.beancan - e));
      if (loose) { for (let i = 0; i < 8; i += 1) if (raw[i] > have[i]) s += (raw[i] - have[i]) * WEIGHT[i]; }
      else {
        if (!fits(have)) continue;
        if (pull) { let top = 0; for (let i = 0; i < 8; i += 1) if (raw[i]) top = Math.max(top, raw[i] / have[i]); s += pull * top; }
      }
      s += (a + b + c + d * 0.02 + e) * 0.01;
      if (s >= bar) continue;
      next.push({ u: [a, b, c, d, e], s });
      if (next.length >= width * 6) trim();
    }
    if (!next.length) return null;
    trim();
    states = next;
  }
  return states[0].u;
}
const jobsOf = (plan, S, can, full) => plan.flatMap(([id, n]) => { const list = kits(targetOf(id), S, can, full); return packs(n).map((x) => [list, x]); }).sort((a, b) => b[1] - a[1]);

function best(plan, S, can, width, full) {
  const jobs = jobsOf(plan, S, can, full);
  if (jobs.some(([l]) => !l.length)) return null;
  let win = null;
  for (const pull of [0, 3000, 30000, 1e6]) {
    const u = walk(S, can, jobs, { pull, width });
    if (!u) continue;
    const s = price(S, ...KINDS.map((k, i) => Math.max(0, u[i] - S[k])), Math.max(0, S.beancan - u[4]));
    if (!win || s < win.s) win = { u, s };
    if (pull === 0) break;
  }
  return win?.u || null;
}

// План рейда по складу: что взять готовым, что скрафтить, чего не хватает
export function raidPlan(plan, stock, can = new Set(KINDS)) {
  const S = fill(stock);
  // Маленький план считаем со всеми мелочами: бывает, что хватает только если собрать остатки каждого вида
  const small = plan.reduce((s, [, n]) => s + n, 0) <= 3;
  let u = best(plan, S, can, small ? 60 : 120, small);
  const ok = !!u;
  if (!u) { const jobs = jobsOf(plan, S, can); u = jobs.some(([l]) => !l.length) ? null : walk(S, can, jobs, { loose: true, width: 120 }); }
  if (!u) return null;
  const use = Object.fromEntries(KINDS.map((k, i) => [k, u[i]])), take = Object.fromEntries(KINDS.map((k, i) => [k, Math.min(u[i], S[k])]));
  return { ok, use, take, ...report(S, { ...Object.fromEntries(KINDS.map((k, i) => [k, Math.max(0, u[i] - S[k])])), spare: Math.max(0, S.beancan - u[4]) }) };
}
// Сколько таких целей пробьём, если пустить на них весь склад
export function howMany(id, stock, can = new Set(KINDS), limit = 99) {
  const S = fill(stock), ok = (n) => !!best([[id, n]], S, can, 12);
  let lo = 0, hi = 1;
  while (hi <= limit && ok(hi)) { lo = hi; hi *= 2; }
  hi = Math.min(hi, limit + 1);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ok(m)) lo = m; else hi = m; }
  return lo;
}

/* ---------- Без плана: весь склад во взрывчатку ---------- */
// Сколько выйдет, если пустить всё на один вид
export function onlyOne(kind, stock) {
  const S = fill(stock), have = haveOf(S), i = KINDS.indexOf(kind), step = kind === 'ammo' ? 2 : 1;
  const ok = (n) => { const m = [0, 0, 0, 0, 0]; m[i] = n * step; price(S, ...m, S.beancan); return fits(have); };
  let lo = 0, hi = 1;
  while (ok(hi)) { lo = hi; hi *= 2; }
  while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (ok(m)) lo = m; else hi = m; }
  return lo * step;
}
// Набор с самым большим уроном по камню и металлу
export function bestMix(stock, can = new Set(KINDS)) {
  const S = fill(stock), have = haveOf(S), stone = targetOf('wall-stone'), dmg = KINDS.map((k) => boomDamage(stone, boomOf(k)));
  let win = { s: -1, m: [0, 0, 0, 0, 0] };
  const rest = (c, r, s) => {
    price(S, c, r, s, 0, 0, S.beancan);
    if (!fits(have)) return false;
    const P = Math.max(0, S.powder - 50 * explMade - 150 * r - 60 * beansMade) , sul = have[0] - raw[0], coal = have[1] - raw[1], met = have[2] - raw[2];
    const most = (pw, su, me) => { let k = Math.floor(P / pw); k = Math.min(k, su ? Math.floor(sul / su) : k); const full = Math.floor((sul + 2 * P) / (2 * pw + su)), burn = Math.floor((coal / 3 + P) / pw); return Math.max(0, Math.min(Math.max(k, Math.min(full, burn)), Math.floor(met / me))); };
    let a = can.has('ammo') ? most(20, 10, 10) * 2 : 0, b = 0;
    while (a > 0) { price(S, c, r, s, a, 0, S.beancan); if (fits(have)) break; a -= 2; }
    if (can.has('beancan')) {
      price(S, c, r, s, a, 0, S.beancan);
      const free = Math.max(0, S.powder - 50 * explMade - 150 * r - 10 * a - 60 * beansMade);
      b = Math.max(0, Math.min(Math.floor(((have[0] - raw[0]) / 2 + free) / 60), Math.floor(((have[1] - raw[1]) / 3 + free) / 60), Math.floor((have[2] - raw[2]) / 20)));
      while (b > 0) { price(S, c, r, s, a, b, S.beancan); if (fits(have)) break; b -= 1; }
    }
    const score = c * dmg[0] + r * dmg[1] + s * dmg[2] + a * dmg[3] + (b - Math.min(4 * s, S.beancan)) * dmg[4];
    if (score > win.s + 1e-6) win = { s: score, m: [c, r, s, a, b] };
    return true;
  };
  const max = ['c4', 'rocket', 'satchel'].map((k) => (can.has(k) ? onlyOne(k, stock) : 0));
  let step = max.map((n) => Math.max(1, Math.ceil(n / 24))), from = [0, 0, 0], to = max;
  for (;;) {
    for (let c = from[0]; c <= to[0]; c += step[0]) for (let r = from[1]; r <= to[1]; r += step[1]) for (let s = from[2]; s <= to[2]; s += step[2]) if (!rest(c, r, s)) break;
    if (step.every((x) => x === 1)) break;
    const old = step;
    step = step.map((x) => Math.max(1, Math.ceil(x / 5)));
    from = win.m.slice(0, 3).map((x, i) => Math.max(0, x - old[i] * 2)); to = win.m.slice(0, 3).map((x, i) => Math.min(max[i], x + old[i] * 2));
  }
  return report(S, Object.fromEntries(KINDS.map((k, i) => [k, win.m[i]])));
}
