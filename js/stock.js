import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Confirm, ic } from './ui.js';
import { ago, fmtFull } from './logic.js';
import { Pic, Step, NAV } from './raid.js';
import { usePlan } from './plan.js';
import { targetOf } from './raid-data.js';
import { GROUPS, ITEMS } from './stock-data.js';
import { KINDS, raidPlan, howMany, onlyOne, bestMix } from './craft.js';

const n = (x) => x.toLocaleString('ru-RU');
const MAX = 10_000_000;
const Item = ({ id }) => html`<${Pic} src=${ITEMS.get(id).img} name=${ITEMS.get(id).name} />`;
const list = (rows) => rows.map(({ id, n: k }) => `${ITEMS.get(id).name.toLowerCase()} ${n(k)}`).join(', ');

// Считаем чуть позже ввода, чтобы набор числа не подтормаживал
function useLate(make, deps) {
  const [v, setV] = useState(null);
  useEffect(() => { const t = setTimeout(() => setV({ r: make() }), 60); return () => clearTimeout(t); }, deps);
  return v?.r;
}
// Чего клан крафтить не умеет: нет чертежа или верстака. Помним в браузере
function useCan() {
  const [ban, setBan] = useState(() => { try { return JSON.parse(localStorage.getItem('spqr-craft')).filter((k) => KINDS.includes(k)); } catch { return []; } });
  const flip = (k) => { const x = ban.includes(k) ? ban.filter((y) => y !== k) : [...ban, k]; setBan(x); try { localStorage.setItem('spqr-craft', JSON.stringify(x)); } catch { /* без сохранения */ } };
  return { can: new Set(KINDS.filter((k) => !ban.includes(k))), flip };
}
/* Числа склада с правками, которые ещё не ушли в базу */
function useDepot(st) {
  const [draft, setDraft] = useState({});
  const wait = useRef({}), timer = useRef();
  const flush = async () => {
    clearTimeout(timer.current);
    const send = wait.current;
    if (!Object.keys(send).length) return;
    wait.current = {};
    await store.setStock(send).catch(fail);
    // Пока числа уходили, человек мог поправить их ещё раз
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => k in wait.current || v !== send[k])));
  };
  useEffect(() => {
    store.loadStock().catch(fail);
    const t = setInterval(() => { if (!document.hidden) store.loadStock().catch(() => {}); }, 20_000);
    addEventListener('pagehide', flush);
    return () => { clearInterval(t); removeEventListener('pagehide', flush); flush(); };
  }, []);
  const put = (id, v) => { wait.current[id] = v; setDraft((d) => ({ ...d, [id]: v })); clearTimeout(timer.current); timer.current = setTimeout(flush, 900); };
  return { stock: st.stock && { ...st.stock.stock, ...draft }, put };
}

export function StockPage({ st }) {
  const { stock, put } = useDepot(st);
  const { can, flip } = useCan();
  const p = usePlan();
  const key = JSON.stringify([stock, [...can]]);
  const log = st.stock?.log || [];
  return html`<section>
    <${PageHead} title="Рейд" lead="Впиши, что есть у клана, и сайт подберёт, что выгоднее скрафтить. Склад общий: числа видят и меняют все граждане." nav=${NAV} current="raid/stock" />
    ${!stock ? html`<p class="muted">Загрузка…</p>` : html`<div class="depot"><div class="depot-items">
        ${GROUPS.map(([g, items]) => html`<section key=${g}><h2>${g}</h2><div class="tiles depot-tiles">${items.map(([id, name]) => html`<${Tile} key=${id} id=${id} name=${name} value=${stock[id] || 0} onSet=${(v) => put(id, v)} />`)}</div></section>`)}
        <p class="depot-tip"><span class="muted">Можно вписать точное число или написать +500 и −200, чтобы добавить и убрать.</span>
          ${Object.values(stock).some((x) => x > 0) && html`<${Confirm} ask="Обнулить склад" sure="Точно обнулить всё" onYes=${() => Object.entries(stock).forEach(([id, v]) => v > 0 && ITEMS.has(id) && put(id, 0))} />`}</p>
        <section class="depot-can"><h2>Что умеем крафтить</h2><div>${KINDS.map((k) => html`<button type="button" class="meet-role" key=${k} aria-pressed=${can.has(k)} onClick=${() => flip(k)}>${ITEMS.get(k).name}</button>`)}</div>
          <p class="muted">Сними то, на что нет чертежа. Готовое со склада сайт всё равно учтёт.</p></section>
        <${Lists} stock=${stock} can=${can} dep=${key} />
        ${log.length > 0 && html`<details class="depot-hist"><summary>Кто что менял</summary><ul class="depot-log">${log.map((l) => html`<li key=${l.id}><time title=${fmtFull(l.at)}>${ago(l.at)}</time><strong>${l.by_name}</strong><span class=${l.delta > 0 ? 'plus' : 'minus'}>${l.delta > 0 ? '+' : '−'}${n(Math.abs(l.delta))}</span><span>${ITEMS.get(l.item)?.name || l.item}</span><span class="muted">стало ${n(l.qty)}</span></li>`)}</ul></details>`}
      </div>
      <div class="depot-side"><${Plan} p=${p} stock=${stock} can=${can} dep=${key} /><${Make} stock=${stock} can=${can} dep=${key} /></div></div>`}
  </section>`;
}

/* Предмет с полем: пока печатают, показываем набранное, потом число с пробелами */
function Tile({ id, name, value, onSet }) {
  const [text, setText] = useState(null);
  const base = useRef(0);
  const read = (t) => { const m = t.replace(/\s/g, '').match(/^([+\-−]?)(\d{0,8})$/); if (!m) return null; const x = Number(m[2] || 0); return { step: !!m[1], v: Math.max(0, Math.min(MAX, m[1] === '+' ? base.current + x : m[1] ? base.current - x : x)) }; };
  const input = (e) => { const r = read(e.target.value); if (!r) { e.target.value = text ?? ''; return; } setText(e.target.value); if (!r.step && e.target.value.trim()) onSet(r.v); };
  const done = () => { if (text === null) return; const r = read(text); if (r && r.v !== value) onSet(r.v); setText(null); };
  return html`<div class=${`tile depot-tile ${value ? 'tile-has' : ''}`}><label><${Item} id=${id} /><span>${name}</span>
      <input type="text" inputmode="numeric" autocomplete="off" aria-label=${name} value=${text ?? n(value)} onFocus=${(e) => { base.current = value; setText(value ? n(value) : ''); const el = e.target; requestAnimationFrame(() => el.select()); }}
        onInput=${input} onBlur=${done} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /></label>
    ${value > 0 && html`<button type="button" class="tile-x" aria-label=${`Убрать всё: ${name}`} title="Убрать всё" onClick=${() => onSet(0)}>×</button>`}</div>`;
}

const Kit = ({ set }) => html`<div class="kit">${KINDS.filter((k) => set[k] > 0).map((k) => html`<div key=${k} class="kit-item"><${Item} id=${k} /><b>${n(set[k])}</b><small>${ITEMS.get(k).name}</small></div>`)}</div>`;
const any = (set) => KINDS.some((k) => set[k] > 0);
const Bill = ({ rows, short }) => html`<table class="depot-bill"><thead><tr><th></th><th>Нужно</th><th>Есть</th><th>${short ? 'Не хватает' : 'Останется'}</th></tr></thead>
  <tbody>${rows.map((r) => html`<tr key=${r.id}><th><span><${Item} id=${r.id} />${ITEMS.get(r.id).name}</span></th><td>${n(r.need)}</td><td>${n(r.have)}</td><td class=${short ? (r.lack ? 'lack' : 'enough') : ''}>${short ? (r.lack ? n(r.lack) : 'Хватает') : n(r.left)}</td></tr>`)}</tbody></table>`;

function Plan({ p, stock, can, dep }) {
  const r = useLate(() => (p.plan.length ? raidPlan(p.plan, stock, can) : null), [dep, JSON.stringify(p.plan)]);
  if (!p.plan.length) return html`<aside class="panel depot-goal"><h2>План рейда</h2><p class="muted">Выбери стены и двери во вкладке <a href="#/raid">«Взрывчатка»</a>. Они сами появятся здесь, и сайт скажет, хватит ли склада.</p></aside>`;
  return html`<aside class="panel depot-goal"><header><h2>План рейда</h2><a class="act" href="#/raid">${ic('plus')}Добавить цели</a></header>
    <ul class="plan-list plan-short">${p.plan.map(([id, k]) => html`<li key=${id}><${Pic} src=${targetOf(id).img} name=${targetOf(id).name} /><span>${targetOf(id).name}</span><${Step} value=${k} label=${targetOf(id).name} onChange=${(v) => p.put(id, v)} /></li>`)}</ul>
    ${r === undefined ? html`<p class="muted">Считаю…</p>` : !r ? html`<p class="notice">Отметь хотя бы одну взрывчатку, которую умеете крафтить.</p>` : html`
      <p class=${`depot-verdict ${r.ok ? 'enough' : 'lack'}`}>${r.ok ? 'Склада хватает' : 'Склада не хватает'}</p>
      ${any(r.take) && html`<h3>Возьми готовое</h3><${Kit} set=${r.take} />`}
      ${any(r.craft) && html`<h3>${r.ok ? 'Скрафти' : 'Осталось скрафтить'}</h3><${Kit} set=${r.craft} />
        ${r.steps.length > 0 && html`<p class="muted">Сначала сделай: ${list(r.steps)}.</p>`}<${Bill} rows=${r.bill} short=${!r.ok} />`}
      <p class="muted">${r.ok ? 'Это набор, на который уйдёт меньше всего серы.' : 'Это набор, до которого добывать меньше всего.'} Все попадания считаем точными, бери запас.</p>`}</aside>`;
}

function Make({ stock, can, dep }) {
  const mix = useLate(() => bestMix(stock, can), [dep]);
  if (!mix) return null;
  return html`<aside class="panel depot-goal"><h2>Что выгоднее скрафтить</h2>
    ${!any(mix.craft) ? html`<p class="muted">Пока ничего. Впиши серу, уголь, металл и остальное, что лежит у клана.</p>` : html`<${Kit} set=${mix.craft} />
      ${mix.steps.length > 0 && html`<p class="muted">Сначала сделай: ${list(mix.steps)}.</p>`}
      <p class="muted">Если пустить в дело весь склад, такой набор даст больше всего урона по камню и металлу.</p>
      <details><summary>Сколько уйдёт и останется</summary><${Bill} rows=${mix.bill} /></details>`}</aside>`;
}

const SHOW = ['door-metal', 'door-garage', 'door-armored', 'wall-stone', 'wall-metal', 'wall-armored'];
function Lists({ stock, can, dep }) {
  const one = useLate(() => new Map(KINDS.map((k) => [k, can.has(k) ? onlyOne(k, stock) : null])), [dep]);
  const [hits, setHits] = useState({});
  // Цели считаем по одной: страница не замирает
  useEffect(() => {
    let t, i = 0;
    const next = () => { const id = SHOW[i]; const v = howMany(id, stock, can); setHits((h) => ({ ...h, [id]: v })); i += 1; if (i < SHOW.length) t = setTimeout(next, 0); };
    t = setTimeout(next, 250);
    return () => clearTimeout(t);
  }, [dep]);
  if (!one || !Object.values(stock).some((x) => x > 0)) return null;
  return html`<div class="depot-lists"><section class="panel"><h2>Можно скрафтить</h2><p class="muted">Если пустить всё на что-то одно</p>
      <ul class="depot-one">${KINDS.map((k) => html`<li key=${k}><${Item} id=${k} /><span>${ITEMS.get(k).name}</span>${stock[k] > 0 && html`<small>и ${n(stock[k])} готовых</small>`}<b class=${one.get(k) ? '' : 'muted'}>${one.get(k) === null ? '–' : n(one.get(k))}</b></li>`)}</ul></section>
    <section class="panel"><h2>Можно пробить</h2><p class="muted">Если бить всем складом во что-то одно</p>
      <ul class="depot-one">${SHOW.map((id) => html`<li key=${id}><${Pic} src=${targetOf(id).img} name=${targetOf(id).name} /><span>${targetOf(id).name}</span><b class=${hits[id] ? '' : 'muted'}>${hits[id] === undefined ? '…' : hits[id] >= 99 ? '99+' : hits[id]}</b></li>`)}</ul></section></div>`;
}

/* Строка в калькуляторе: хватает ли склада на этот план */
export function StockHint({ st, plan }) {
  const { can } = useCan();
  useEffect(() => { store.loadStock().catch(() => {}); }, []);
  const stock = st.stock?.stock;
  const r = useLate(() => (stock && Object.keys(stock).length ? raidPlan(plan, stock, can) : null), [JSON.stringify([stock, plan])]);
  if (!stock || r === undefined) return null;
  const lack = r?.bill.filter((x) => x.lack > 0) || [];
  return html`<div class="plan-stock"><h3>По складу клана</h3>${!r ? html`<p class="muted">Впиши, что есть у клана, и сайт скажет, хватит ли на этот план.</p>`
    : r.ok ? html`<p><b class="enough">Хватает.</b> ${any(r.craft) ? `Скрафти: ${KINDS.filter((k) => r.craft[k]).map((k) => `${ITEMS.get(k).name} ${n(r.craft[k])}`).join(', ')}.` : 'Всё уже готово.'}</p>`
    : html`<p><b class="lack">Не хватает:</b> ${lack.map((x) => `${ITEMS.get(x.id).name.toLowerCase()} ${n(x.lack)}`).join(', ')}.</p>`}<a class="btn" href="#/raid/stock">Открыть склад</a></div>`;
}
