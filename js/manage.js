import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, Busy, ic } from './ui.js';
import { plural, people, fmtMsk } from './logic.js';

/* «Управление»: один список разделов вместо трёх рядов вкладок. Адреса страниц прежние, старые закладки работают */
// [адрес, название, зачем, только владелец]
export const SECTIONS = [
  ['Сборы и задачи', [['board', 'Доска задач', 'Что делаем для клана и кто за что взялся'], ['meets', 'Сборы', 'Назначить, изменить, отменить, отметить явку'], ['meets/came', 'Явка', 'Кто ходит, а кто только обещает']]],
  ['Сообщения', [['meets/send', 'Написать', 'Сообщение от бота в чаты или лично'], ['meets/log', 'Отправленные', 'Что дошло, что убрать у людей']]],
  ['Люди', [['settings', 'Доступ', 'Кто входил на сайт, привязки, права, карточки'], ['settings/applications', 'Заявки', 'Кто хочет в клан', true], ['settings/usage', 'Статистика', 'Посещения и последний раз в сети']]],
  ['Чаты Telegram', [['telegram', 'Кто в чатах', 'Все люди в чатах, исключить лишних'], ['telegram/main', 'Гражданство', 'Кого убрать и кого позвать в чат'], ['telegram/gone', 'Исключённые', 'Кому закрыт вход'], ['telegram/bot', 'Бот', 'Подключение и ссылки на сайт', true]]],
  ['Сайт', [['settings/home', 'Главная страница', 'Рассказ о клане, новости, каналы'], ['settings/chats', 'Чаты Discord', 'Какие чаты видны на сайте и кому', true], ['settings/status', 'Статусы', 'Роли гражданина, резерва и рекрута'], ['settings/ranks', 'Ранги и права', 'Какая роль Discord что открывает'], ['settings/upkeep', 'Надбавка', 'Правила расчёта в Топе']]],
];
const PIC = { board: 'board', meets: 'meets', 'meets/came': 'done', 'meets/send': 'telegram', 'meets/log': 'chronicle', settings: 'auth', 'settings/applications': 'tickets', 'settings/usage': 'chart', telegram: 'players', 'telegram/main': 'me', 'telegram/gone': 'out', 'telegram/bot': 'bot', 'settings/home': 'home', 'settings/chats': 'discord', 'settings/status': 'hq', 'settings/ranks': 'shield', 'settings/upkeep': 'plus' };
const SAME = { 'meets/new': 'meets', 'meets/edit': 'meets', 'meets/call': 'meets', 'meets/past': 'meets' };
const pathOf = (route) => { const two = route.slice(0, 2).join('/'); return SAME[two] || (SECTIONS.some(([, l]) => l.some(([k]) => k === two)) ? two : route[0]); };
export const manageBadges = (st, waiting, meets) => ({ meets, settings: waiting - (st.applications || []).filter((a) => a.status === 'new').length, 'settings/applications': (st.applications || []).filter((a) => a.status === 'new').length, 'telegram/main': st.tgTodo || 0 });

export function ManageNav({ route, isOwner, badges }) {
  const now = route[0] === 'manage' ? 'manage' : pathOf(route);
  const groups = SECTIONS.map(([t, l]) => [t, l.filter(([, , , own]) => !own || isOwner)]);
  const mark = (k) => badges[k] > 0 && html`<span class="badge" title="Ждут решения">${badges[k]}</span>`;
  return html`<nav class="desk-nav" aria-label="Разделы управления"><a class="desk-home" href="#/manage" aria-current=${now === 'manage' ? 'page' : null}>Обзор</a>
      ${groups.map(([t, l]) => html`<div key=${t}><h2>${t}</h2>${l.map(([k, label]) => html`<a key=${k} href=${`#/${k}`} aria-current=${k === now ? 'page' : null}>${label}${mark(k)}</a>`)}</div>`)}</nav>
    <label class="desk-pick"><span>Раздел</span><select value=${now} onChange=${(e) => { location.hash = `#/${e.target.value}`; }}><option value="manage">Обзор</option>
      ${groups.map(([t, l]) => html`<optgroup key=${t} label=${t}>${l.map(([k, label]) => html`<option key=${k} value=${k}>${label}${badges[k] > 0 ? ` (${badges[k]})` : ''}</option>`)}</optgroup>`)}</select></label>`;
}

/* Обзор: что ждёт решения, ближайший сбор и все разделы с пояснением */
export function ManagePage({ st, isOwner, badges }) {
  useEffect(() => { store.loadMeets().catch(() => {}); store.loadTodo(); }, []);
  const list = st.meets?.list || [], next = list.find((m) => !m.canceled_at && Date.parse(m.starts_at) > Date.now());
  const unmarked = list.filter((m) => !m.canceled_at && !m.came?.length && Date.parse(m.starts_at) < Date.now() && Date.parse(m.starts_at) > Date.now() - 7 * 864e5);
  const n = (k) => badges[k] || 0, yes = next?.answers.filter((a) => a.answer === 'yes').length;
  const todo = [
    n('settings/applications') && ['settings/applications', `${n('settings/applications')} ${plural(n('settings/applications'), 'новая заявка', 'новые заявки', 'новых заявок')} в клан`, 'Рассмотреть'],
    n('settings') && ['settings', `${people(n('settings'))} ${plural(n('settings'), 'ждёт', 'ждут', 'ждут')} доступа к базе`, 'Открыть доступ'],
    n('telegram/main') && ['telegram/main', `Чат Telegram: ${people(n('telegram/main'))} убрать или позвать`, 'Разобрать'],
    unmarked.length > 0 && ['meets/past', `Явка не отмечена: ${unmarked.map((m) => m.title).slice(0, 3).join(', ')}`, 'Отметить'],
  ].filter(Boolean);
  return html`<section class="manage"><header class="desk-head"><h1>Обзор</h1></header>
    <div class="manage-top"><section class="panel"><h2>Ждёт тебя</h2>${todo.length ? html`<ul class="todo">${todo.map(([k, t, act]) => html`<li key=${k}><span>${t}</span><a class="btn" href=${`#/${k}`}>${act}</a></li>`)}</ul>` : html`<p class="muted">Всё разобрано.</p>`}</section>
      <section class="panel"><h2>Ближайший сбор</h2>${next ? html`<p class="next-meet"><a href="#/meets">${next.title}</a><span class="muted">${fmtMsk(next.starts_at)}</span><span>Будут: ${yes}, не ответили из позванных: ${new Set(next.told?.filter((t) => !t.via.startsWith('chat') && !next.answers.some((a) => a.id === t.id)).map((t) => t.id)).size}</span></p>` : html`<p class="muted">Сборов не назначено.</p>`}
        <p class="actions-left"><a class="btn btn-main" href="#/meets/new">Новый сбор</a><a class="btn" href="#/meets/send">Написать людям</a></p></section></div>
    <div class="manage-map">${SECTIONS.map(([t, l]) => html`<section key=${t}><h2>${t}</h2><ul>${l.filter(([, , , own]) => !own || isOwner).map(([k, label, why]) => html`<li key=${k}><a class="tile-go" href=${`#/${k}`}>${ic(PIC[k])}<span><b>${label}${badges[k] > 0 && html`<span class="badge">${badges[k]}</span>`}</b><small>${why}</small></span></a></li>`)}</ul></section>`)}</div></section>`;
}

/* Полоса «ещё не ушло»: видна на любой странице, пока отправку можно остановить */
export function Outbox({ st }) {
  const [now, setNow] = useState(Date.now());
  const list = st.outbox || [];
  useEffect(() => { store.loadOutbox().catch(() => {}); }, []);
  useEffect(() => { if (!list.length) return undefined; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [list.length]);
  // Ночные письма ждут утра: их держим в «Отправленных», а не поперёк экрана
  const hot = list.filter((x) => Date.parse(x.first_at) - now < 90_000 && Date.parse(x.first_at) > now - 1000);
  useEffect(() => { if (list.some((x) => Date.parse(x.first_at) <= now)) store.runOutbox(); }, [now]);
  if (!hot.length) return null;
  return html`<div class="outbox" role="status">${hot.map((x) => html`<div key=${x.id}><p><b>${x.title}</b><span>${[x.dm && `Лично: ${x.dm}`, x.rooms && `в чаты: ${x.rooms}`].filter(Boolean).join(', ').replace(/^в/, 'В')}. Уйдёт через ${Math.max(1, Math.ceil((Date.parse(x.first_at) - now) / 1000))} с</span>${x.over_limit.length > 0 && html`<span>Не уйдёт, уже три письма за сутки: ${x.over_limit.join(', ')}</span>`}${x.dup.length > 0 && html`<span>Не уйдёт, такое уже получали: ${x.dup.join(', ')}</span>`}</p>
    <${Busy} class="btn btn-danger" onClick=${() => attempt(() => store.undoOutbox(x), x.meet ? 'Отправка отменена. Сбор на сайте остался' : 'Отправка отменена')}>Отменить отправку</${Busy}></div>`)}</div>`;
}
