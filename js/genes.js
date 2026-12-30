import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { PageHead, Cross, toast, ic } from './ui.js';
import { plural } from './logic.js';
import { Pic, Step } from './raid.js';
import { cross, isGenome } from './genes-core.js';

const NAV = [['genes', 'Подбор'], ['genes/check', 'Проверить посадку']];
const seed = (id) => `https://files.facepunch.com/rust/item/${id}_512.png`;
const PLANTS = [['hemp', 'Конопля', 'seed.hemp'], ['pumpkin', 'Тыква', 'seed.pumpkin'], ['corn', 'Кукуруза', 'seed.corn'], ['potato', 'Картофель', 'seed.potato'], ['wheat', 'Пшеница', 'seed.wheat'],
  ['red', 'Красная ягода', 'seed.red.berry'], ['blue', 'Синяя ягода', 'seed.blue.berry'], ['green', 'Зелёная ягода', 'seed.green.berry'], ['yellow', 'Жёлтая ягода', 'seed.yellow.berry'], ['white', 'Белая ягода', 'seed.white.berry']];
const GOALS = [['GGGYYY', 'Рост и урожай поровну'], ['GGYYYY', 'Больше урожая'], ['GGGGYY', 'Быстрее растёт']];
// Те же клавиши при русской раскладке
const KEYS = { П: 'G', Н: 'Y', Р: 'H', Ц: 'W', Ч: 'X', Г: 'G', У: 'Y', Х: 'X' };
const clean = (s) => [...s.toUpperCase()].map((c) => KEYS[c] || c).filter((c) => 'GYHWX'.includes(c)).join('');
const read = () => { try { return JSON.parse(localStorage.getItem('spqr-genes')) || {}; } catch { return {}; } };

export const Genome = ({ g, marks }) => html`<span class="genome" aria-label=${g}>${[...g].map((c, i) => html`<i key=${i} class=${`${'GYH'.includes(c) ? 'good' : 'bad'} ${marks?.[i] || ''}`}>${c}</i>`)}</span>`;

export function GenesPage({ sub }) {
  return sub === 'check' ? html`<${Check} />` : html`<${Breeder} />`;
}

function Breeder() {
  const [saved, setSaved] = useState(read);
  const [draft, setDraft] = useState('');
  const [goal, setGoal] = useState(saved.goal && saved.goal.G + saved.goal.Y + saved.goal.H === 6 ? saved.goal : { G: 3, Y: 3, H: 0 });
  const [state, setState] = useState(null);
  const plant = PLANTS.some(([k]) => k === saved.plant) ? saved.plant : 'hemp';
  const clones = (Array.isArray(saved.lists?.[plant]) ? saved.lists[plant] : []).filter(isGenome);
  const keep = (next) => { setSaved(next); try { localStorage.setItem('spqr-genes', JSON.stringify(next)); } catch { /* без сохранения */ } };
  const setClones = (list) => keep({ ...saved, plant, goal, lists: { ...saved.lists, [plant]: list } });
  const sum = goal.G + goal.Y + goal.H;
  const aim = (g) => { setGoal(g); keep({ ...saved, plant, goal: g }); };
  const type = (raw) => {
    const s = clean(raw), found = s.match(/.{6}/g) || [], rest = s.slice(found.length * 6);
    setDraft(rest);
    if (!found.length) return rest;
    const fresh = [...new Set(found)].filter((g) => !clones.includes(g));
    if (fresh.length < found.length) toast('Такой клон уже есть в списке');
    if (clones.length + fresh.length > 60) toast('Больше 60 клонов не нужно, убери слабые', { error: true });
    else if (fresh.length) setClones([...clones, ...fresh]);
    return rest;
  };
  // Считаем в отдельном потоке, чтобы страница не замирала
  useEffect(() => {
    if (clones.length < 2 || sum !== 6) { setState(null); return undefined; }
    let worker;
    const t = setTimeout(() => {
      setState({ round: 1 });
      worker = new Worker('js/genes-worker.js', { type: 'module' });
      worker.onmessage = (e) => setState(e.data);
      worker.onerror = () => setState({ failed: true });
      worker.postMessage({ clones, goal });
    }, 300);
    return () => { clearTimeout(t); worker?.terminate(); };
  }, [plant, clones.join(), goal.G, goal.Y, goal.H]);
  const word = 'G'.repeat(goal.G) + 'Y'.repeat(goal.Y) + 'H'.repeat(goal.H);
  return html`<section>
    <${PageHead} title="Селекционер" lead="Введи гены своих клонов, и сайт подскажет, что рядом с чем посадить." nav=${NAV} current="genes" />
    <div class="plants" role="group" aria-label="Растение">${PLANTS.map(([k, name, id]) => html`<button type="button" key=${k} class="tile" aria-pressed=${k === plant} onClick=${() => { setDraft(''); keep({ ...saved, plant: k }); }}><${Pic} src=${seed(id)} name=${name} /><span>${name}</span></button>`)}</div>
    <div class="genes">
      <div class="panel genes-in"><h2>Мои клоны${clones.length > 0 && html` <span class="head-count">${clones.length}</span>`}</h2>
        <label class="field"><span>Гены, шесть букв</span><input value=${draft} autocomplete="off" spellcheck="false" placeholder="Например, GGYXHW" onInput=${(e) => { e.target.value = type(e.target.value); }} />
          <small>После шестой буквы клон добавится сам. Русская раскладка тоже подходит, можно вставить сразу список.</small></label>
        <div class="keys" role="group" aria-label="Ввести ген">${[...'GYHWX'].map((c) => html`<button type="button" key=${c} class=${'GYH'.includes(c) ? 'good' : 'bad'} onClick=${() => type(draft + c)}>${c}</button>`)}<button type="button" class="act act-icon" title="Стереть букву" aria-label="Стереть букву" disabled=${!draft} onClick=${() => setDraft(draft.slice(0, -1))}>${ic('left')}</button></div>
        ${clones.length > 0 && html`<ul class="clones">${clones.map((g) => html`<li key=${g}><${Genome} g=${g} /><button class="icon-btn" aria-label=${`Убрать ${g}`} onClick=${() => setClones(clones.filter((x) => x !== g))}><${Cross} /></button></li>`)}</ul>
          <button class="act" onClick=${() => { const old = saved; setClones([]); toast('Список очищен', { undo: () => keep(old) }); }}>${ic('x')}Очистить список</button>`}
        <dl class="legend"><div><dt><${Genome} g="G" /></dt><dd>растёт быстрее</dd></div><div><dt><${Genome} g="Y" /></dt><dd>больше урожая</dd></div><div><dt><${Genome} g="H" /></dt><dd>выносливее</dd></div><div><dt><${Genome} g="W" /></dt><dd>пьёт больше воды</dd></div><div><dt><${Genome} g="X" /></dt><dd>пустой</dd></div></dl>
        <p class="muted">Список хранится в этом браузере.</p>
      </div>
      <div class="genes-out">
        <div class="panel goal"><h2>Что хочу получить</h2>
          <div class="goal-row"><div class="segments" role="group" aria-label="Готовые цели">${GOALS.map(([g, hint]) => html`<button type="button" key=${g} title=${hint} aria-pressed=${g === word} onClick=${() => aim({ G: g.split('G').length - 1, Y: g.split('Y').length - 1, H: 0 })}>${g}</button>`)}</div>
            <div class="goal-own">${['G', 'Y', 'H'].map((c) => html`<span key=${c}><${Genome} g=${c} /><${Step} value=${goal[c]} max=${6} label=${`ген ${c}`} onChange=${(v) => aim({ ...goal, [c]: v })} /></span>`)}</div></div>
          <p class="muted">${sum === 6 ? 'Порядок букв не важен, важно только количество.' : `Всего должно быть 6 генов, сейчас ${sum}.`}</p></div>
        ${sum === 6 && html`<${Answer} state=${state} clones=${clones} />`}
      </div>
    </div>
    <${HowTo} />
  </section>`;
}

function Answer({ state, clones }) {
  const [pick, setPick] = useState(0);
  useEffect(() => { setPick(0); }, [state]);
  if (clones.length < 2) return html`<p class="notice">Добавь хотя бы два клона. Чем их больше, тем короче путь.</p>`;
  if (state?.failed) return html`<p class="notice">Расчёт не запустился. Обнови страницу.</p>`;
  if (!state?.done) return html`<p class="muted" role="status">${state?.round > 1 ? `Считаю, поколение ${state.round} из 3…` : 'Считаю…'}</p>`;
  const { ready, reach, plans, quick } = state.done;
  if (ready.length) return html`<div class="panel done"><h2>Уже есть</h2><${Genome} g=${ready[0]} /><p>Такой клон у тебя в списке. Размножай его, скрещивать ничего не нужно.</p></div>`;
  if (!plans.length) return html`<p class="notice">Из этих клонов лучше уже не выйдет: сейчас совпадает ${reach} из 6. Нужны новые семена, в первую очередь с зелёными генами на разных местах.</p>`;
  const list = [...plans.map((p, i) => [`Вариант ${i + 1}`, p]), ...(quick ? [['Быстрый, хуже', quick]] : [])];
  const plan = (list[pick] || list[0])[1];
  return html`<div class="answer"><header><div><h2>${reach === 6 ? 'Нашёл' : `Ближе всего: ${reach} из 6`}</h2>
        <p class="muted">${plan.steps.length === 1 ? 'Одна посадка.' : `${plan.steps.length} ${plural(plan.steps.length, 'посадка', 'посадки', 'посадок')} по очереди.`}${reach < 6 ? ' До цели не хватает генов, добавь ещё клонов.' : ''}</p></div>
      ${list.length > 1 && html`<div class="segments" role="group" aria-label="Варианты">${list.map(([label, p], i) => html`<button type="button" key=${label} aria-pressed=${i === pick} onClick=${() => setPick(i)}>${label}</button>`)}</div>`}</header>
    <ol class="steps">${plan.steps.map((s, i) => html`<${Planting} key=${`${pick}-${i}`} s=${s} i=${i} many=${plan.steps.length > 1} made=${plan.steps.slice(0, i).map((x) => x.genome)} last=${i === plan.steps.length - 1} />`)}</ol></div>`;
}

const SPOTS = [0, 1, 2, 3, 5, 6, 7, 8];
function Planting({ s, i, many, made, last }) {
  const from = (g) => { const k = made.indexOf(g); return k < 0 ? '' : `из шага ${k + 1}`; };
  const groups = [...new Set(s.donors)].map((g) => [g, s.donors.filter((d) => d === g).length]);
  const cells = Array(9).fill(null);
  s.donors.forEach((d, k) => { cells[SPOTS[k]] = [d, k + 1]; });
  return html`<li class="panel step"><header><h3>${many ? `Шаг ${i + 1}. ` : ''}${last ? 'Получится' : 'Вывести'}</h3><${Genome} g=${s.genome} />${!last && s.copies > 1 && html`<span class="muted">понадобится ${s.copies} шт.</span>`}</header>
    <div class="step-in"><div class="planter">${cells.map((c, k) => (k === 4
      ? html`<div key="mid" class="mid"><b>В центр</b>${s.center ? html`<${Genome} g=${s.center} />` : html`<span>любой клон этого растения</span>`}</div>`
      : html`<div key=${k} class=${c ? '' : 'empty'}>${c ? html`<b>${c[1]}</b><${Genome} g=${c[0]} />` : 'пусто'}</div>`))}</div>
      <div class="step-text"><p><b>Вокруг посади:</b></p><ul>${groups.map(([g, k]) => html`<li key=${g}><span>${k} ×</span><${Genome} g=${g} />${from(g) && html`<small>${from(g)}</small>`}</li>`)}</ul>
        ${s.center && html`<p><b>В центр:</b> <${Genome} g=${s.center} />${from(s.center) && html` <small>${from(s.center)}</small>`}</p>`}
        ${s.ties ? html`<p class="notice">Порядок посадки важен: сажай соседей строго по номерам. ${s.ties === 1 ? 'На одном месте' : `На ${s.ties} местах`} гены набирают поровну, и побеждает посаженный раньше.</p>`
          : html`<p class="muted">Соседей можно сажать в любом порядке.</p>`}</div></div></li>`;
}

function Check() {
  const [center, setCenter] = useState('');
  const [near, setNear] = useState(Array(8).fill(''));
  const list = near.filter(isGenome), ok = isGenome(center) && list.length > 0;
  const res = ok && cross(center, list), out = res && res.map((x) => x.gene).join('');
  const box = (value, set, label) => html`<label class=${label === 'Центр' ? 'mid' : ''}><b>${label}</b><input value=${value} aria-label=${label} placeholder="GGYYHX" autocomplete="off" spellcheck="false" maxlength="12" onInput=${(e) => { const v = clean(e.target.value).slice(0, 6); e.target.value = v; set(v); }} /></label>`;
  const cell = (k) => box(near[k], (v) => setNear(near.map((x, j) => (j === k ? v : x))), String(k + 1));
  return html`<section>
    <${PageHead} title="Селекционер" lead="Впиши, что уже стоит в грядке, и увидишь, чем станет растение в центре." nav=${NAV} current="genes/check" />
    <div class="crossing"><div class="planter planter-in">${[0, 1, 2, 3].map(cell)}${box(center, setCenter, 'Центр')}${[4, 5, 6, 7].map(cell)}</div>
      <div class="panel"><h2>Результат</h2>${ok ? html`<p class="turn"><${Genome} g=${center} /><span>станет</span><${Genome} g=${out} marks=${res.map((x) => (x.changed ? 'new' : ''))} /></p>
          <p class="muted">${out === center ? 'Гены не изменятся.' : 'Обведены гены, которые поменяются.'}${res.some((x) => x.tie) ? ' На спорных местах гены набрали поровну, поэтому результат верен только при посадке соседей по номерам.' : ''}</p>`
        : html`<p class="muted">Заполни центр и хотя бы одного соседа. Номер соседа означает, каким по счёту его посадили, пустые клетки не считаются.</p>`}</div></div>
    <${HowTo} />
  </section>`;
}

function HowTo() {
  return html`<div class="howto"><h2>Как сажать</h2><ol>
    <li><b>Большая грядка, растения одного вида.</b> Центр скрещивается со всеми восемью соседями, угол только с тремя.</li>
    <li><b>Сначала посади центр.</b> Соседей сажай примерно через 16 минут, а если у центра три гена G, то через 9. Так центр скрестится первым, пока у соседей ещё свои гены.</li>
    <li><b>Дождись стадии скрещивания.</b> Она наступает примерно через 21 минуту при хороших условиях и бывает один раз. Затем проверь гены и сними клоны.</li></ol>
    <p class="muted">У красных генов W и X вес 1, у зелёных G, Y и H вес 0,6. Ген меняется, только если сумма соседей больше его веса: два одинаковых зелёных перебивают один красный. При равной сумме решает порядок посадки. Это правило действует с марта 2026 года и взято из разбора кода игры, сами мы его на сервере пока не проверяли.</p></div>`;
}
