/* Скрещивание растений Rust.
   Вес соседей складывается по каждому из шести мест: G, Y, H по 3, W и X по 5 (то же, что 0,6 и 1, но без дробей).
   Ген меняется, только если сумма строго больше веса своего. При равной сумме побеждает тот ген,
   который набрал её первым, то есть решает порядок посадки соседей. */
export const GENES = 'GYHWX';
const WEIGHT = [3, 3, 3, 5, 5];
const POW = [1, 5, 25, 125, 625, 3125];
export const isGenome = (s) => /^[GYHWX]{6}$/.test(s);
const nums = (g) => [...g].map((c) => GENES.indexOf(c));
const text = (a) => a.map((i) => GENES[i]).join('');

/* Точный розыгрыш: растение и соседи в том порядке, в котором их посадили */
export function cross(center, neighbours) {
  const own = nums(center), list = neighbours.map(nums);
  return Array.from({ length: 6 }, (_, s) => {
    const sum = [0, 0, 0, 0, 0];
    let lead = -1, top = 0;
    list.forEach((n) => { const g = n[s]; sum[g] += WEIGHT[g]; if (sum[g] > top) { top = sum[g]; lead = g; } });
    const changed = lead >= 0 && top > WEIGHT[own[s]] && lead !== own[s];
    return { gene: GENES[top > WEIGHT[own[s]] ? lead : own[s]], was: center[s], changed, tie: top > WEIGHT[own[s]] && sum.filter((x) => x === top).length > 1 };
  });
}

/* Порядок посадки, при котором на спорных местах победит нужный ген. wants: [[место, ген, набравшие поровну]].
   Собираем с конца: последним нельзя сажать того, кто несёт нужный ген, пока соперник не поставлен позже */
function order(donors, wants) {
  const left = [...donors], back = [];
  let open = wants.flatMap(([s, g, tied]) => tied.map((r) => [s, g, r]));
  while (left.length) {
    const i = left.findIndex((d) => !open.some(([s, g]) => d[s] === g));
    if (i < 0) return null;
    const [d] = left.splice(i, 1);
    back.push(d);
    open = open.filter(([s, , rival]) => d[s] !== rival);
    if (!open.length) { back.push(...left.reverse()); break; }
  }
  return back.reverse();
}

const LIMIT = 3e6;
function maxDonors(n) {
  let k = 2, total = n + (n * (n + 1)) / 2;
  for (; k < 8; k += 1) {
    let c = 1;
    for (let i = 1; i <= k + 1; i += 1) c = (c * (n + i - 1)) / i;
    if (total + c > LIMIT) break;
    total += c;
  }
  return k;
}

/* Все посадки из набора: для каждого возможного результата остаётся лучшая */
function explore(pool, goal) {
  const vec = pool.map((p) => nums(p.genome)), n = vec.length, depth = maxDonors(n);
  const add = vec.map((v) => v.map((g) => WEIGHT[g] * 2 ** (g * 6)));
  const best = new Float64Array(15625).fill(-1e9), plan = new Map();
  const pick = [], want = [goal.G, goal.Y, goal.H];
  const top = new Array(6), mask = new Array(6), cnt = [0, 0, 0, 0, 0];
  const value = (g) => {
    cnt.fill(0);
    for (let s = 0; s < 6; s += 1) cnt[g[s]] += 1;
    return (Math.min(cnt[0], want[0]) + Math.min(cnt[1], want[1]) + Math.min(cnt[2], want[2])) * 1000 + (cnt[0] + cnt[1] + cnt[2]) * 100;
  };
  const out = new Array(6);
  const settle = (center, ties, size) => {
    const slots = ties.length;
    const go = (i) => {
      if (i < slots) {
        const s = ties[i];
        for (let g = 0; g < 5; g += 1) if (mask[s] & (1 << g)) { out[s] = g; go(i + 1); }
        return;
      }
      let key = 0;
      for (let s = 0; s < 6; s += 1) key += out[s] * POW[s];
      const score = value(out) - slots * 10 - size - (center >= 0 ? .5 : 0);
      if (score <= best[key]) return;
      let donors = pick.map((x) => vec[x]);
      if (slots) {
        donors = order(donors, ties.map((s) => [s, out[s], [0, 1, 2, 3, 4].filter((g) => g !== out[s] && mask[s] & (1 << g))]));
        if (!donors) return;
      }
      best[key] = score;
      plan.set(key, { genome: text(out), center: center < 0 ? null : center, donors: donors.map((d) => vec.indexOf(d)), ties: slots, score });
    };
    go(0);
  };
  const leaf = (t, size) => {
    const ties = [];
    let loose = false;
    for (let s = 0; s < 6; s += 1) {
      let m = 0, who = 0, v = t[s];
      for (let g = 0; g < 5; g += 1) { const x = v & 63; v >>>= 6; if (x > m) { m = x; who = 1 << g; } else if (x === m && x) who |= 1 << g; }
      top[s] = m; mask[s] = who;
      if (m <= 5) loose = true;
      else if (who & (who - 1)) ties.push(s);
      else out[s] = 31 - Math.clz32(who);
    }
    if (ties.length > 3) return;
    if (!loose) { settle(-1, ties, size); return; }
    for (let c = 0; c < n; c += 1) {
      const all = [...ties];
      for (let s = 0; s < 6; s += 1) {
        if (top[s] > 5) { if (!(mask[s] & (mask[s] - 1))) out[s] = 31 - Math.clz32(mask[s]); continue; }
        if (top[s] <= WEIGHT[vec[c][s]]) out[s] = vec[c][s];
        else if (mask[s] & (mask[s] - 1)) all.push(s);
        else out[s] = 31 - Math.clz32(mask[s]);
      }
      if (all.length <= 3) settle(c, all, size);
    }
  };
  const walk = (from, t, size) => {
    if (size >= 2) leaf(t, size);
    if (size === depth) return;
    for (let i = from; i < n; i += 1) {
      const a = add[i];
      pick.push(i);
      walk(i, [t[0] + a[0], t[1] + a[1], t[2] + a[2], t[3] + a[3], t[4] + a[4], t[5] + a[5]], size + 1);
      pick.pop();
    }
  };
  walk(0, [0, 0, 0, 0, 0, 0], 0);
  return [...plan.values()].sort((a, b) => b.score - a.score);
}

export function match(genome, goal) {
  return ['G', 'Y', 'H'].reduce((s, g) => s + Math.min([...genome].filter((c) => c === g).length, goal[g]), 0);
}

/* До трёх поколений: лучшие промежуточные растения идут в следующий круг */
export function breed(clones, goal, onRound = () => {}) {
  const pool = [...new Set(clones)].filter(isGenome).map((genome) => ({ genome }));
  const ready = pool.filter((p) => match(p.genome, goal) === 6).map((p) => p.genome);
  if (ready.length) return { ready, plans: [] };
  const start = Math.max(0, ...pool.map((p) => match(p.genome, goal)));
  let winners = [], reach = start;
  for (let round = 1; round <= 3 && pool.length > 1; round += 1) {
    onRound(round);
    const found = explore(pool, goal).filter((r) => !pool.some((p) => p.genome === r.genome));
    const from = [...pool];
    const made = found.map((r) => ({ genome: r.genome, ties: r.ties, center: r.center == null ? null : from[r.center], donors: r.donors.map((i) => from[i]) }));
    const top = made.length ? match(made[0].genome, goal) : 0;
    if (top > reach) { reach = top; winners.push({ round, reach: top, list: made.filter((m) => match(m.genome, goal) === top).slice(0, 80) }); }
    if (reach === 6 || !made.length) break;
    // В следующий круг: лучшие целиком и лучшие носители каждого нужного гена на каждом месте
    const next = new Set(made.slice(0, 12));
    for (let s = 0; s < 6; s += 1) ['G', 'Y', 'H'].forEach((g) => { if (goal[g]) { const m = made.find((x) => x.genome[s] === g); if (m) next.add(m); } });
    pool.push(...next);
  }
  // Главные планы: самые короткие. Если путь длинный, рядом показываем лучшее, что выходит за одну посадку
  const short = (list) => list.map((w) => ({ genome: w.genome, steps: steps(w) }))
    .sort((a, b) => a.steps.length - b.steps.length || sumTies(a) - sumTies(b));
  const last = winners[winners.length - 1];
  if (!last) return { ready: [], reach, plans: [] };
  const plans = short(last.list).slice(0, 3);
  const quick = winners.length > 1 && plans[0].steps.length > 1 && winners[0].round === 1 ? short(winners[0].list)[0] : null;
  return { ready: [], reach, plans, quick };
}
const sumTies = (p) => p.steps.reduce((s, x) => s + x.ties, 0);

/* Разворачиваем план в шаги: сначала то, что понадобится потом */
function steps(goal) {
  const list = [];
  const visit = (m) => {
    if (!m?.donors || list.includes(m)) return;
    [m.center, ...m.donors].forEach(visit);
    list.push(m);
  };
  visit(goal);
  return list.map((m) => ({
    genome: m.genome, center: m.center?.genome ?? null, donors: m.donors.map((d) => d.genome), ties: m.ties,
    copies: m === goal ? 1 : list.reduce((s, x) => s + [x.center, ...x.donors].filter((d) => d === m).length, 0),
  }));
}
