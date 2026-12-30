import { html, useState, useEffect, useLayoutEffect, useRef } from '../vendor/preact-htm.js';
import { Icon, Busy, ic } from './ui.js';

/* Главная из кубиков. Место каждому находит pack: порядок и ширину выбирает человек, остальное складывается само */
const GAP = 20;
/* Ставит блок туда, где он встанет выше всего, сначала пробуя дыры выше. Что осталось пустым, закрывают соседи: верхний вытягивается вниз, левый вширь */
function pack(ids, wide, tall, cols) {
  const tops = Array(cols).fill(0), out = new Map();
  let holes = [];
  for (const id of ids) {
    const w = Math.min(cols, wide(id)), h = tall(id, w);
    const hole = holes.find((o) => o.w >= w && o.h >= h);
    if (hole) { out.set(id, { c: hole.c, w, y: hole.y, h }); if (hole.w > w) holes.push({ c: hole.c + w, w: hole.w - w, y: hole.y, h: hole.h }); hole.w = w; hole.y += h + GAP; hole.h -= h + GAP; continue; }
    let at = 0, best = Infinity;
    for (let c = 0; c + w <= cols; c++) { const y = Math.max(...tops.slice(c, c + w)); if (y < best - 1) { best = y; at = c; } }
    for (let c = at; c < at + w; c++) {
      if (tops[c] >= best - 1) continue;
      const near = holes[holes.length - 1];
      if (near && near.c + near.w === c && near.y === tops[c] && near.y + near.h + GAP === best) near.w += 1; else holes.push({ c, w: 1, y: tops[c], h: best - GAP - tops[c] });
    }
    out.set(id, { c: at, w, y: best, h });
    for (let c = at; c < at + w; c++) tops[c] = best + h + GAP;
  }
  const all = [...out.values()];
  for (const o of holes) {
    if (o.h + GAP <= 1) continue;
    const up = all.find((b) => Math.abs(b.y + b.h + GAP - o.y) < 2 && b.c >= o.c && b.c + b.w <= o.c + o.w);
    if (up) { up.h += o.h + GAP; continue; }
    if (all.some((b) => b.c < o.c + o.w && b.c + b.w > o.c && b.y < o.y + o.h && b.y + b.h > o.y)) continue;
    const left = all.filter((b) => (b.c + b.w === o.c || b.c === o.c + o.w) && b.y < o.y + o.h && b.y + b.h > o.y);
    if (left.length && left.every((b) => b.y >= o.y - 2 && b.y + b.h <= o.y + o.h + 2) && new Set(left.map((b) => b.c < o.c)).size === 1) left.forEach((b) => { if (b.c > o.c) b.c = o.c; b.w += o.w; });
  }
  return { at: out, height: Math.max(0, ...tops) - GAP };
}
const without = (l, id) => l.filter((x) => x !== id);
const insert = (l, id, i) => { const r = without(l, id); r.splice(i, 0, id); return r; };

function useSize(ref) {
  const [s, set] = useState(0);
  useLayoutEffect(() => { const go = () => set(ref.current.clientWidth); go(); const o = new ResizeObserver(go); o.observe(ref.current); return () => o.disconnect(); }, []);
  return s;
}

/* now: { d, m, two, three, off }. info(id) даёт [название, значок, пояснение], render(id, ширина) сам блок */
export function Cubes({ now, info, render, edit, onSave, onClose }) {
  const box = useRef(null), full = useSize(box);
  const cols = full >= 900 ? 3 : full >= 620 ? 2 : 1, one = cols === 1, key = one ? 'm' : 'd';
  const [draft, setDraft] = useState(now);
  const [held, setHeld] = useState(null);
  const [tall, setTall] = useState({});
  const [soft, setSoft] = useState(false);
  const cells = useRef(new Map()), live = useRef({}), seq = useRef([]);
  useEffect(() => { if (edit) { setDraft(now); setSoft(true); return undefined; } const t = setTimeout(() => setSoft(false), 450); return () => clearTimeout(t); }, [edit]);
  const x = edit ? draft : now, ids = x[key];
  const width = (id, y = x) => (y.three.includes(id) ? 3 : y.two.includes(id) ? 2 : 1);
  // В разметке блоки идут как на экране. Пока человек их двигает, разметку не трогаем, иначе движение оборвётся
  if (!edit && !soft) seq.current = ids;
  const line = [...seq.current.filter((id) => ids.includes(id)), ...ids.filter((id) => !seq.current.includes(id))];
  // Настоящая высота содержимого: по ней кубики и складываются
  useLayoutEffect(() => {
    const read = () => setTall((o) => { const n = {}; let same = true; for (const [id, el] of cells.current) { for (const k of [id, id + el.dataset.w]) { n[k] = el.offsetHeight; if (n[k] !== o[k]) same = false; } } return same ? o : { ...o, ...n }; });
    const o = new ResizeObserver(read);
    for (const el of cells.current.values()) o.observe(el);
    read();
    return () => o.disconnect();
  }, [ids.join(), full, x.two.join(), x.three.join()]);
  // Блок, растянутый вширь, считаем по высоте для выбранной ширины: так раскладка не меняет расчёт сама себе
  const high = (id, w) => Math.max(tall[id + w] || 0, tall[id + w] && tall[id] < tall[id + w] ? 0 : tall[id] || 0) || 200;
  const unit = (full - GAP * (cols - 1)) / cols, map = pack(ids, width, high, cols);
  // Для настройки страница отъезжает так, чтобы карта помещалась на экран
  const side = one ? 0 : cols === 3 ? 330 : 280;
  const s = !edit ? 1 : one ? 0.54 : Math.min((full - side) / full, Math.max(0.6, (innerHeight - 190) / Math.max(1, map.height)));
  live.current = { ids, width, high, cols, unit, s, map };

  const change = (f) => setDraft((o) => ({ ...o, ...f(o) }));
  const resize = (id, w) => change((o) => ({ two: w === 2 ? [...without(o.two, id), id] : without(o.two, id), three: w === 3 ? [...without(o.three, id), id] : without(o.three, id) }));
  const hide = (id) => change((o) => ({ d: without(o.d, id), m: without(o.m, id), off: [...without(o.off, id), id] }));
  const show = (id) => change((o) => ({ d: [...without(o.d, id), id], m: [...without(o.m, id), id], off: without(o.off, id) }));
  const step = (id, d) => change((o) => { const i = o[key].indexOf(id), j = Math.max(0, Math.min(o[key].length - 1, i + d)); return { [key]: insert(o[key], id, j) }; });

  /* Перетаскивание. Кубик едет за указателем, а место ему ищем перебором: ближайшее к кубику из всех возможных */
  const grab = (id) => (e) => {
    if (e.button || held || e.target.closest('button')) return;
    e.preventDefault();
    const el = e.currentTarget, area = el.parentElement, pull = !!e.target.closest('.cube-pull'), p0 = live.current.map.at.get(id), step1 = live.current.unit + GAP;
    let mx = e.clientX, my = e.clientY, moved = false, raf = 0, stop = null;
    const w0 = Math.min(live.current.cols, live.current.width(id)), from = { x: mx, y: my, left: p0.c * step1, top: p0.y, page: area.getBoundingClientRect() };
    el.setPointerCapture(e.pointerId);
    // Стал шире или уже: остаётся там же, где был, двигаются остальные
    const stay = (w) => {
      const L = live.current, wide = (i) => (i === id ? w : L.width(i)), far = (l) => { const q = pack(l, wide, L.high, L.cols).at.get(id); return Math.hypot(q.c * step1 - from.left, q.y - from.top); };
      let list = L.ids, best = far(list) - 1;
      for (let i = 0; i < L.ids.length; i++) { const l = insert(L.ids, id, i), f = far(l); if (f < best) { best = f; list = l; } }
      resize(id, w); change(() => ({ [key]: list }));
    };
    const place = () => {
      const L = live.current, r = area.getBoundingClientRect(), dx = (mx - from.x - (r.left - from.page.left)) / L.s, dy = (my - from.y - (r.top - from.page.top)) / L.s;
      if (pull) { const w = Math.max(1, Math.min(L.cols, Math.round((w0 * step1 + dx) / step1))); if (w !== Math.min(L.cols, L.width(id))) stay(w); return; }
      const X = from.left + dx, Y = from.top + dy;
      el.style.transform = `translate(${X}px, ${Y}px) scale(1.03)`;
      const far = (l) => { const q = pack(l, L.width, L.high, L.cols).at.get(id); return Math.hypot(q.c * step1 - X, q.y - Y); };
      let list = L.ids, best = far(list) - 24;
      for (let i = 0; i < L.ids.length; i++) { const l = insert(L.ids, id, i), f = far(l); if (f < best) { best = f; list = l; } }
      if (list !== L.ids) change(() => ({ [key]: list }));
    };
    const tick = () => { const v = my < (one ? 150 : 100) ? -9 : my > innerHeight - 80 ? 9 : 0; if (v) { scrollBy(0, v); place(); } raf = requestAnimationFrame(tick); };
    const move = (m) => {
      if (m.pointerId !== e.pointerId) return;
      mx = m.clientX; my = m.clientY;
      if (!moved) { if (Math.hypot(mx - from.x, my - from.y) < 5) return; moved = true; setHeld({ id, pull }); raf = requestAnimationFrame(tick); }
      place();
    };
    const end = (u) => { if (u.type === 'keydown' ? u.key !== 'Escape' : u.pointerId !== e.pointerId) return; stop(); if (!moved && pull && u.type === 'pointerup') stay((w0 % live.current.cols) + 1); };
    stop = () => { cancelAnimationFrame(raf); for (const t of ['pointermove', 'pointerup', 'pointercancel']) el.removeEventListener(t, t === 'pointermove' ? move : end); removeEventListener('keydown', end); setHeld(null); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); addEventListener('keydown', end);
  };
  const keys = (id) => (e) => {
    if (e.target !== e.currentTarget) return;
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (d) { e.preventDefault(); step(id, d); } else if (!one && (e.key === '+' || e.key === '=' || e.key === '-')) resize(id, Math.max(1, Math.min(cols, width(id) + (e.key === '-' ? -1 : 1)))); else if (e.key === 'Delete') hide(id);
  };
  const css = (p) => ({ width: `${p.w * unit + (p.w - 1) * GAP}px`, height: `${p.h}px`, transform: `translate(${p.c * (unit + GAP)}px, ${p.y}px)` });
  const spot = held && !held.pull && map.at.get(held.id);
  return html`<div class=${`cubes ${edit ? 'is-edit' : ''} ${soft ? 'is-soft' : ''}`} ref=${box} style=${{ '--k': 1 / s }}>
    <div class="cubes-room" style=${{ height: `${map.height * s}px`, width: `${full * s}px` }}>
      <div class="cubes-map" style=${{ width: `${full}px`, height: `${map.height}px`, transform: `scale(${s})` }}>
        ${spot && html`<div class="cube-spot" style=${css(spot)}></div>`}
        ${full > 0 && line.map((id) => { const p = map.at.get(id), [title, icon, why] = info(id), up = held?.id === id && !held.pull, st = css(p); if (up) delete st.transform;
          return html`<div key=${id} class=${`cube ${up ? 'is-up' : ''} ${held?.id === id && held.pull ? 'is-pull' : ''}`} data-cube=${id} style=${st} ...${edit ? { onPointerDown: grab(id), onKeyDown: keys(id), tabindex: 0, role: 'group', 'aria-label': `${title}. Стрелки двигают блок, плюс и минус меняют ширину, Delete скрывает` } : {}}>
            <div class="cube-in" data-w=${p.w} ref=${(el) => { if (el) cells.current.set(id, el); else cells.current.delete(id); }} inert=${edit}>${render(id, p.w)}</div>
            ${edit && html`<div class="cube-over"><span class="cube-name"><i><${Icon} name=${icon} size=${20} /></i><b>${title}</b></span>
              <button type="button" class="cube-hide" title="Скрыть" aria-label=${`Скрыть: ${title}`} onClick=${() => hide(id)}><${Icon} name="x" size=${18} /></button>
              ${!one && html`<span class="cube-pull" title="Потяни, чтобы изменить ширину"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9 7l-4 5 4 5M15 7l4 5-4 5M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></span>`}</div>`}</div>`; })}</div></div>
    ${edit && html`<aside class="cubes-desk"><h2>Твоя главная</h2>
      <p>${one ? 'Бери кубик и веди, куда нужно. Остальные подвинутся сами.' : 'Бери кубик и веди, куда нужно. Остальные подвинутся сами. Стрелка в углу меняет ширину.'}</p>
      ${draft.off.length > 0 && html`<h3>Скрытые</h3><div class="cubes-off">${draft.off.map((id) => { const [title, icon] = info(id); return html`<button type="button" class="act" key=${id} title="Вернуть на главную" onClick=${() => show(id)}>${ic(icon)}${title}<span class="cubes-plus">Вернуть</span></button>`; })}</div>`}
      <div class="cubes-act"><${Busy} class="btn btn-main" onClick=${() => onSave(draft)}>Готово</${Busy}><button type="button" class="btn" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-quiet" onClick=${() => onSave(null)}>Как было вначале</${Busy}></div></aside>`}
  </div>`;
}
