import { html, useState, useEffect, useRef, useMemo } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, ic } from './ui.js';
import { MARKS, LAYERS, glyph } from './marks.js';
import { usePictures, PickButton, Picked } from './pictures.js';

export const INK = { a: ['#ff5a48', 'Красный'], b: ['#ffc53d', 'Жёлтый'], c: ['#62dc6c', 'Зелёный'], d: ['#4db8ff', 'Синий'], e: ['#ff86dc', 'Розовый'], f: ['#ffffff', 'Белый'] };
const TOOLS = [['hand', 'Двигать', 'M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5v-1a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0V13m0-4a1.5 1.5 0 0 1 3 0v5.5a6.5 6.5 0 0 1-6.5 6.5c-3 0-4.600-1.500-6-3.700L4 13.500a1.600 1.600 0 0 1 2.600-1.800L8 13.500'],
  ['place', 'Место', 'M12 21s-7-6.500-7-11.500a7 7 0 0 1 14 0C19 14.500 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z'], ['line', 'Карандаш', 'M4 20l1-4.500L16.500 4a2 2 0 0 1 3 3L8 18.500zM14.500 6l3 3'], ['arrow', 'Стрелка', 'M5 19L19 5M10 5h9v9'],
  ['circle', 'Круг', 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z'], ['text', 'Надпись', 'M5 7V5h14v2M12 5v14M9 19h6'], ['wipe', 'Ластик', 'M9 20h11M5.500 15.500l9-10a1.500 1.500 0 0 1 2.100 0l3.400 3.400a1.500 1.500 0 0 1 0 2.100L12 20H8.500l-3-3a1 1 0 0 1 0-1.500z']];
const HINT = { hand: 'Тяни карту мышью, колесо приближает. Место можно перетащить.', place: 'Нажми на карту там, где хотим жить.', line: 'Рисуй с зажатой кнопкой мыши.', arrow: 'Зажми кнопку и протяни стрелку.', circle: 'Зажми кнопку и растяни круг.', text: 'Нажми на карту и напиши.', wipe: 'Нажми на пометку, чтобы стереть. Вернуть можно кнопкой «Отменить».' };
const Glyph = ({ d }) => html`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${d} /></svg>`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), round = (v) => Math.round(clamp(v, 0, 1) * 1e4) / 1e4;

// Квадраты как в игре: сторона около 146 метров, буквы слева направо, ряды сверху вниз с нуля
const cells = (size) => Math.floor(size / (1024 / 7));
const letter = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
export const squareAt = (size, x, y) => { const n = cells(size); return letter(Math.min(n - 1, Math.floor(x * n))) + Math.min(n - 1, Math.floor(y * n)); };

// Лишние точки убираем, форма линии остаётся
function thin(p, eps) {
  if (p.length < 3) return p;
  const [ax, ay] = p[0], [bx, by] = p[p.length - 1], len = Math.hypot(bx - ax, by - ay);
  let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = len ? Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / len : Math.hypot(p[i][0] - ax, p[i][1] - ay);
    if (d > far) { far = d; at = i; }
  }
  return far <= eps ? [p[0], p[p.length - 1]] : [...thin(p.slice(0, at + 1), eps).slice(0, -1), ...thin(p.slice(at), eps)];
}

const SHOWN = 'spqr-map-layers', BASIC = ['big', 'small', 'tiny', 'cave', 'power', 'land'];
const savedLayers = () => { try { const x = JSON.parse(localStorage.getItem(SHOWN)); return Array.isArray(x) ? x.filter((k) => LAYERS.some(([l]) => l === k)) : BASIC; } catch { return BASIC; } };
// Точки стоят в долях карты, поэтому при движении и приближении их не перерисовываем. Размер значка на экране не растёт
function Points({ points, layers }) {
  return useMemo(() => {
    const order = ['rock', 'power', 'tiny', 'land', 'cave', 'small', 'big'];
    return [...points].filter(([k]) => MARKS[k] && layers.includes(MARKS[k][1])).sort((a, b) => order.indexOf(MARKS[a[0]][1]) - order.indexOf(MARKS[b[0]][1])).map(([k, x, y]) => html`<i key=${`${k}${x}${y}`} class=${`mark mark-${MARKS[k][1]} ${MARKS[k][3] ? 'mark-safe' : ''}`} title=${MARKS[k][0]} style=${{ left: `${x * 100}%`, top: `${y * 100}%` }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d=${glyph(k)} /></svg><span>${MARKS[k][0]}</span></i>`);
  }, [points, layers]);
}
function LayerMenu({ points, layers, setLayers }) {
  const [open, setOpen] = useState(false), box = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); }, esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const count = (l) => points.filter(([k]) => MARKS[k]?.[1] === l).length;
  const flip = (l, on) => { const next = on ? [...layers, l] : layers.filter((x) => x !== l); setLayers(next); try { localStorage.setItem(SHOWN, JSON.stringify(next)); } catch { /* без сохранения */ } };
  return html`<div class="plan-layers" ref=${box}><button type="button" class="btn" aria-expanded=${open} onClick=${() => setOpen(!open)}>Монументы</button>
    ${open && html`<div class="panel plan-menu">${LAYERS.filter(([l]) => count(l)).map(([l, name]) => html`<label class="check" key=${l}><input type="checkbox" checked=${layers.includes(l)} onChange=${(e) => flip(l, e.target.checked)} /><span>${name}</span><small>${count(l)}</small></label>`)}</div>`}</div>`;
}

export function PlanPage({ st, id }) {
  const h = st.plans, list = h?.list || [];
  useEffect(() => {
    const load = () => { if (!document.hidden) store.loadPlans().catch(() => {}); };
    store.loadPlans().catch(fail);
    const t = setInterval(load, 7000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, []);
  if (!h) return html`<p class="muted">Загрузка…</p>`;
  if (id === 'new' && h.can) return html`<${NewPlan} st=${st} first=${!list.length} />`;
  const plan = list.find((p) => p.id === id) || list[list.length - 1];
  if (!plan) return html`<div class="empty"><p>${h.can ? 'Плана пока нет. Загрузи скриншот карты или возьми карту сервера, отметь на ней места и подпиши, чем они хороши.' : 'Плана на вайп ещё нет. Он появится здесь, когда сенаторы отметят места на карте.'}</p>${h.can && html`<a class="btn btn-main" href="#/hq/plan/new">Добавить карту</a>`}</div>`;
  return html`<div class="plan">
    ${(list.length > 1 || h.can) && html`<div class="plan-tabs"><div class="segments" role="group" aria-label="Карты плана">${list.map((p) => html`<a key=${p.id} href=${`#/hq/plan/${p.id}`} aria-current=${p.id === plan.id ? 'page' : null}>${p.title}</a>`)}</div>${h.can && list.length < 6 && html`<a class="btn" href="#/hq/plan/new">Добавить карту</a>`}</div>`}
    <${Board} key=${plan.id} plan=${plan} can=${h.can} order=${st.hq?.now} /></div>`;
}

/* ---------- Новая карта ---------- */
function NewPlan({ st, first }) {
  const o = st.hq?.now, pics = usePictures(1), key = useRef(crypto.randomUUID());
  const [title, setTitle] = useState(o ? o.server_name.replace(/^Rustoria\.co - /, '').slice(0, 60) : 'План');
  const [d, setD] = useState(null);
  useEffect(() => { if (o?.server_addr) store.hqDo({ action: 'look', addr: o.server_addr }).then(setD, () => setD({})); }, [o?.server_addr]);
  const maps = [], add = (m, name) => { if (m?.image && m.size && !maps.some((x) => x.m.image === m.image)) maps.push({ m, name }); };
  add(d?.next?.map, d?.next?.open ? 'Лидер голосования за следующий вайп' : 'Победила в голосовании за следующий вайп');
  add(d?.map, 'Сейчас на сервере');
  if (o?.map) add(o.map, 'Из приказа');
  const make = (map) => attempt(async () => { await store.addPlan(key.current, title.trim() || 'План', map ? null : pics.list[0], map); location.hash = `#/hq/plan/${key.current}`; });
  return html`<div class="hq-form plan-new" onPaste=${pics.onPaste} onDrop=${pics.onDrop} onDragOver=${pics.onDragOver}>
    <section class="panel"><h2>Новая карта</h2><label class="field"><span>Название</span><input maxlength="60" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label></section>
    <section class="panel"><h2>Свой скриншот</h2><p class="muted">Подойдёт любая картинка: карта из игры, снимок места, схема. Можно вставить через Ctrl+V или перетащить сюда.</p>
      <${Picked} pics=${pics} /><div class="actions plan-pick"><${PickButton} pics=${pics} label="Выбрать картинку" text="Выбрать картинку" cls="btn" />${pics.list.length > 0 && html`<${Busy} class="btn btn-main" onClick=${() => make()}>Открыть доску</${Busy}>`}</div></section>
    ${o?.server_addr && html`<section class="panel"><h2>Карта сервера</h2><p class="muted">На ней сразу будут квадраты, как в игре: сайт сам подпишет, где какое место.</p>
      ${!d ? html`<p class="muted">Ищу карту сервера…</p>` : maps.length ? html`<ul class="plan-maps">${maps.map(({ m, name }) => html`<li key=${m.image}><img src=${m.image} alt="" loading="lazy" /><b>${name}</b><small class="muted">Размер ${m.size}</small><${Busy} class="btn" onClick=${() => make(m)}>Взять эту карту</${Busy}></li>`)}</ul>` : html`<p class="muted">Карту сервера найти не вышло. Загрузи скриншот.</p>`}</section>`}
    <p><a class="act" href="#/hq/plan">${ic('left')}${first ? 'Назад' : 'Назад к плану'}</a></p></div>`;
}

/* ---------- Доска ---------- */
function Board({ plan, can, order }) {
  const box = useRef(), stage = useRef(), act = useRef(null), trail = useRef([]), draft = useRef(null);
  const [room, setRoom] = useState([0, 0]);
  const [pic, setPic] = useState(null);
  const [view, setView] = useState({ k: 1, x: 0.5, y: 0.5 });
  const [tool, setTool] = useState('hand');
  const [ink, setInk] = useState('a');
  const [icons, setIcons] = useState(true);
  const [points, setPoints] = useState(plan.picture.world ? undefined : null);
  const [layers, setLayers] = useState(savedLayers);
  useEffect(() => { if (plan.picture.world) store.planPoints(plan).then(setPoints, () => setPoints(null)); }, []);
  const [grid, setGrid] = useState(true);
  const [over, setOver] = useState('');
  const [, redraw] = useState(0);
  const [typing, setTyping] = useState(null);
  const [edit, setEdit] = useState(null);
  const [pick, setPick] = useState(null);
  const [ask, setAsk] = useState(null);
  const [undo, setUndo] = useState(0);
  const [bad, setBad] = useState(false);
  const url = store.knownPictures ? plan.picture.url || store.knownPictures([plan.picture.path])[plan.picture.path] : null;
  const [src, setSrc] = useState(url);
  const isMap = !!plan.picture.url, own = /files\.facepunch\.com/.test(plan.picture.url || '');
  // Свои значки вместо вписанных в картинку: те при приближении растут вместе с ней
  const live0 = points !== null, plainMap = (u) => u?.replace(/map_icons\.png$/, 'map_raw_normalized.webp');
  const sharp = plan.picture.sharp && (live0 || !icons || own) ? plan.picture.sharp : null;
  useEffect(() => { if (plan.picture.path && !src) store.pictures([plan.picture.path]).then((u) => { if (u[plan.picture.path]) setSrc(u[plan.picture.path]); else setBad(true); }, () => setBad(true)); }, []);
  const file = sharp || (own ? plan.picture.url : live0 && isMap ? plainMap(src) : src);
  // Картинка самой игры захватывает по километру океана с каждой стороны. Обрезаем, чтобы пометки совпали с картой RustMaps
  const game = /files\.facepunch\.com/.test(file || ''), edge = game && pic?.src === file && plan.size && Math.abs(pic.w - (plan.size + 2000) / 2) <= 2 ? 1000 / plan.size : 0;
  const squares = plan.size && isMap && (!game || edge > 0);
  const ratio = isMap ? 1 : pic ? pic.h / pic.w : 1;

  useEffect(() => {
    const see = () => { const r = stage.current.getBoundingClientRect(); setRoom([r.width, r.height]); };
    const o = new ResizeObserver(see);
    o.observe(stage.current); see();
    return () => o.disconnect();
  }, []);
  // Размер карты на экране при выбранном приближении и её сдвиг
  const [rw, rh] = room, fit = Math.min(rw, rh / ratio) || 1;
  const place = (v) => {
    const w = fit * v.k, h = w * ratio;
    const slide = (c, side, all) => (all <= side ? 0.5 : clamp(c, side / 2 / all, 1 - side / 2 / all));
    const x = slide(v.x, rw, w), y = slide(v.y, rh, h);
    return { k: v.k, x, y, w, h, left: rw / 2 - x * w, top: rh / 2 - y * h };
  };
  const now = place(view), live = useRef();
  live.current = { now, place, tool, ink };
  const zoom = (times, px = rw / 2, py = rh / 2) => setView(() => {
    const v = live.current.now, k = clamp(v.k * times, 1, 12), mx = (px - v.left) / v.w, my = (py - v.top) / v.h, w = v.w / v.k * k, h = v.h / v.k * k;
    return { k, x: mx + (rw / 2 - px) / w, y: my + (rh / 2 - py) / h };
  });
  const zoomRef = useRef(); zoomRef.current = zoom;
  useEffect(() => {
    const el = stage.current, wheel = (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomRef.current(Math.exp(-clamp(e.deltaY, -120, 120) / 420), e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const at = (e) => { const r = stage.current.getBoundingClientRect(), v = live.current.now; return [(e.clientX - r.left - v.left) / v.w, (e.clientY - r.top - v.top) / v.h]; };
  const inside = ([x, y]) => x >= 0 && y >= 0 && x <= 1 && y <= 1;

  /* Пометки: рисуем сразу, база догоняет */
  const local = (fn) => { store.plansAt = (store.plansAt || 0) + 1; const p = store.state.plans; store.set({ plans: { ...p, list: p.list.map((x) => (x.id === plan.id ? { ...x, marks: fn(x.marks) } : x)) } }); };
  const put = (m, isNew) => {
    const { id, kind, by, ...data } = m;
    local((l) => (l.some((x) => x.id === id) ? l.map((x) => (x.id === id ? m : x)) : [...l, m]));
    if (isNew) { trail.current.push({ ids: [id], hide: true }); setUndo(trail.current.length); }
    return attempt(() => store.planDo('mark_put', { p_plan: plan.id, p_id: id, p_kind: kind, p_data: data }));
  };
  const hide = (ids, byUndo) => {
    if (!ids.length) return undefined;
    local((l) => l.filter((x) => !ids.includes(x.id)));
    if (!byUndo) { trail.current.push({ ids, hide: false }); setUndo(trail.current.length); }
    return attempt(() => store.planDo('marks_hide', { p_ids: ids, p_hide: true }));
  };
  const back = () => {
    const t = trail.current.pop();
    setUndo(trail.current.length);
    if (!t) return undefined;
    return t.hide ? hide(t.ids, true) : attempt(() => store.planDo('marks_hide', { p_ids: t.ids, p_hide: false }));
  };
  const backRef = useRef(); backRef.current = back;
  useEffect(() => {
    const key = (e) => { if (can && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey && !e.target.closest('input, textarea')) { e.preventDefault(); backRef.current(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  // Два пальца: приближаем и двигаем разом, начатый первым пальцем рисунок отменяем
  const touches = useRef(new Map());
  const pinch = () => { const [a, b] = [...touches.current.values()], q = stage.current.getBoundingClientRect(); return { d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), x: (a[0] + b[0]) / 2 - q.left, y: (a[1] + b[1]) / 2 - q.top }; };
  const down = (e) => {
    if (e.target.closest('.plan-ui') || e.button === 2) return;
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.current.size === 2) { stage.current.setPointerCapture(e.pointerId); const s = pinch(); if (act.current?.t === 'place') { setEdit(null); setTool('place'); } act.current = { t: 'pinch', d: s.d, k: now.k, mx: (s.x - now.left) / now.w, my: (s.y - now.top) / now.h }; draft.current = null; setTyping(null); redraw((n) => n + 1); return; }
      if (touches.current.size > 2) return;
    }
    const p = at(e), pin = e.target.closest('.plan-pin')?.dataset.id, t = e.button === 1 ? 'hand' : tool;
    stage.current.setPointerCapture(e.pointerId);
    if (typing) { finishText(); return; }
    if (t === 'hand') act.current = { t: can && pin ? 'move' : 'pan', id: pin, sx: e.clientX, sy: e.clientY, from: now, went: false };
    else if (!can) return;
    else if (t === 'wipe') { const id = pin || e.target.closest('[data-mark]')?.dataset.mark; if (id) hide([id]); act.current = { t: 'wipe' }; }
    else if (!inside(p)) return;
    else if (t === 'place') { act.current = { t: 'place' }; startPlace(p); }
    else if (t === 'text') setTimeout(() => setTyping({ p, t: '' }));
    else { act.current = { t }; draft.current = { kind: t, c: ink, pts: [p] }; redraw((n) => n + 1); }
  };
  const move = (e) => {
    const p = at(e), a = act.current;
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (a?.t === 'pinch') {
      if (touches.current.size !== 2) return;
      const s = pinch(), k = clamp(a.k * s.d / a.d, 1, 12), w = fit * k, h = w * ratio;
      setView({ k, x: a.mx + (rw / 2 - s.x) / w, y: a.my + (rh / 2 - s.y) / h });
      return;
    }
    setOver(squares && inside(p) ? squareAt(plan.size, ...p) : '');
    if (!a) return;
    if (a.t === 'pan' || a.t === 'move') {
      const dx = e.clientX - a.sx, dy = e.clientY - a.sy;
      if (!a.went && Math.hypot(dx, dy) < 5) return;
      a.went = true;
      if (a.t === 'pan') setView({ k: a.from.k, x: a.from.x - dx / a.from.w, y: a.from.y - dy / a.from.h });
      else { a.p = [round(p[0]), round(p[1])]; redraw((n) => n + 1); }
    } else if (a.t === 'wipe') {
      const el = document.elementFromPoint(e.clientX, e.clientY), id = el?.closest?.('[data-mark]')?.dataset.mark;
      if (id && e.buttons) hide([id]);
    } else if (draft.current) {
      const q = [clamp(p[0], 0, 1), clamp(p[1], 0, 1)];
      draft.current.pts = a.t === 'line' ? [...draft.current.pts, q] : [draft.current.pts[0], q];
      redraw((n) => n + 1);
    }
  };
  const up = (e) => {
    touches.current.delete(e?.pointerId);
    if (act.current?.t === 'pinch') { if (!touches.current.size) act.current = null; return; }
    const a = act.current, d = draft.current;
    act.current = null; draft.current = null;
    if (a?.t === 'move') {
      const m = plan.marks.find((x) => x.id === a.id);
      if (m && a.went && a.p) follow({ ...m, p: a.p, square: squares ? squareAt(plan.size, ...a.p) : m.square }); else if (m) setPick(m.id);
    } else if (a?.t === 'pan' && !a.went && a.id) setPick(a.id);
    if (d && d.pts.length > 1) {
      const [s, f] = [d.pts[0], d.pts[d.pts.length - 1]], big = Math.hypot((f[0] - s[0]) * now.w, (f[1] - s[1]) * now.h) > 6;
      let pts = d.pts;
      if (d.kind === 'line') { let eps = 0.7 / now.w; do { pts = thin(d.pts, eps); eps *= 1.6; } while (pts.length > 600); }
      if (d.kind === 'line' || big) put({ id: crypto.randomUUID(), kind: d.kind, by: '', c: d.c, p: pts.flat().map(round) }, true);
    }
    redraw((n) => n + 1);
  };
  const finishText = () => { const t = typing.t.trim(); setTyping(null); if (t) put({ id: crypto.randomUUID(), kind: 'text', by: '', c: ink, p: typing.p.map(round), t }, true); };

  /* Места */
  const places = plan.marks.filter((m) => m.kind === 'place'), home = order?.home;
  const startPlace = (p) => { const q = p.map(round); setPick(null); setEdit({ id: crypto.randomUUID(), kind: 'place', by: '', c: ink, p: q, t: `Место ${places.length + 1}`, square: squares ? squareAt(plan.size, ...q) : '', note: '', fresh: true }); setTool('hand'); };
  const savePlace = async () => { const { fresh, ...m } = edit; if (await follow({ ...m, t: m.t.trim() || 'Место', square: m.square.trim().toUpperCase(), note: m.note.trim() }, fresh)) { setEdit(null); setPick(m.id); } };
  const show = (m) => { setPick(m.id); setView({ k: Math.max(now.k, 3.5), x: m.p[0], y: m.p[1] }); };
  const live2 = act.current?.t === 'move' && act.current.p ? { id: act.current.id, p: act.current.p } : null;
  const pins = [...places.filter((m) => m.id !== edit?.id), ...(edit ? [edit] : [])].map((m) => (live2?.id === m.id ? { ...m, p: live2.p } : m));
  const number = (m) => { const i = places.findIndex((x) => x.id === m.id); return i < 0 ? places.length + 1 : i + 1; };
  const live1 = (m) => store.setHome(m.square, [m.t, m.note].filter(Boolean).join('. ').slice(0, 600), m.id);
  const settle = (m) => attempt(() => live1(m), 'Место жительства записано в приказ');
  // Место, где живём, поправили на карте: приказ меняется следом
  const follow = async (m, isNew) => { const ok = await put(m, isNew); if (ok && home?.place === m.id) await attempt(() => live1(m)); return ok; };

  const H = 1000 * ratio, unit = 1000 / now.w;
  const draw = (m, ghost) => {
    const col = INK[m.c]?.[0] || '#fff', pts = [];
    for (let i = 0; i < m.p.length; i += 2) pts.push([m.p[i] * 1000, m.p[i + 1] * H]);
    const [a, b] = pts, common = { fill: 'none', stroke: col, 'stroke-width': 3.5, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    let d = '', shape = null;
    if (m.kind === 'line') d = `M${pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}`;
    else if (m.kind === 'arrow') { const g = Math.atan2(b[1] - a[1], b[0] - a[0]), L = Math.min(18 * unit, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2), w = (s) => `${b[0] - L * Math.cos(g + s)} ${b[1] - L * Math.sin(g + s)}`; d = `M${a.join(' ')}L${b.join(' ')}M${w(0.5)}L${b.join(' ')}L${w(-0.5)}`; }
    else if (m.kind === 'circle') { const e = { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, rx: Math.abs(a[0] - b[0]) / 2, ry: Math.abs(a[1] - b[1]) / 2 }; shape = html`<ellipse ...${e} ...${common} fill=${col} fill-opacity=".14" />`; }
    return html`<g key=${m.id || 'draft'} data-mark=${ghost ? null : m.id} class="plan-mark">${shape || html`<path d=${d} ...${common} stroke="#000" stroke-opacity=".45" stroke-width="6" /><path d=${d} ...${common} /><path d=${d} ...${common} stroke="transparent" stroke-width="18" />`}</g>`;
  };
  const d = draft.current, n = squares ? cells(plan.size) : 0, cell = n ? now.w / n : 0;
  const names = [];
  if (grid && n) {
    const from = (o) => clamp(Math.floor(-o / cell), 0, n), to = (o, r) => clamp(Math.ceil((r - o) / cell), 0, n);
    const X = [from(now.left), to(now.left, rw)], Y = [from(now.top), to(now.top, rh)], tag = (key, left, top, text, cls = '') => names.push(html`<span key=${key} class=${cls} style=${{ left: `${left}px`, top: `${top}px` }}>${text}</span>`);
    // Крупно подписан каждый квадрат, на общем виде только буквы и числа по краям
    if (cell > 56) for (let i = X[0]; i < X[1]; i++) for (let j = Y[0]; j < Y[1]; j++) tag(`${i}_${j}`, now.left + i * cell, now.top + j * cell, letter(i) + j);
    else {
      // На маленьком экране подписи слипаются: ставим через одну, двухбуквенным столбцам нужно больше места.
      // Подписи, которые легли бы на угол или на край, пропускаем
      const gap = Math.max(1, Math.ceil(15 / cell)), wide = Math.max(gap, Math.ceil(21 / cell));
      for (let i = X[0]; i < X[1]; i++) if (i % (i > 25 ? wide : gap) === 0 && now.left + (i + 0.5) * cell > 16 && now.left + (i + 0.5) * cell < rw - (i > 25 ? 10 : 5)) tag(`x${i}`, now.left + (i + 0.5) * cell, Math.max(0, now.top), letter(i), 'edge-x');
      for (let j = Y[0]; j < Y[1]; j++) if (j % gap === 0 && now.top + (j + 0.5) * cell > 20) tag(`y${j}`, Math.max(0, now.left), now.top + (j + 0.5) * cell, j, 'edge-y');
    }
  }
  const spot = (p) => ({ left: `${now.left + p[0] * now.w}px`, top: `${now.top + p[1] * now.h}px` });
  const drawn = plan.marks.filter((m) => m.kind !== 'place').map((m) => m.id);
  // iPhone не разворачивает отдельный блок, поэтому на телефоне раскрываем доску поверх страницы сами
  const [wide, setWide] = useState(false);
  const full = () => {
    if (wide) return setWide(false);
    if (document.fullscreenElement) return document.exitFullscreen();
    if (matchMedia('(max-width: 900px)').matches || !box.current.requestFullscreen) return setWide(true);
    return box.current.requestFullscreen().catch(() => setWide(true));
  };
  useEffect(() => {
    if (!wide) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setWide(false); };
    document.documentElement.style.overflow = 'hidden'; addEventListener('keydown', esc);
    return () => { document.documentElement.style.overflow = ''; removeEventListener('keydown', esc); };
  }, [wide]);

  return html`<div class=${`plan-board ${wide ? 'plan-wide' : ''}`} ref=${box}>
    <div class="plan-bar">${can && html`<div class="plan-tools" role="group" aria-label="Инструменты">${TOOLS.map(([k, name, path]) => html`<button type="button" key=${k} aria-pressed=${tool === k} title=${HINT[k]} onClick=${() => { setTool(k); setTyping(null); }}><${Glyph} d=${path} /><span>${name}</span></button>`)}</div>
        <div class="plan-inks" role="group" aria-label="Цвет">${Object.entries(INK).map(([k, [c, name]]) => html`<button type="button" key=${k} aria-pressed=${ink === k} aria-label=${name} title=${name} onClick=${() => { setInk(k); if (edit) setEdit({ ...edit, c: k }); }}><i style=${{ background: c }}></i></button>`)}</div>
        <button type="button" class="btn" disabled=${!undo} title="Ctrl+Z" onClick=${back}>Отменить</button>`}
      <span class="plan-gap"></span>
      ${squares && html`<label class="check"><input type="checkbox" checked=${grid} onChange=${(e) => setGrid(e.target.checked)} /><span>Квадраты</span></label>`}
      ${points && html`<${LayerMenu} points=${points} layers=${layers} setLayers=${setLayers} />`}
      ${isMap && !own && points === null && html`<label class="check"><input type="checkbox" checked=${icons} onChange=${(e) => setIcons(e.target.checked)} /><span>Монументы</span></label>`}
      <button type="button" class="btn" onClick=${full}>${wide ? 'Свернуть' : html`<span class="plan-long">На весь экран</span><span class="plan-brief">Развернуть</span>`}</button></div>
    <div class="plan-body">
      <div class=${`plan-stage tool-${can ? tool : 'hand'} ${isMap ? '' : 'plain'} ${now.k === 1 && !wide ? 'whole' : ''}`} ref=${stage} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onPointerLeave=${() => setOver('')} onAuxClick=${(e) => e.preventDefault()}>
        <div class="plan-world" style=${{ left: `${now.left}px`, top: `${now.top}px`, width: `${now.w}px`, height: `${now.h}px` }}>
          ${file && !bad && html`<img key=${file} src=${file} alt=${`Карта: ${plan.title}`} draggable="false" class=${pic?.src === file ? 'on' : ''} style=${{ width: `${(1 + 2 * edge) * 100}%`, left: `${-edge * 100}%`, top: `${-edge * 100}%` }} onLoad=${(e) => setPic({ src: file, w: e.target.naturalWidth, h: e.target.naturalHeight })} onError=${() => { if (points && !own) setPoints(null); else if (sharp && !own) setIcons(true); else setBad(true); }} />`}
          <svg viewBox=${`0 0 1000 ${H}`} preserveAspectRatio="none">
            ${grid && n > 0 && html`<path class="plan-grid" vector-effect="non-scaling-stroke" d=${Array.from({ length: n + 1 }, (_, i) => { const v = (i * 1000 / n).toFixed(2); return `M${v} 0V1000M0 ${v}H1000`; }).join('')} />`}
            ${plan.marks.map((m) => (['line', 'arrow', 'circle'].includes(m.kind) ? draw(m) : null))}
            ${d && d.pts.length > 1 && draw({ kind: d.kind, c: d.c, p: d.pts.flat() }, true)}</svg></div>
        ${points && squares && html`<div class=${`plan-marks ${now.w / plan.size > 0.42 ? 'near' : ''} ${now.w / plan.size > 0.8 ? 'close' : ''}`} style=${{ left: `${now.left}px`, top: `${now.top}px`, width: `${now.w}px`, height: `${now.h}px` }}><${Points} points=${points} layers=${layers} /></div>`}
        ${names.length > 0 && html`<div class="plan-names">${names}</div>`}
        ${plan.marks.filter((m) => m.kind === 'text').map((m) => html`<span key=${m.id} class="plan-text" data-mark=${m.id} style=${{ ...spot(m.p), color: INK[m.c]?.[0] }}>${m.t}</span>`)}
        ${pins.map((m) => html`<button type="button" key=${m.id} class=${`plan-pin ${pick === m.id || edit?.id === m.id ? 'on' : ''}`} data-id=${m.id} data-mark=${m.fresh ? null : m.id} style=${{ ...spot(m.p), '--ink': INK[m.c]?.[0] }} aria-label=${`Место ${number(m)}: ${m.t}`} onClick=${() => { if (tool !== 'wipe') setPick(m.id); }}><b>${number(m)}</b><span>${m.t}${m.square ? `, ${m.square}` : ''}</span></button>`)}
        ${typing && html`<input class="plan-type plan-ui" maxlength="80" autofocus ref=${(el) => el && document.activeElement !== el && el.focus()} style=${{ ...spot(typing.p), color: INK[ink][0] }} aria-label="Надпись" placeholder="Напиши и нажми Enter" value=${typing.t} onInput=${(e) => setTyping({ ...typing, t: e.target.value })} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); finishText(); } if (e.key === 'Escape') { e.stopPropagation(); setTyping(null); } }} />`}
        ${bad ? html`<p class="plan-note">Картинка карты больше не открывается. Добавь карту заново.</p>` : pic?.src !== file && html`<p class="plan-note">Загружаю карту…</p>`}
        <div class="plan-zoom plan-ui"><button type="button" class="icon-btn" aria-label="Приблизить" onClick=${() => zoom(1.6)}>+</button><button type="button" class="icon-btn" aria-label="Отдалить" onClick=${() => zoom(1 / 1.6)}>−</button><button type="button" class="btn" disabled=${now.k === 1} onClick=${() => setView({ k: 1, x: 0.5, y: 0.5 })}>Вся карта</button></div>
        ${over && html`<output class="plan-over">Квадрат <b>${over}</b></output>`}
      </div>
      <aside class="plan-side"><h2>Где планируем жить</h2>
        ${!pins.length && html`<p class="muted">${can ? 'Мест пока нет. Выбери «Место» и нажми на карту.' : 'Места ещё не отметили.'}</p>`}
        <ol>${pins.map((m) => (edit?.id === m.id ? html`<li key=${m.id} class="plan-place on" style=${{ '--ink': INK[edit.c]?.[0] }}><form onSubmit=${(e) => { e.preventDefault(); savePlace(); }}>
            <label class="field"><span>Название</span><input maxlength="60" autofocus required value=${edit.t} onInput=${(e) => setEdit({ ...edit, t: e.target.value })} /></label>
            <label class="field"><span>Квадрат</span><input maxlength="20" placeholder="K14" value=${edit.square} onInput=${(e) => setEdit({ ...edit, square: e.target.value })} /></label>
            <label class="field"><span>Чем хорошо</span><textarea rows="4" maxlength="600" placeholder="Рядом река и супермаркет, до карьера два квадрата" value=${edit.note} onInput=${(e) => setEdit({ ...edit, note: e.target.value })}></textarea></label>
            <div class="actions"><button type="button" class="btn" onClick=${() => setEdit(null)}>Отмена</button><button class="btn btn-main">Сохранить</button></div></form></li>`
          : html`<li key=${m.id} class=${`plan-place ${pick === m.id ? 'on' : ''}`} style=${{ '--ink': INK[m.c]?.[0] }}><button type="button" class="plan-go" onClick=${() => show(m)}><b>${number(m)}</b><span><strong>${m.t}</strong>${m.square && html`<em>${m.square}</em>`}</span></button>
            ${m.note && html`<p>${m.note}</p>`}
            ${home?.place === m.id ? html`<p class="plan-home">Живём здесь</p>` : ''}
            ${can && html`<div class="plan-do">${home?.place !== m.id && order && html`<button type="button" class="act" onClick=${() => settle(m)}>${ic('home')}Жить здесь</button>`}<button type="button" class="act" onClick=${() => { setEdit({ ...m, square: m.square || '', note: m.note || '' }); setPick(m.id); }}>${ic('pen')}Изменить</button><button type="button" class="act" onClick=${() => hide([m.id])}>${ic('x')}Убрать</button></div>`}</li>`))}</ol>
        ${can && html`<div class="plan-end">${drawn.length > 0 && html`<button type="button" class="btn btn-quiet" onClick=${() => hide(drawn)}>Стереть рисунки</button>`}<button type="button" class="btn btn-quiet" onClick=${() => setAsk('name')}>Переименовать</button><button type="button" class="btn btn-quiet" onClick=${() => setAsk('drop')}>Удалить карту</button></div><p class="muted">Всё сохраняется сразу, остальные видят пометки через несколько секунд.</p>`}</aside>
    </div>
    ${ask === 'drop' && html`<${Dialog} title="Удалить карту?" onClose=${() => setAsk(null)}><p>Карта «${plan.title}», все места и рисунки на ней исчезнут у всех.</p><div class="actions"><button class="btn" onClick=${() => setAsk(null)}>Назад</button><${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.planDo('plan_drop', { p_id: plan.id }), 'Карта удалена')) location.hash = '#/hq/plan'; }}>Удалить карту</${Busy}></div></${Dialog}>`}
    ${ask === 'name' && html`<${Rename} plan=${plan} onClose=${() => setAsk(null)} />`}
  </div>`;
}
function Rename({ plan, onClose }) {
  const [t, setT] = useState(plan.title);
  return html`<${Dialog} title="Название карты" onClose=${onClose}><form onSubmit=${async (e) => { e.preventDefault(); if (await attempt(() => store.planDo('plan_name', { p_id: plan.id, p_title: t.trim() }))) onClose(); }}><label class="field"><span>Название</span><input required maxlength="60" autofocus value=${t} onInput=${(e) => setT(e.target.value)} /></label><div class="actions"><button type="button" class="btn" onClick=${onClose}>Отмена</button><button class="btn btn-main" disabled=${!t.trim()}>Сохранить</button></div></form></${Dialog}>`;
}
