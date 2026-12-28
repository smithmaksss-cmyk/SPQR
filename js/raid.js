import { html, useState } from '../vendor/preact-htm.js';
import { PageHead, Cross } from './ui.js';
import { plural } from './logic.js';
import { StockPage, MakeGoal } from './stock.js';
import { CHECKED, TARGETS, targetOf, BOOMS, boomCount, cheapest, planCost, planWith, melee, ECO_IMG, RES } from './raid-data.js';

const n = (x) => x.toLocaleString('ru-RU');
export const NAV = [['raid', 'Взрывчатка'], ['raid/eco', 'Экорейд'], ['raid/stock', 'Склад и цель']];
const GROUPS = [...new Set(TARGETS.map((t) => t.group))];
const load = () => {
  try {
    const p = JSON.parse(localStorage.getItem('spqr-raid'));
    return Array.isArray(p) ? p.filter(([id, k]) => targetOf(id) && k > 0 && k < 1000) : [];
  } catch { return []; }
};
const time = (s) => {
  const r = Math.round(s);
  return r < 60 ? `${Math.max(1, r)} сек` : r < 3600 ? `${Math.floor(r / 60)} мин${r < 600 && r % 60 ? ` ${r % 60} сек` : ''}` : `${Math.floor(r / 3600)} ч ${Math.round((r % 3600) / 60)} мин`;
};

/* Картинка предмета. Если она не загрузилась, остаётся первая буква */
export function Pic({ src, name }) {
  const [broken, setBroken] = useState(false);
  return html`<span class="ico" aria-hidden="true">${broken ? name[0] : html`<img src=${src} alt="" loading="lazy" decoding="async" onError=${() => setBroken(true)} />`}</span>`;
}

export function Step({ value, onChange, min = 0, max = 99, label }) {
  return html`<span class="stepper"><button type="button" aria-label=${`Меньше: ${label}`} disabled=${value <= min} onClick=${() => onChange(value - 1)}>−</button>
    <b aria-live="polite">${value}</b><button type="button" aria-label=${`Больше: ${label}`} disabled=${value >= max} onClick=${() => onChange(value + 1)}>+</button></span>`;
}

const Foot = () => html`<p class="muted raid-foot">Цифры для обычного сервера, цель целая, все попадания точные. Проверено ${CHECKED}. Картинки предметов принадлежат Facepunch Studios, сайт неофициальный.</p>`;

export function RaidPage({ st, sub, isAdmin }) {
  return sub === 'eco' ? html`<${Eco} />` : sub === 'stock' ? html`<${StockPage} st=${st} isAdmin=${isAdmin} />` : html`<${Boom} isAdmin=${isAdmin} />`;
}

function Boom({ isAdmin }) {
  const [plan, setPlan] = useState(load);
  const save = (p) => { setPlan(p); try { localStorage.setItem('spqr-raid', JSON.stringify(p)); } catch { /* без сохранения */ } };
  const count = (id) => plan.find(([x]) => x === id)?.[1] || 0;
  const put = (id, k) => save(k < 1 ? plan.filter(([x]) => x !== id) : plan.some(([x]) => x === id) ? plan.map((r) => (r[0] === id ? [id, k] : r)) : [...plan, [id, k]]);
  return html`<section>
    <${PageHead} title="Рейд" lead="Сколько взрывчатки и серы нужно. Нажимай на цели слева." nav=${NAV} current="raid" />
    <div class="raid">
      <div class="raid-targets">${GROUPS.map((g) => html`<section key=${g}><h2>${g}</h2><div class="tiles">
        ${TARGETS.filter((t) => t.group === g).map((t) => html`<button type="button" key=${t.id} class=${`tile ${count(t.id) ? 'tile-on' : ''}`} disabled=${count(t.id) >= 99} onClick=${() => put(t.id, count(t.id) + 1)}>
          <${Pic} src=${t.img} name=${t.name} /><span>${t.name}</span><small>${n(t.hp)} HP</small>${count(t.id) > 0 && html`<b class="tile-n">${count(t.id)}</b>`}</button>`)}</div></section>`)}</div>
      <aside class="panel raid-plan"><header><h2>План рейда</h2>${plan.length > 0 && html`<button class="link" onClick=${() => save([])}>Очистить</button>`}</header>
        ${plan.length ? html`<ul class="plan-list">${plan.map(([id, k]) => html`<li key=${id}><${Pic} src=${targetOf(id).img} name=${targetOf(id).name} /><span>${targetOf(id).name}</span>
              <${Step} value=${k} label=${targetOf(id).name} onChange=${(v) => put(id, v)} />
              <button class="icon-btn" aria-label=${`Убрать: ${targetOf(id).name}`} onClick=${() => put(id, 0)}><${Cross} /></button></li>`)}</ul>
            <${Result} plan=${plan} />${isAdmin && html`<${MakeGoal} plan=${plan} />`}`
          : html`<p class="muted">Нажми на стену, дверь или шкаф. Каждое нажатие добавляет одну штуку.</p>`}
      </aside>
    </div>
    <h2 class="raid-h">Сколько нужно на одну цель</h2>
    <div class="panel list-panel raid-table"><table><thead><tr><th>Цель</th>${BOOMS.map((b) => html`<th key=${b.id}><${Pic} src=${b.img} name=${b.name} />${b.many}</th>`)}<th>Дешевле всего</th></tr></thead>
      <tbody>${TARGETS.map((t) => { const c = cheapest(t); return html`<tr key=${t.id}><th><${Pic} src=${t.img} name=${t.name} />${t.name}</th>${BOOMS.map((b) => html`<td key=${b.id}>${n(boomCount(t, b))}</td>`)}
        <td class="best"><b>${n(c.sulfur)} серы</b><small>${c.parts.map(([b, k]) => `${b.name} × ${k}`).join(' + ')}</small></td></tr>`; })}</tbody></table></div>
    <p class="muted">Полы, потолки и фундаменты считаются как стена того же материала, двойные двери как одинарные, ворота как забор. Патроны посчитаны для стрельбы ближе 20 метров. Сатчель в 20% случаев гаснет, бобовка в 15%, поэтому бери запас.</p>
    <${Foot} />
  </section>`;
}

function Result({ plan }) {
  const best = planCost(plan);
  return html`<div class="plan-best"><h3>Самый дешёвый набор</h3>
      <div class="kit">${best.parts.map(([b, k]) => html`<div key=${b.id} class="kit-item"><${Pic} src=${b.img} name=${b.name} /><b>${n(k)}</b><small>${k === 1 ? b.name : b.many}</small></div>`)}</div>
      <dl class="raw"><div><dt><${Pic} src=${RES.sulfur} name="Сера" />Сера вместе с порохом</dt><dd>${n(best.sulfur)}</dd></div>
        <div><dt><${Pic} src=${RES.powder} name="Порох" />Порох</dt><dd>${n(best.powder)}</dd></div>
        <div><dt><${Pic} src=${RES.coal} name="Уголь" />Уголь</dt><dd>${n(best.coal)}</dd></div></dl></div>
    <div class="plan-only"><h3>Если брать что-то одно</h3><ul>${BOOMS.map((b) => { const k = planWith(plan, b); return html`<li key=${b.id}><${Pic} src=${b.img} name=${b.name} /><span>${b.many}</span><b>${n(k)}</b><small>${n(k * b.sulfur)} серы</small></li>`; })}</ul></div>`;
}

const SIDES = { 'wall-wood': 'soft-wood', 'wall-stone': 'soft-stone', 'wall-metal': 'soft-metal', 'wall-armored': 'soft-armored' };
const ECO = TARGETS.filter((t) => !['glass', 'bars-metal', 'hatch'].includes(t.id));

function Eco() {
  const [id, setId] = useState('wall-stone');
  const [k, setK] = useState(1);
  const t = targetOf(id);
  const all = melee(t, k), fast = all.filter((x) => x.time <= 1800 * k), slow = all.length - fast.length;
  const by = t.soft && html`<div class="sides"><figure><img src=${t.img} alt="" /><figcaption><b>Наружная сторона</b>Инструменты почти не берут, в 10 раз слабее</figcaption></figure>
    <figure class="soft"><img src=${`img/raid/${SIDES[t.id]}.svg`} alt="" /><figcaption><b>Мягкая сторона</b>Бей сюда, обычно она смотрит внутрь базы</figcaption></figure></div>`;
  return html`<section>
    <${PageHead} title="Рейд" lead="Как пробить без взрывчатки: инструментом, огнём, тараном." nav=${NAV} current="raid/eco" />
    <div class="tiles eco-tiles" role="group" aria-label="Цель">${ECO.map((x) => html`<button type="button" key=${x.id} class="tile" aria-pressed=${x.id === id} onClick=${() => setId(x.id)}><${Pic} src=${x.img} name=${x.name} /><span>${x.name}</span></button>`)}</div>
    <div class="eco-head"><h2>${t.name}, ${n(t.hp)} HP</h2><span>Сколько штук <${Step} value=${k} min=${1} label=${t.name} onChange=${setK} /></span></div>
    ${by}
    ${t.molotov && html`<${Fire} t=${t} k=${k} />`}
    <h3 class="eco-h">${t.soft ? 'Инструментом с мягкой стороны' : 'Инструментом'}</h3>
    ${fast.length ? html`<ul class="ways">${fast.map(({ tool, hits, count, time: s }) => html`<li key=${tool.id}><${Pic} src=${tool.img} name=${tool.name} /><div><b>${tool.name} × ${n(count)}</b>
        <span>${time(s)}, ${n(hits)} ${plural(hits, 'удар', 'удара', 'ударов')}</span>
        <small>${typeof tool.cost === 'string' ? tool.cost : tool.cost.map(([r, q]) => `${r} ${n(q * count)}`).join(', ')}</small></div></li>`)}</ul>`
      : html`<p class="notice">Инструментом эту цель не взять за разумное время${all[0] ? `. Быстрее всего ${all[0].tool.name.toLowerCase()}: ${n(all[0].count)} шт. и ${time(all[0].time)}` : ''}. Возьми взрывчатку.</p>`}
    ${fast.length > 0 && slow > 0 && html`<p class="muted">Ещё ${slow} ${plural(slow, 'инструмент не показан', 'инструмента не показаны', 'инструментов не показаны')}: дольше получаса на одну цель.</p>`}
    ${!t.molotov && html`<${Fire} t=${t} k=${k} />`}
    <p class="muted">Время без пауз и смены инструмента. Если чинить на верстаке, инструментов нужно меньше. Несколько человек бьют быстрее во столько же раз.</p>
    <${Foot} />
  </section>`;
}

function Fire({ t, k }) {
  const mul = (v) => String(v).replace(/\d+/g, (x) => n(x * k));
  const rows = [];
  if (t.molotov) {
    const [ideal, real, s] = t.molotov;
    rows.push(['molotov', `Молотов × ${mul(real || ideal)}`, real ? `Около ${time(s * k)} по проверке на сервере` : 'Это минимум, на деле бери вдвое больше', `На один молотов 50 топлива и 10 ткани${real ? `. Если всё пламя попало, хватит ${n(ideal * k)}` : ''}`]);
  }
  if (t.rocket) rows.push(['rocket', `Зажигательная ракета × ${mul(t.rocket[0])}`, `Около ${time(t.rocket[1] * k)}`, '300 серы за штуку']);
  if (t.flame) rows.push(['flame', 'Огнемёт', `От ${n(t.flame[0] * k)} до ${n(t.flame[1] * k)} топлива`, 'Источники расходятся: меньшее число учитывает догорание на земле']);
  if (t.arrows) rows.push(['arrows', `Огненные стрелы × ${n(t.arrows * k)}`, 'Долго, зато хватает лука', 'По данным одного источника']);
  if (t.shells) rows.push(['shells', `Самодельные патроны × ${n(t.shells * k)}`, `${n(t.shells * 5 * k)} серы`, `${t.soft ? 'С мягкой стороны, в упор' : 'В упор'}. По данным одного источника`]);
  if (t.ram) rows.push(['ram', 'Таран', `${n(t.ram[0] * k)} ${plural(t.ram[0] * k, 'удар', 'удара', 'ударов')}${t.ram[1] ? `, около ${time(t.ram[1] * k)}` : ''}`, `Наконечников: ${Math.ceil((t.ram[0] * k) / 9)}, одного хватает на 9 ударов`]);
  if (!rows.length) return null;
  return html`<h3 class="eco-h">${t.molotov ? 'Огонь, таран, дробовик' : 'Таран и дробовик'}</h3><ul class="ways">${rows.map(([img, name, main, note]) => html`<li key=${img}><${Pic} src=${ECO_IMG[img]} name=${name} /><div><b>${name}</b><span>${main}</span><small>${note}</small></div></li>`)}</ul>`;
}
