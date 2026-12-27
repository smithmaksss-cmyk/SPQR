import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, Dialog, Busy, Avatar, Search } from './ui.js';
import {
  STAT_GROUPS, gain, statOf, otherStats, sumGains, forceWipes, fmtMsk, playerName, playerAvatar, matchPlayer, plural, people, fmt, fmtDate, fmtDay, ago,
} from './logic.js';

export const currentWipe = (st) => st.wipes.find((w) => !w.ended_at);
const whole = (n) => Math.round(n).toLocaleString('ru-RU');
const show = (key, n) => (key === 'kd' ? fmt(n) : whole(n));

/* Отсчёт до глобального вайпа */
export function Countdown({ time }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const { next } = forceWipes(time, now);
  const s = Math.floor((next - now) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  const parts = [d && [d, plural(d, 'день', 'дня', 'дней')], [h, plural(h, 'час', 'часа', 'часов')], [m, plural(m, 'минута', 'минуты', 'минут')], !d && [s % 60, plural(s % 60, 'секунда', 'секунды', 'секунд')]].filter(Boolean);
  return html`<div class="countdown"><p class="count-parts" role="timer">${parts.map(([n, w]) => html`<span key=${w[0]}><b>${n}</b> ${w}</span>`)}</p>
    <p class="muted">до глобального вайпа Rust: ${fmtMsk(next)}</p></div>`;
}

/* Выбор сервера: список приходит из Steam, сразу открыты серверы Rustoria */
function ServerPicker({ value, onPick }) {
  const [q, setQ] = useState('Rustoria');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let off = false;
    const t = setTimeout(async () => {
      if (q.trim().length < 2) return setList([]);
      setList(null); setError('');
      try { const r = await store.findServers(q.trim()); if (!off) setList(r); } catch (e) { if (!off) { setList([]); setError(e.message); } }
    }, q === 'Rustoria' ? 0 : 500);
    return () => { off = true; clearTimeout(t); };
  }, [q]);
  return html`<div class="members">
    <${Search} value=${q} onInput=${setQ} label="Название сервера" />
    ${!list ? html`<p class="muted">Загружаю серверы…</p>` : error ? html`<p class="gone">${error}</p>` : !list.length ? html`<p class="muted">Серверов с таким названием нет.</p>`
      : html`<ul class="picker-rows">${list.map((s) => html`<li key=${s.addr}><button type="button" class="pick server-pick" aria-pressed=${value?.addr === s.addr} onClick=${() => onPick(s)}>
          <span class="who-text"><span class="who-name">${s.name}</span></span><span class="muted server-count">${s.players} из ${s.max}</span></button></li>`)}</ul>`}
  </div>`;
}

export function StartWipe({ st, onClose }) {
  const [server, setServer] = useState(null);
  return html`<${Dialog} title="Начать новый вайп" onClose=${onClose} wide>
    <div class="field"><span>Сервер на этот вайп</span><${ServerPicker} value=${server} onPick=${setServer} /></div>
    <p>${server ? html`Выбран: <strong>${server.name}</strong>.` : html`<span class="muted">Сервер не выбран. Его можно указать и позже.</span>`}</p>
    <div><p>Удалятся без возможности вернуть: постройки (${st.buildings.length}), авторизации (${st.authorizations.length}) и список авторизованных за вайп.</p>
      <p class="muted">Игроки, враги, ранги и доступы останутся. Статистика этого вайпа сохранится в истории, новая начнётся с нуля.</p></div>
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.startWipe(server), 'Новый вайп начат')) onClose(); }}>Начать вайп</${Busy}></div>
  </${Dialog}>`;
}

function SetServer({ wipe, onClose }) {
  const [server, setServer] = useState(wipe.server_addr ? { addr: wipe.server_addr, name: wipe.server_name } : null);
  return html`<${Dialog} title="Сервер этого вайпа" onClose=${onClose} wide>
    <${ServerPicker} value=${server} onPick=${setServer} />
    ${server && html`<p>Выбран: <strong>${server.name}</strong>.</p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-main" disabled=${!server} onClick=${async () => { if (await attempt(() => store.update('wipes', { id: wipe.id }, { server_name: server.name, server_addr: server.addr }), 'Сервер сохранён')) onClose(); }}>Сохранить</${Busy}></div>
  </${Dialog}>`;
}

export function WipePage({ st, isAdmin, open }) {
  const cur = currentWipe(st);
  const [id, setId] = useState(null);
  const [group, setGroup] = useState('pvp');
  const [sort, setSort] = useState(null);
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState(null);
  const wipe = st.wipes.find((w) => w.id === id) || cur;
  useEffect(() => { store.syncStats().catch(() => {}); }, []);
  useEffect(() => { if (wipe && !st.stats[wipe.id]) store.loadStats(wipe.id).catch(fail); }, [wipe?.id]);
  if (!wipe) return html`<section><header class="page-head"><h1>Вайп</h1></header><p class="muted">Вайп ещё не начат.</p></section>`;
  const isNow = wipe.id === cur?.id;
  const cols = STAT_GROUPS.find(([k]) => k === group)[2];
  const by = sort && cols.some(([, k]) => k === sort) ? sort : cols[0][1];
  const players = new Map(st.players.map((p) => [p.id, p]));
  const all = (st.stats[wipe.id] || []).filter((r) => players.has(r.player_id)).map((r) => ({ r, p: players.get(r.player_id), g: gain(r) }));
  const rows = all.filter(({ p }) => matchPlayer(p, q)).sort((a, b) => statOf(b.g, by) - statOf(a.g, by) || playerName(a.p).localeCompare(playerName(b.p), 'ru'));
  const total = sumGains(all.map((x) => x.g));
  const have = new Set(all.map((x) => x.p.id));
  const hidden = st.players.filter((p) => p.side === 'clan' && p.stats_hidden && !have.has(p.id));
  const { last } = forceWipes(st.pub?.site?.wipe_time);
  const missed = isNow && last > new Date(wipe.started_at).getTime();
  const fresh = all.reduce((t, { r }) => (r.updated_at > t ? r.updated_at : t), '');
  return html`<section>
    <header class="page-head"><h1>Вайп</h1>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-main" onClick=${() => setDialog('start')}>Начать новый вайп</button></div>`}</header>
    <${Countdown} time=${st.pub?.site?.wipe_time} />
    ${missed && isAdmin && html`<p class="notice">Глобальный вайп прошёл ${fmtMsk(last)}, а на сайте идёт прошлый. Начни новый, чтобы статистика считалась заново.</p>`}
    <div class="wipe-line"><div>
        <h2>${wipe.server_name || 'Сервер не указан'}</h2>
        <p class="muted">${isNow ? `Идёт с ${fmtDate(wipe.started_at)}` : `${fmtDay(wipe.started_at)} – ${fmtDay(wipe.ended_at)}`}${wipe.server_addr && html`, <span class="nowrap">${wipe.server_addr}</span>`}</p></div>
      ${isAdmin && isNow && html`<button class="btn btn-quiet" onClick=${() => setDialog('server')}>${wipe.server_name ? 'Сменить сервер' : 'Указать сервер'}</button>`}
      ${st.wipes.length > 1 && html`<select aria-label="Какой вайп показать" value=${wipe.id} onChange=${(e) => setId(e.target.value === cur?.id ? null : e.target.value)}>
        ${[...st.wipes].reverse().map((w) => html`<option key=${w.id} value=${w.id}>${w.ended_at ? fmtDay(w.started_at) : 'Текущий вайп'}${w.server_name ? `, ${w.server_name}` : ''}</option>`)}</select>`}</div>
    ${!all.length ? html`<div class="empty"><p>${st.stats[wipe.id] ? 'Статистики пока нет. Она появится у тех, у кого в Steam открыта игровая информация.' : 'Загрузка…'}</p></div>` : html`
      <div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник или SteamID" />
        <div class="segments" role="group" aria-label="Раздел статистики">${STAT_GROUPS.map(([k, label]) => html`<button key=${k} aria-pressed=${k === group} onClick=${() => setGroup(k)}>${label}</button>`)}</div></div>
      <div class="table-wrap"><table class="stats"><thead><tr><th scope="col">Игрок</th>${cols.map(([label, k]) => html`<th scope="col" key=${k} aria-sort=${k === by ? 'descending' : null}><button onClick=${() => setSort(k)}>${label}</button></th>`)}</tr></thead>
        <tbody>${rows.map(({ r, p, g }) => html`<tr key=${p.id}><th scope="row"><button class="who" onClick=${() => open(p.id)} title="Открыть карточку"><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />
            <span class="who-text"><span class="who-name">${playerName(p)}</span>${new Date(r.since) - new Date(wipe.started_at) > 36e5 && html`<span class="who-sub">с ${fmtDate(r.since)}</span>`}</span></button></th>
          ${cols.map(([, k]) => { const v = statOf(g, k); return html`<td key=${k} class=${v ? '' : 'zero'}>${show(k, v)}</td>`; })}</tr>`)}</tbody>
        ${!q && all.length > 1 && html`<tfoot><tr><th scope="row">Весь клан</th>${cols.map(([, k]) => html`<td key=${k}>${show(k, statOf(total, k))}</td>`)}</tr></tfoot>`}</table></div>
      ${!rows.length && html`<p class="muted">Никого не нашлось. Измени поиск.</p>`}`}
    <div class="stats-foot">
      <p class="muted">Считается по счётчикам Steam с начала вайпа, поэтому сюда попадает игра на всех серверах Rust, включая тренировочные. ${fresh && isNow && `Последнее изменение ${ago(fresh)}. `}${isAdmin && isNow && html`<${Busy} class="link" onClick=${() => attempt(() => store.syncStats(true), 'Статистика обновлена')}>Обновить сейчас</${Busy}>`}</p>
      ${isNow && hidden.length > 0 && html`<p><strong>Статистика скрыта: ${people(hidden.length)}.</strong> ${hidden.slice(0, 30).map(playerName).join(', ')}${hidden.length > 30 ? ' и другие' : ''}. ${OPEN_STATS}</p>`}
    </div>
    ${dialog === 'start' && html`<${StartWipe} st=${st} onClose=${() => { setDialog(null); setId(null); }} />`}
    ${dialog === 'server' && html`<${SetServer} wipe=${wipe} onClose=${() => setDialog(null)} />`}
  </section>`;
}

export const OPEN_STATS = 'Чтобы открыть: Steam → «Редактировать профиль» → «Приватность» → «Доступ к игровой информации»: «Открытый».';

/* Полная статистика одного игрока: за вайп и за всё время */
export function PlayerStats({ st, p, quiet }) {
  const [ever, setEver] = useState(false);
  const cur = currentWipe(st);
  const row = cur && (st.stats[cur.id] || []).find((r) => r.player_id === p.id);
  if (!row) return p.stats_hidden && !quiet ? html`<div class="player-stats"><h3>Статистика Rust</h3><p class="muted">Steam не отдаёт статистику. ${OPEN_STATS}</p></div>` : null;
  const g = ever ? row.last : gain(row);
  const groups = STAT_GROUPS.map(([k, label, a, b]) => [k, label, [...a, ...b].filter(([, key]) => statOf(g, key) > 0)]).filter(([, , l]) => l.length);
  const other = otherStats(g);
  return html`<div class="player-stats"><div class="stats-head"><h3>Статистика Rust</h3>
      <div class="segments" role="group" aria-label="Период"><button type="button" aria-pressed=${!ever} onClick=${() => setEver(false)}>За этот вайп</button><button type="button" aria-pressed=${ever} onClick=${() => setEver(true)}>За всё время</button></div></div>
    ${!groups.length && !other.length && html`<p class="muted">Счёт начат ${fmtDate(row.since)}, с тех пор изменений нет.</p>`}
    <div class="stat-cols">${groups.map(([k, label, list]) => html`<section key=${k}><h4>${label}</h4><dl>${list.map(([name, key]) => html`<div key=${key}><dt>${name}</dt><dd>${show(key, statOf(g, key))}</dd></div>`)}</dl></section>`)}</div>
    ${other.length > 0 && html`<details><summary>Остальные счётчики Steam (${other.length})</summary><dl class="stat-other">${other.map(([k, v]) => html`<div key=${k}><dt>${k}</dt><dd>${whole(v)}</dd></div>`)}</dl></details>`}
  </div>`;
}
