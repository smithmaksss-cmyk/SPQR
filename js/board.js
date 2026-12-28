import { html, useState } from '../vendor/preact-htm.js';
import { Avatar, Search, smooth } from './ui.js';
import { playerName, playerAvatar, matchPerson } from './logic.js';

/* Пьедестал: первые трое по выбранному столбцу */
function Podium({ top, label, text, open }) {
  return html`<ol class="podium">${top.map((x) => html`<li key=${x.p.id} class=${`podium-${x.place}`} style=${{ viewTransitionName: `man-${x.p.id}` }}><button onClick=${() => open(x.p.id)} title="Открыть карточку">
    <span class="podium-place">${x.place}</span><${Avatar} src=${playerAvatar(x.p)} name=${playerName(x.p)} key=${playerAvatar(x.p)} />
    <span class="podium-text"><span class="podium-name">${playerName(x.p)}</span><span class="podium-value"><b>${text(x)}</b> ${label}</span></span></button></li>`)}</ol>`;
}

/* Топ игроков: пьедестал, поиск и таблица с сортировкой.
   all: [{ p, g, sub }], cols: [[подпись, ключ]], valueOf(g, ключ) даёт число или null, show(ключ, число) текст */
export function Board({ all, cols, valueOf, show, start, open, side, empty, unknown = 'Нет данных' }) {
  const [sort, setSort] = useState({ key: start, up: false });
  const [q, setQ] = useState('');
  if (!all.length) return html`<div class=${side ? 'wipe-top' : ''}><div class="empty panel"><p>${empty}</p></div>${side}</div>`;
  const by = cols.some(([, k]) => k === sort.key) ? sort.key : start;
  const value = (x) => valueOf(x.g, by) ?? -1;
  const places = [...all].sort((a, b) => value(b) - value(a) || playerName(a.p).localeCompare(playerName(b.p), 'ru'));
  places.forEach((x, i) => { x.place = i && value(places[i - 1]) === value(x) ? places[i - 1].place : i + 1; });
  const rows = places.filter(({ p }) => matchPerson(p, q));
  if (sort.up) rows.reverse();
  const pick = (k) => smooth(() => setSort({ key: k, up: k === by && !sort.up }));
  const top = places.slice(0, 3).filter((x) => valueOf(x.g, by) != null);
  return html`
    <div class=${side ? 'wipe-top' : 'wipe-top wipe-top-solo'}><${Podium} top=${top} label=${cols.find(([, k]) => k === by)[0]} text=${(x) => show(by, valueOf(x.g, by))} open=${open} />${side}</div>
    <div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник или SteamID" /><p class="muted filters-hint">Нажми на столбец, чтобы отсортировать</p></div>
    <div class="table-wrap panel list-panel"><table class="stats"><thead><tr><th scope="col">Игрок</th>${cols.map(([label, k]) => html`<th scope="col" key=${k} aria-sort=${k === by ? (sort.up ? 'ascending' : 'descending') : null}>
        <button onClick=${() => pick(k)} title="Сортировать">${label}${k === by && html`<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d=${sort.up ? 'M1 7l4-5 4 5z' : 'M1 3l4 5 4-5z'} fill="currentColor" /></svg>`}</button></th>`)}</tr></thead>
      <tbody>${rows.map(({ p, g, sub, place }) => html`<tr key=${p.id}><th scope="row"><div class="placed"><span class=${`place ${place < 4 && valueOf(g, by) != null ? 'place-top' : ''}`}>${valueOf(g, by) == null ? '–' : place}</span><button class="who" onClick=${() => open(p.id)} title="Открыть карточку"><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />
          <span class="who-text"><span class="who-name">${playerName(p)}</span>${p.side === 'guest' ? html`<span class="who-sub guest">Не в клане</span>` : sub && html`<span class="who-sub">${sub}</span>`}</span></button></div></th>
        ${cols.map(([, k]) => { const v = valueOf(g, k); return html`<td key=${k} class=${`${v ? '' : 'zero'} ${k === by ? 'sorted' : ''}`} title=${v == null ? unknown : null}>${v == null ? '–' : show(k, v)}</td>`; })}</tr>`)}</tbody></table></div>
    ${!rows.length && html`<p class="muted">Никого не нашлось. Измени поиск.</p>`}`;
}
