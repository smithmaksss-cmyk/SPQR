import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, fail, toast, Dialog, copy, ic } from './ui.js';
import { plural, steamName } from './logic.js';

/* Как попасть в топ Dota 2: три шага с картинками и проверка одной кнопкой */
const TEXT = 'Как попасть в топ Dota 2 на сайте клана:\n1. Запусти Dota 2 на компьютере и нажми шестерёнку слева вверху.\n2. Открой вкладку «Настройки».\n3. Найди раздел «Сообщество» и поставь галочку «Общедоступная история матчей».\n4. На сайте открой «Топ», потом «Dota 2» и нажми «Готово, найди мои матчи».\nНовый матч играть не нужно, старые подтянутся сами.';
const WAIT = 20;
const HIDE = 'spqr-dota';
const Hand = () => html`<svg class="dg-hand" viewBox="0 0 24 24" width="30" height="30"><path d="M5 2.500v16l4.200-3.800 2.800 6.300 3-1.300-2.800-6.200H18z" fill="#fff" stroke="#121419" stroke-width="1.600" stroke-linejoin="round" /></svg>`;
const Bars = ({ list }) => list.map((w, i) => html`<i class="dg-bar" key=${i} style=${{ width: `${w}%` }}></i>`);

// Меню Dota 2 нарисовано условно: важно, куда нажать
const Gear = () => html`<div class="dg-pic dg-top" aria-hidden="true"><div><span class="dg-hit"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linejoin="round"><path d="M10.2 4.8L10.3 1.9L13.7 1.9L13.8 4.8L15.8 5.7L17.9 3.7L20.3 6.1L18.3 8.2L19.2 10.2L22.1 10.3L22.1 13.7L19.2 13.8L18.3 15.8L20.3 17.9L17.9 20.3L15.8 18.3L13.8 19.2L13.7 22.1L10.3 22.1L10.2 19.2L8.2 18.3L6.1 20.3L3.7 17.9L5.7 15.8L4.8 13.8L1.9 13.7L1.9 10.3L4.8 10.2L5.7 8.2L3.7 6.1L6.1 3.7L8.2 5.7z" /><circle cx="12" cy="12" r="3.200" /></svg><${Hand} /></span><${Bars} list=${[14, 14, 14]} /></div></div>`;
const Tabs = () => html`<div class="dg-pic dg-tabs" aria-hidden="true"><div><span>Управление</span><span class="dg-hit">Настройки<${Hand} /></span><span>Звук</span></div><${Bars} list=${[70, 52, 62]} /></div>`;
const Tick = () => html`<div class="dg-pic dg-tick" aria-hidden="true"><b>Сообщество</b><${Bars} list=${[58]} /><span class="dg-hit"><svg viewBox="0 0 20 20" width="20" height="20"><rect x="1" y="1" width="18" height="18" rx="2" fill="#f0b63c" /><path d="M5 10.500l3.500 3.500L15 6.500" fill="none" stroke="#121419" stroke-width="2.600" /></svg>Общедоступная история матчей<${Hand} /></span></div>`;

const Steps = () => html`<ol class="dg-steps">
  <li><${Gear} /><h3><b>1</b>Нажми шестерёнку</h3><p>Запусти Dota 2 на компьютере. Шестерёнка в самом углу, слева вверху.</p></li>
  <li><${Tabs} /><h3><b>2</b>Открой «Настройки»</h3><p>Это вкладка вверху открывшегося окна.</p></li>
  <li><${Tick} /><h3><b>3</b>Поставь галочку</h3><p>В разделе «Сообщество» найди «Общедоступная история матчей» и включи.</p></li></ol>`;

/* Кнопка проверки. own: мои аккаунты Steam на сайте, пустой список: Steam ещё не привязан */
function Check({ own, onFound, children }) {
  const [left, setLeft] = useState(null);
  const [none, setNone] = useState(false);
  const busy = left != null, names = own.map(steamName).join(' или ');
  useEffect(() => { if (!busy) return; const t = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000); return () => clearInterval(t); }, [busy]);
  const check = async () => {
    setNone(false); setLeft(WAIT);
    try {
      const n = await store.checkDota();
      if (n) { toast(`Готово, ты в топе. Нашли ${n.toLocaleString('ru-RU')} ${plural(n, 'матч', 'матча', 'матчей')}`); onFound?.(); return; }
      setNone(true);
    } catch (e) { fail(e); }
    setLeft(null);
  };
  return html`<div class="dg-foot">${own.length ? html`<button type="button" class="btn btn-main dg-go" disabled=${busy} onClick=${check}>${busy ? 'Ищем твои матчи…' : none ? 'Проверить ещё раз' : 'Готово, найди мои матчи'}</button>
        ${busy ? html`<div class="dg-wait" role="status"><i style=${{ width: `${100 - (100 * left) / WAIT}%` }}></i><span>${left ? `Осталось примерно ${left} с, не закрывай страницу` : 'Ещё чуть-чуть'}</span></div>`
          : html`<p>Новый матч играть не нужно, старые подтянутся сами. Галочку ставь на этом Steam: <b>${names}</b></p>`}`
      : html`<a class="btn btn-main dg-go" href="#/me">Сначала привяжи Steam</a><p>Без него сайт не знает, чьи матчи искать.</p>`}
      ${!busy && children}</div>
    ${none && !busy && html`<div class="dg-fail" role="status"><h3>Матчи пока не нашлись. Проверь по порядку</h3><ol><li>Галочка «Общедоступная история матчей» точно стоит.</li><li>Dota запущена с того же Steam: ${names}.</li><li>Всё так? Подожди час и нажми «Проверить ещё раз». Иногда данные приходят не сразу.</li></ol></div>`}`;
}

/* Окно по кнопке в шапке. out: меня в топе ещё нет, тогда проверка прямо здесь */
export function DotaHelp({ own, out, onClose }) {
  return html`<${Dialog} title="Как попасть в топ Dota 2" onClose=${onClose} wide><div class="dg dg-in"><${Steps} />
    ${out ? html`<${Check} own=${own} onFound=${onClose} />` : html`<p>Дальше на странице «Топ», «Dota 2» нажать «Готово, найди мои матчи». Новый матч играть не нужно, старые подтянутся сами.</p>`}</div>
    <div class="actions"><button type="button" class="btn" onClick=${() => copy(TEXT, 'Инструкция скопирована')}>Скопировать текстом</button><button type="button" class=${`btn ${out ? '' : 'btn-main'}`} onClick=${onClose}>${out ? 'Закрыть' : 'Понятно'}</button></div></${Dialog}>`;
}

/* Подсказка на странице. Пропадает насовсем, когда матчи нашлись или человек не играет */
export function DotaGuide({ own }) {
  const [off, setOff] = useState(() => { try { return localStorage.getItem(HIDE) === '1'; } catch { return false; } });
  if (off) return null;
  const hide = () => { setOff(true); try { localStorage.setItem(HIDE, '1'); } catch { /* не запомнится, и ладно */ } };
  return html`<section class="dg panel"><header><h2>Тебя тут нет. Исправим за минуту</h2><p>Dota прячет твои матчи от сайта. Включи одну галочку, и вся статистика появится.</p></header>
    <${Steps} /><${Check} own=${own}><button type="button" class="act act-dim" onClick=${hide}>${ic('x')}Не играю в Dota</button></${Check}></section>`;
}
