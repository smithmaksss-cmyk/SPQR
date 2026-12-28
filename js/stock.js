import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Confirm } from './ui.js';
import { ago, fmtFull } from './logic.js';
import { Pic, NAV } from './raid.js';
import { GROUPS, ITEMS, KITS, cleanPlan, goalNeed, toCraft, progress, targetOf } from './stock-data.js';

const n = (x) => x.toLocaleString('ru-RU');
const Item = ({ id }) => html`<${Pic} src=${ITEMS.get(id).img} name=${ITEMS.get(id).name} />`;

export function StockPage({ st, isAdmin }) {
  const [edit, setEdit] = useState(null);
  const s = st.stock;
  useEffect(() => {
    store.loadStock().catch(fail);
    const t = setInterval(() => { if (!document.hidden) store.loadStock().catch(() => {}); }, 20_000);
    return () => clearInterval(t);
  }, []);
  return html`<section>
    <${PageHead} title="Рейд" lead="Общий склад клана и чего не хватает до рейда. Клади и бери тут же, видно всем гражданам." nav=${NAV} current="raid/stock" />
    ${!s ? html`<p class="muted">Загрузка…</p>` : html`<div class="depot"><div class="depot-items">
        ${GROUPS.map(([g, list]) => html`<section key=${g}><h2>${g}</h2><div class="tiles">${list.map(([id, name]) => html`<button type="button" key=${id} class=${`tile ${s.stock[id] ? 'tile-has' : ''}`} onClick=${() => setEdit(id)} title="Положить или взять">
          <${Item} id=${id} /><span>${name}</span><b class="depot-n">${n(s.stock[id] || 0)}</b></button>`)}</div></section>`)}
        <section><h2>Кто что клал</h2>${s.log.length ? html`<ul class="depot-log">${s.log.map((l) => html`<li key=${l.id}><time title=${fmtFull(l.at)}>${ago(l.at)}</time><strong>${l.by_name}</strong><span class=${l.delta > 0 ? 'plus' : 'minus'}>${l.delta > 0 ? '+' : '−'}${n(Math.abs(l.delta))}</span><span>${ITEMS.get(l.item)?.name || l.item}</span><span class="muted">стало ${n(l.qty)}</span></li>`)}</ul>` : html`<p class="muted">Пока пусто. Нажми на предмет выше и впиши, сколько положил.</p>`}</section>
      </div><${Goal} s=${s} isAdmin=${isAdmin} /></div>`}
    ${edit && html`<${Change} id=${edit} have=${s.stock[edit] || 0} onClose=${() => setEdit(null)} />`}
  </section>`;
}

function Change({ id, have, onClose }) {
  const [v, setV] = useState('');
  const x = Math.floor(Number(v)) || 0, it = ITEMS.get(id);
  const go = (sign) => attempt(() => store.changeStock(id, sign * x), sign > 0 ? `Положил: ${it.name}, ${n(x)}` : `Взял: ${it.name}, ${n(x)}`).then((ok) => ok && onClose());
  return html`<${Dialog} title=${it.name} onClose=${onClose}><form onSubmit=${(e) => { e.preventDefault(); if (x > 0) go(1); }}>
    <p class="depot-now"><${Item} id=${id} />На складе <b>${n(have)}</b></p>
    <label class="field"><span>Сколько</span><input type="number" inputmode="numeric" min="1" max="10000000" autofocus value=${v} onInput=${(e) => setV(e.target.value)} /></label>
    <div class="actions"><${Busy} class="btn" disabled=${x < 1 || x > have} onClick=${() => go(-1)}>Взять</${Busy}><${Busy} class="btn btn-main" disabled=${x < 1} onClick=${() => go(1)}>Положить</${Busy}></div></form></${Dialog}>`;
}

function Goal({ s, isAdmin }) {
  const g = s.goal, plan = cleanPlan(g.plan);
  if (!plan.length) return html`<aside class="panel depot-goal"><h2>Цель рейда</h2><p class="muted">${isAdmin ? html`Цели пока нет. Собери план во вкладке <a href="#/raid">«Взрывчатка»</a> и нажми «Сделать целью клана».` : 'Цели пока нет. Её ставят админы.'}</p></aside>`;
  const need = goalNeed(plan, g.kit), { miss, lack } = toCraft(need, s.stock), done = progress(need, s.stock), short = lack.filter((x) => x.lack > 0), ready = !Object.values(miss).some((x) => x > 0);
  return html`<aside class="panel depot-goal"><header><h2>${g.title || 'Цель рейда'}</h2>${isAdmin && html`<${Confirm} ask="Убрать" sure="Убрать цель" onYes=${() => attempt(() => store.setGoal('', [], 'cheap'), 'Цель убрана')} />`}</header>
    <p class="depot-done"><b>${done}%</b> ${ready ? 'Всё готово, можно выходить' : short.length ? 'готово по сере' : 'Сырья хватает, осталось скрафтить'}</p><progress value=${done} max="100"></progress>
    <ul class="depot-targets">${plan.map(([id, k]) => html`<li key=${id}><${Pic} src=${targetOf(id).img} name=${targetOf(id).name} /><span>${targetOf(id).name}</span><b>× ${k}</b></li>`)}</ul>
    ${isAdmin ? html`<label class="field"><span>Чем рейдим</span><select value=${g.kit} onChange=${(e) => attempt(() => store.setGoal(g.title, plan, e.target.value))}>${KITS.map(([k, t]) => html`<option key=${k} value=${k}>${t}</option>`)}</select></label>` : html`<p class="muted">${KITS.find(([k]) => k === g.kit)?.[1]}</p>`}
    <h3>Взрывчатка</h3><${Bill} rows=${Object.entries(need).map(([id, x]) => ({ id, need: x, have: Math.min(x, s.stock[id] || 0), lack: miss[id] }))} />
    ${!ready && html`<h3>Чтобы скрафтить остальное</h3><${Bill} rows=${lack} />`}
    <p class="muted">Считаем для обычного сервера, все попадания точные. Бери запас.${g.by_name ? ` Цель поставил ${g.by_name}, ${ago(g.at)}.` : ''}</p></aside>`;
}
const Bill = ({ rows }) => html`<table class="depot-bill"><thead><tr><th></th><th>Нужно</th><th>Есть</th><th>Не хватает</th></tr></thead><tbody>${rows.map((r) => html`<tr key=${r.id}><th><span><${Item} id=${r.id} />${ITEMS.get(r.id).name}</span></th><td>${n(r.need)}</td><td>${n(r.have)}</td><td class=${r.lack ? 'lack' : 'enough'}>${r.lack ? n(r.lack) : 'Хватает'}</td></tr>`)}</tbody></table>`;

/* Кнопка в калькуляторе рейда */
export function MakeGoal({ plan }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  return html`<button class="btn" onClick=${() => setOpen(true)}>Сделать целью клана</button>
    ${open && html`<${Dialog} title="Цель клана" onClose=${() => setOpen(false)}><p>План появится во вкладке «Склад и цель» у всех граждан и заменит прошлую цель. Сайт посчитает, чего не хватает.</p>
      <label class="field"><span>Название</span><input maxlength="80" autofocus placeholder="База у купола" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
      <div class="actions"><button class="btn" onClick=${() => setOpen(false)}>Отмена</button><${Busy} class="btn btn-main" onClick=${async () => { if (await attempt(() => store.setGoal(title.trim(), plan, 'cheap'), 'Цель поставлена')) location.hash = '#/raid/stock'; }}>Поставить цель</${Busy}></div></${Dialog}>`}`;
}
