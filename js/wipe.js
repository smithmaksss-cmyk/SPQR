import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Avatar, Search } from './ui.js';
import {
  STAT_GROUPS, TOP, gain, statOf, otherStats, isTime, forceWipes, nextWipes, fmtMsk, playerName, playerAvatar, matchPlayer, plural, people, fmt, fmtDate, fmtDay, fmtFull,
} from './logic.js';

export const currentWipe = (st) => st.wipes.find((w) => !w.ended_at);
const whole = (n) => Math.round(n).toLocaleString('ru-RU');
const show = (key, n) => (n == null ? '–' : key === 'kd' ? fmt(n) : key === 'hours' ? (n < 100 ? Math.round(n * 10) / 10 : Math.round(n)).toLocaleString('ru-RU') : whole(n));
// Секунды в понятное время
const span = (s) => (s < 60 ? `${Math.round(s)} сек` : s < 3600 ? `${Math.round(s / 60)} мин` : `${whole(s / 3600)} ч`);

/* Отсчёт до глобального вайпа */
export function Countdown({ time }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const { next } = forceWipes(time, now);
  const s = Math.floor((next - now) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  const parts = [d && [d, plural(d, 'день', 'дня', 'дней')], [h, plural(h, 'час', 'часа', 'часов')], [m, plural(m, 'минута', 'минуты', 'минут')], !d && [s % 60, plural(s % 60, 'секунда', 'секунды', 'секунд')]].filter(Boolean);
  const later = nextWipes(time, 3, now).slice(1);
  return html`<div class="countdown panel"><h2>Глобальный вайп Rust</h2>
    <p class="count-parts" role="timer">${parts.map(([n, w]) => html`<span key=${w[0]}><b>${n}</b> ${w}</span>`)}</p>
    <dl class="count-dates"><div class="count-next"><dt>Ближайший</dt><dd>${fmtMsk(next)}</dd></div>
      ${later.map((t, i) => html`<div key=${t}><dt>${i ? 'Потом' : 'Следующий'}</dt><dd>${fmtMsk(t)}</dd></div>`)}</dl></div>`;
}

/* Пьедестал: первые трое по выбранному столбцу */
function Podium({ top, by, label, open }) {
  return html`<ol class="podium">${top.map((x) => html`<li key=${x.p.id} class=${`podium-${x.place}`}><button onClick=${() => open(x.p.id)} title="Открыть карточку">
    <span class="podium-place">${x.place}</span><${Avatar} src=${playerAvatar(x.p)} name=${playerName(x.p)} key=${playerAvatar(x.p)} />
    <span class="podium-text"><span class="podium-name">${playerName(x.p)}</span><span class="podium-value"><b>${show(by, statOf(x.g, by))}</b> ${label}</span></span></button></li>`)}</ol>`;
}

export function StartWipe({ st, onClose }) {
  return html`<${Dialog} title="Начать новый вайп?" onClose=${onClose}>
    <p>Удалятся без возможности вернуть: постройки (${st.buildings.length}), авторизации (${st.authorizations.length}) и список авторизованных за вайп.</p>
    <p class="muted">Игроки, враги, ранги и доступы останутся. Топ этого вайпа сохранится в истории, новый начнётся с нуля.</p>
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.startWipe(), 'Новый вайп начат')) onClose(); }}>Начать вайп</${Busy}></div>
  </${Dialog}>`;
}

function DeleteWipe({ wipe, onClose, onDone }) {
  const cur = !wipe.ended_at;
  return html`<${Dialog} title="Удалить вайп?" onClose=${onClose}>
    <p>${cur ? `Текущий вайп, начат ${fmtFull(wipe.started_at)}` : `${fmtFull(wipe.started_at)} – ${fmtFull(wipe.ended_at)}`}</p>
    ${cur ? html`<p>Прошлый вайп снова станет текущим, и счёт в нём продолжится. Постройки и авторизации, удалённые при старте, не вернутся.</p>`
      : html`<p>Вайп и его топ исчезнут из истории без возможности вернуть. Остальные вайпы не изменятся.</p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.deleteWipe(wipe.id), 'Вайп удалён')) onDone(); }}>Удалить вайп</${Busy}></div>
  </${Dialog}>`;
}

export function WipePage({ st, isAdmin, isOwner, open }) {
  const cur = currentWipe(st);
  const [id, setId] = useState(null);
  const [ever, setEver] = useState(false);
  const [sort, setSort] = useState({ key: 'kill_player', up: false });
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(null);
  const wipe = (!ever && st.wipes.find((w) => w.id === id)) || cur;
  useEffect(() => { store.syncStats().catch(() => {}); }, []);
  useEffect(() => { if (wipe && !st.stats[wipe.id]) store.loadStats(wipe.id).catch(fail); }, [wipe?.id]);
  if (!wipe) return html`<section><${PageHead} title="Вайп" /><p class="muted">Вайп ещё не начат.</p></section>`;
  const isNow = wipe.id === cur?.id;
  const players = new Map(st.players.map((p) => [p.id, p]));
  const all = (st.stats[wipe.id] || []).filter((r) => players.has(r.player_id)).map((r) => ({ r, p: players.get(r.player_id), g: ever ? r.last : gain(r) }));
  // Счётчик серы у Rust заявлен, но на проверенном профиле Steam его не отдаёт. Столбец появится сам, если придут данные
  const cols = TOP.filter(([, k]) => k !== 'harvest.sulfur_ore' || all.some((x) => statOf(x.g, k) > 0));
  const by = cols.some(([, k]) => k === sort.key) ? sort.key : 'kill_player';
  const value = (x) => statOf(x.g, by) ?? -1;
  const places = [...all].sort((a, b) => value(b) - value(a) || playerName(a.p).localeCompare(playerName(b.p), 'ru'));
  places.forEach((x, i) => { x.place = i && value(places[i - 1]) === value(x) ? places[i - 1].place : i + 1; });
  const rows = places.filter(({ p }) => matchPlayer(p, q));
  if (sort.up) rows.reverse();
  const have = new Set(all.map((x) => x.p.id));
  const hidden = st.players.filter((p) => p.stats_hidden && !have.has(p.id));
  const { last } = forceWipes(st.pub?.site?.wipe_time);
  const missed = last > new Date(cur.started_at).getTime();
  const pick = (k) => setSort({ key: k, up: k === by && !sort.up });
  return html`<section>
    <${PageHead} title="Вайп" lead="Кто сколько убил, добыл и наиграл с начала вайпа.">
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setAsking(true)}>Начать новый вайп</button>`}</${PageHead}>
    ${missed && isAdmin && html`<p class="notice">Глобальный вайп прошёл ${fmtMsk(last)}, а на сайте идёт прошлый. Начни новый, чтобы топ считался заново.</p>`}
    <div class="wipe-line"><div>
        <h2>Топ игроков</h2>
        <p class="muted">${ever ? 'За всё время в Rust' : isNow ? `Вайп идёт с ${fmtDate(wipe.started_at)}` : `Вайп ${fmtDay(wipe.started_at)} – ${fmtDay(wipe.ended_at)}`}</p></div>
      ${!ever && st.wipes.length > 1 && html`<select aria-label="Какой вайп показать" value=${wipe.id} onChange=${(e) => setId(e.target.value === cur?.id ? null : e.target.value)}>
        ${[...st.wipes].reverse().map((w) => html`<option key=${w.id} value=${w.id}>${w.ended_at ? `${fmtDay(w.started_at)} – ${fmtDay(w.ended_at)}` : 'Текущий вайп'}</option>`)}</select>
        ${isOwner && html`<button class="btn btn-quiet" onClick=${() => setRemoving(wipe)}>Удалить этот вайп</button>`}`}
      <${Period} ever=${ever} onPick=${setEver} /></div>
    ${!all.length ? html`<div class="wipe-top"><div class="empty panel"><p>${st.stats[wipe.id] ? 'Пока никого. Сюда попадают игроки, у которых в Steam открыта игровая информация.' : 'Загрузка…'}</p></div><${Countdown} time=${st.pub?.site?.wipe_time} /></div>` : html`
      <div class="wipe-top"><${Podium} top=${places.slice(0, 3)} by=${by} label=${cols.find(([, k]) => k === by)[0]} open=${open} /><${Countdown} time=${st.pub?.site?.wipe_time} /></div>
      <div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник или SteamID" /><p class="muted filters-hint">Нажми на столбец, чтобы отсортировать</p></div>
      <div class="table-wrap panel list-panel"><table class="stats"><thead><tr><th scope="col">Игрок</th>${cols.map(([label, k]) => html`<th scope="col" key=${k} aria-sort=${k === by ? (sort.up ? 'ascending' : 'descending') : null}>
          <button onClick=${() => pick(k)} title="Сортировать">${label}${k === by && html`<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d=${sort.up ? 'M1 7l4-5 4 5z' : 'M1 3l4 5 4-5z'} fill="currentColor" /></svg>`}</button></th>`)}</tr></thead>
        <tbody>${rows.map(({ r, p, g, place }) => html`<tr key=${p.id}><th scope="row"><div class="placed"><span class=${`place ${place < 4 ? 'place-top' : ''}`}>${place}</span><button class="who" onClick=${() => open(p.id)} title="Открыть карточку"><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />
            <span class="who-text"><span class="who-name">${playerName(p)}</span>${p.side === 'guest' ? html`<span class="who-sub guest">Не в клане</span>`
              : !ever && new Date(r.since) - new Date(wipe.started_at) > 36e5 && html`<span class="who-sub">с ${fmtDate(r.since)}</span>`}</span></button></div></th>
          ${cols.map(([, k]) => { const v = statOf(g, k); return html`<td key=${k} class=${`${v ? '' : 'zero'} ${k === by ? 'sorted' : ''}`} title=${v == null ? 'Часы скрыты в Steam' : null}>${show(k, v)}</td>`; })}</tr>`)}</tbody></table></div>
      ${!rows.length && html`<p class="muted">Никого не нашлось. Измени поиск.</p>`}`}
    <div class="stats-foot">
      <p class="muted">Данные Steam, обновляются раз в полчаса. Считается игра на всех серверах Rust, поэтому цифры примерные. ${isAdmin && isNow && html`<${Busy} class="link" onClick=${() => attempt(() => store.syncStats(true), 'Статистика обновлена')}>Обновить сейчас</${Busy}>`}</p>
      ${isNow && hidden.length > 0 && html`<p><strong>Нет в топе, статистика скрыта: ${people(hidden.length)}.</strong> ${hidden.slice(0, 30).map(playerName).join(', ')}${hidden.length > 30 ? ' и другие' : ''}. ${OPEN_STATS}</p>`}
    </div>
    ${asking && html`<${StartWipe} st=${st} onClose=${() => { setAsking(false); setId(null); }} />`}
    ${removing && html`<${DeleteWipe} wipe=${removing} onClose=${() => setRemoving(null)} onDone=${() => { setRemoving(null); setId(null); }} />`}
  </section>`;
}

function Period({ ever, onPick }) {
  return html`<div class="segments" role="group" aria-label="Период"><button type="button" aria-pressed=${!ever} onClick=${() => onPick(false)}>За вайп</button><button type="button" aria-pressed=${ever} onClick=${() => onPick(true)}>За всё время</button></div>`;
}

export const OPEN_STATS = 'Чтобы открыть: Steam → «Редактировать профиль» → «Приватность» → «Доступ к игровой информации»: «Открытый».';

/* Полная статистика одного игрока: за вайп и за всё время */
export function PlayerStats({ st, p, quiet }) {
  const [ever, setEver] = useState(false);
  const cur = currentWipe(st);
  const row = cur && (st.stats[cur.id] || []).find((r) => r.player_id === p.id);
  if (!row) return p.stats_hidden && !quiet ? html`<div class="player-stats"><h3>Статистика Rust</h3><p class="muted">Steam не отдаёт статистику. ${OPEN_STATS}</p></div>` : null;
  const g = ever ? row.last : gain(row);
  const groups = STAT_GROUPS.map(([k, label, list]) => [k, label, list.filter(([, key]) => statOf(g, key) > 0)]).filter(([, , l]) => l.length);
  const other = otherStats(g);
  return html`<div class="player-stats"><div class="stats-head"><h3>Статистика Rust</h3>
      <${Period} ever=${ever} onPick=${setEver} /></div>
    ${!groups.length && !other.length && html`<p class="muted">Счёт начат ${fmtDate(row.since)}, с тех пор изменений нет.</p>`}
    <div class="stat-cols">${groups.map(([k, label, list]) => html`<section key=${k}><h4>${label}</h4><dl>${list.map(([name, key]) => html`<div key=${key}><dt>${name}</dt><dd>${show(key, statOf(g, key))}</dd></div>`)}</dl></section>`)}</div>
    ${other.length > 0 && html`<details><summary>Остальное (${other.length})</summary><dl class="stat-other">${other.map(([label, v, k]) => html`<div key=${k}><dt>${label}</dt><dd>${isTime(k) ? span(v) : whole(v)}</dd></div>`)}</dl></details>`}
  </div>`;
}
