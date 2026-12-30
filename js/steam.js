import { html, useState } from '../vendor/preact-htm.js';
import { store, attempt, Busy, Confirm, copy, hours, ic } from './ui.js';
import { steamVerdict, fmt, plural, mainOf, playerName } from './logic.js';

const h = (min) => hours(Math.round(min / 6) / 10);
const GAMES = { open: 'Открыт', hidden: 'Закрыт', no_hours: 'Открыт, но часы скрыты' };
const STATS = { open: 'Открыта', closed: 'Не отдаётся', empty: 'Пустая', error: 'Steam не ответил' };

function Report({ r }) {
  const v = steamVerdict(r);
  const rows = [
    ['Профиль', r.open, `${r.open ? 'Открыт' : 'Закрыт'}, ник ${r.name}`],
    ['Список игр', r.games.state === 'open', `${GAMES[r.games.state]}${r.games.state === 'open' ? `: ${fmt(r.games.count)} ${plural(r.games.count, 'игра', 'игры', 'игр')}, ${h(r.games.minutes)}` : r.games.state === 'no_hours' ? `, всего игр: ${fmt(r.games.count)}` : ''}`],
    ['Rust в списке', r.rust.listed, r.games.state === 'hidden' ? 'Неизвестно' : !r.rust.listed ? 'Нет' : r.rust.minutes ? `Есть, ${h(r.rust.minutes)}` : 'Есть, часов не видно'],
    ['Статистика Rust', r.stats.state === 'open', `${STATS[r.stats.state]}${r.stats.state === 'open' ? '' : `, код Steam ${r.stats.code}`}`],
    r.games.state !== 'hidden' && ['За 2 недели', null, r.recent.length ? r.recent.map((g) => `${g.name} ${h(g.two)}`).join(', ') : 'Игр не видно'],
  ].filter(Boolean);
  return html`<div class="steam-report" role="status">
    <dl>${rows.map(([label, ok, text]) => html`<div key=${label} class=${ok === null ? '' : ok ? 'yes' : 'no'}><dt>${label}</dt><dd>${text}</dd></div>`)}</dl>
    <div class=${`notice ${v.ok ? 'steam-ok' : ''}`}><p><strong>${v.title}</strong></p>
      ${v.steps.length > 1 ? html`<ol>${v.steps.map((s) => html`<li>${s}</li>`)}</ol>` : v.steps.map((s) => html`<p>${s}</p>`)}
      ${v.letter && html`<button type="button" class="act" onClick=${() => copy(v.letter, 'Инструкция скопирована')}>${ic('copy')}Скопировать инструкцию для игрока</button>`}</div>
  </div>`;
}

/* Проверка и перепривязка Steam в карточке игрока, видит только админ */
export function SteamDesk({ st, p, isOwner }) {
  const [report, setReport] = useState(null);
  const owner = st.profiles.find((x) => x.steam_id && x.steam_id === p.steam_id);
  const main = p.main_id && mainOf(st.players, p);
  const head = main ? st.profiles.find((x) => x.steam_id === main.steam_id) : owner;
  const strong = head && ['owner', 'admin'].includes(head.access) && !isOwner && head.id !== st.me.id;
  const check = async () => { setReport(null); const r = await attempt(() => store.checkSteam(p)); if (r) setReport(r); };
  return html`<section class="steam-desk"><h3>Проверка Steam</h3>
    <p class="muted">${p.steam_free ? 'Steam отвязан. Человек должен зайти на сайт, открыть свой профиль и привязать нужный аккаунт. Карточка, ранг и авторизации сохранятся.'
      : main ? `Игрок ${playerName(main)} добавил этот аккаунт сам и подтвердил его через Steam.` : owner ? `Steam привязал сам игрок, вход через Discord: ${owner.display_name}.` : 'Этот Steam добавил админ, сам игрок его не подтверждал.'}</p>
    <div class="steam-actions"><${Busy} class="btn" onClick=${check}>Проверить Steam</${Busy}>
      ${main && !strong && html`<${Confirm} ask="Убрать аккаунт" sure="Точно убрать, часы и авторизации пропадут" onYes=${() => attempt(() => store.detachSteam(p.id), 'Аккаунт убран из группы')} />`}
      ${owner && !strong && html`<${Confirm} ask="Отвязать Steam" sure="Точно отвязать" onYes=${() => attempt(() => store.detachSteam(p.id), 'Steam отвязан. Теперь игрок может привязать другой')} />`}</div>
    ${report && html`<${Report} r=${report} />`}
  </section>`;
}
