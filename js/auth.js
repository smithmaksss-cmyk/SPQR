import { html, useState, useMemo } from '../vendor/preact-htm.js';
import { store, attempt, toast, byName, Dialog, Busy, Avatar, Who, Search, SubNav, Cross } from './ui.js';
import { upkeepPercent, playerName, playerAvatar, matchPlayer, people, fmt, fmtDate } from './logic.js';

export function AuthPage(props) {
  const wipe = props.sub === 'wipe';
  return html`<section>
    <header class="page-head"><h1>Авторизация</h1></header>
    <${SubNav} items=${[['auth', 'Постройки'], ['auth/wipe', 'За вайп']]} current=${wipe ? 'auth/wipe' : 'auth'} />
    ${wipe ? html`<${Wipe} ...${props} />` : html`<${Buildings} ...${props} />`}
  </section>`;
}

// Строй: каждое место показывает, сколько процентов добавляет человек на нём
function Formation({ list, settings: s, open }) {
  const freeEnd = s.free_players, midEnd = freeEnd + s.mid_players;
  const group = (from, to, cls, caption) => {
    const seats = [];
    for (let i = from; i < to; i++) {
      const p = list[i];
      seats.push(p
        ? html`<button key=${p.id} class="seat" title=${playerName(p)} aria-label=${playerName(p)} onClick=${() => open(p.id)}><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} /></button>`
        : html`<span key=${`e${i}`} class="seat seat-empty"></span>`);
    }
    if (!seats.length) return null;
    return html`<div class=${`cohort ${cls}`}><div class="seats">${seats}</div><p>${caption}</p></div>`;
  };
  return html`<div class="formation">
    ${group(0, freeEnd, 'cohort-free', 'без надбавки')}
    ${group(freeEnd, midEnd, 'cohort-mid', `+${fmt(s.mid_rate)}% каждый`)}
    ${group(midEnd, Math.max(list.length, midEnd) + 1, 'cohort-high', `+${fmt(s.high_rate)}% каждый`)}
  </div>`;
}

function Buildings({ st, isAdmin, sub, open }) {
  const [creating, setCreating] = useState(false);
  const { buildings, authorizations, settings } = st;
  const current = buildings.find((b) => b.id === sub) || buildings[0];
  const dialog = creating && html`<${BuildingDialog} onClose=${() => setCreating(false)}
    onDone=${(b) => { setCreating(false); location.hash = `#/auth/${b.id}`; }} />`;
  if (!buildings.length) {
    return html`<div class="empty"><p>${isAdmin ? 'Построек пока нет. Добавь первую и отметь в ней людей: сайт посчитает надбавку к содержанию.' : 'Построек пока нет.'}</p>
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setCreating(true)}>Добавить постройку</button>`}${dialog}</div>`;
  }
  return html`<div class="buildings">
    <nav class="building-list" aria-label="Постройки">
      ${buildings.map((b) => {
        const n = authorizations.filter((a) => a.building_id === b.id).length;
        return html`<a key=${b.id} href=${`#/auth/${b.id}`} aria-current=${b.id === current.id ? 'page' : null}>
          <span class="building-name">${b.name}</span><span class="building-percent">+${fmt(upkeepPercent(n, settings))}%</span>
          <span class="building-count">${people(n)}</span></a>`;
      })}
      ${isAdmin && html`<button class="btn" onClick=${() => setCreating(true)}>Добавить постройку</button>`}
    </nav>
    <${Building} key=${current.id} b=${current} st=${st} isAdmin=${isAdmin} open=${open} />
    ${dialog}
  </div>`;
}

function BuildingDialog({ b, onClose, onDone }) {
  const [name, setName] = useState(b?.name || '');
  const save = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    const r = await attempt(() => (b ? store.update('buildings', { id: b.id }, { name: clean }) : store.insert('buildings', { name: clean })),
      b ? 'Название сохранено' : 'Постройка добавлена');
    if (r) (b ? onClose() : onDone(r[0]));
  };
  return html`<${Dialog} title=${b ? 'Название постройки' : 'Новая постройка'} onClose=${onClose}>
    <form onSubmit=${save}>
      <label class="field"><span>Название</span>
        <input value=${name} maxlength="60" required autofocus placeholder="Главный дом" onInput=${(e) => setName(e.target.value)} /></label>
      <div class="actions"><button class="btn btn-main">${b ? 'Сохранить' : 'Добавить постройку'}</button></div>
    </form>
  </${Dialog}>`;
}

function Building({ b, st, isAdmin, open }) {
  const [dialog, setDialog] = useState(null);
  const { settings } = st;
  const players = useMemo(() => new Map(st.players.map((p) => [p.id, p])), [st.players]);
  const ranks = useMemo(() => new Map(st.ranks.map((r) => [r.id, r])), [st.ranks]);
  const list = st.authorizations.filter((a) => a.building_id === b.id && players.has(a.player_id)).map((a) => players.get(a.player_id));
  const n = list.length;
  const percent = upkeepPercent(n, settings);
  const next = upkeepPercent(n + 1, settings) - percent;
  const expel = (p) => attempt(async () => {
    await store.remove('authorizations', { building_id: b.id, player_id: p.id });
    toast(`${playerName(p)}: не авторизован`, { undo: () => attempt(() => store.authorize(b.id, p.id)) });
  });
  return html`<section class="building">
    <header class="page-head"><h2 class="building-title">${b.name}</h2>
      ${isAdmin && html`<div class="head-actions">
        <button class="btn btn-quiet" onClick=${() => setDialog('rename')}>Переименовать</button>
        <button class="btn btn-quiet" onClick=${() => setDialog('delete')}>Удалить</button></div>`}
    </header>
    <div class="tax">
      <p class=${`tax-number ${n > settings.free_players + settings.mid_players ? 'tax-high' : percent ? 'tax-mid' : ''}`}>+${fmt(percent)}%</p>
      <p class="tax-text"><strong>к стоимости содержания</strong><br />
        ${people(n)}. ${next ? `Следующий добавит ещё ${fmt(next)}%.` : percent ? 'Это максимум.' : 'Следующий ничего не добавит.'}</p>
    </div>
    <${Formation} list=${list} settings=${settings} open=${open} />
    <div class="split">
      <div><h3>Авторизованы</h3>
        ${!n && html`<p class="muted">Никого. ${isAdmin ? 'Выбери людей из списка игроков.' : ''}</p>`}
        <ul class="rows">${list.map((p) => html`<li key=${p.id} class="row">
          <${Who} p=${p} rank=${ranks.get(p.rank_id)} onOpen=${() => open(p.id)} />
          ${isAdmin && html`<button class="icon-btn" title="Снять авторизацию" aria-label=${`Снять авторизацию: ${playerName(p)}`} onClick=${() => expel(p)}><${Cross} /></button>`}
        </li>`)}</ul>
      </div>
      ${isAdmin && html`<${Picker} st=${st} b=${b} taken=${new Set(list.map((p) => p.id))} />`}
    </div>
    ${dialog === 'rename' && html`<${BuildingDialog} b=${b} onClose=${() => setDialog(null)} />`}
    ${dialog === 'delete' && html`<${Dialog} title=${`Удалить «${b.name}»?`} onClose=${() => setDialog(null)}>
      <p>Список авторизованных в этой постройке исчезнет. Игроки и список за вайп останутся.</p>
      <div class="actions"><button class="btn" onClick=${() => setDialog(null)}>Оставить</button>
        <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.removeBuilding(b.id), 'Постройка удалена')) location.hash = '#/auth'; }}>Удалить постройку</${Busy}></div>
    </${Dialog}>`}
  </section>`;
}

function Picker({ st, b, taken }) {
  const [q, setQ] = useState('');
  const clan = st.players.filter((p) => p.side === 'clan');
  const free = clan.filter((p) => !taken.has(p.id));
  const found = free.filter((p) => matchPlayer(p, q)).sort(byName);
  return html`<aside class="picker"><h3>Не авторизованы</h3>
    <${Search} value=${q} onInput=${setQ} label="Ник или SteamID" />
    <ul class="rows picker-rows">${found.slice(0, 60).map((p) => html`<li key=${p.id}>
      <${Busy} class="pick" onClick=${() => attempt(() => store.authorize(b.id, p.id))}>
        <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />
        <span class="who-text"><span class="who-name">${playerName(p)}</span></span>
        <span class="pick-action">Авторизовать</span></${Busy}></li>`)}</ul>
    ${found.length > 60 && html`<p class="muted">Показаны первые 60. Уточни поиск.</p>`}
    ${!found.length && html`<p class="muted">${!clan.length ? html`Список игроков пуст. <a href="#/players">Добавь SteamID</a>.`
      : !free.length ? 'Все игроки уже авторизованы.' : 'Никого не нашлось. Проверь ник или добавь игрока в общий список.'}</p>`}
  </aside>`;
}

function Wipe({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  const ranks = new Map(st.ranks.map((r) => [r.id, r]));
  const now = new Set(st.authorizations.map((a) => a.player_id));
  const seen = new Map();
  for (const l of st.wipe_log) {
    if (!seen.has(l.player_id)) seen.set(l.player_id, { first: l.first_at, places: [] });
    seen.get(l.player_id).places.push(l.building_name);
  }
  const all = st.players.filter((p) => seen.has(p.id));
  const shown = all.filter((p) => matchPlayer(p, q)).sort((a, b) => seen.get(a.id).first.localeCompare(seen.get(b.id).first));
  return html`<div>
    <div class="page-head"><p class="lead">Все, кто был авторизован хотя бы раз с ${fmtDate(st.settings.wipe_started_at)}: ${people(all.length)}.</p>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-danger" onClick=${() => setAsking(true)}>Начать новый вайп</button></div>`}</div>
    ${all.length > 0 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник или SteamID" /></div>`}
    ${!all.length ? html`<div class="empty"><p>Пока никого. Люди попадают сюда сами после первой авторизации.</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск.</p>`
      : html`<ul class="rows wipe">${shown.map((p) => html`<li key=${p.id} class="row">
          <${Who} p=${p} rank=${ranks.get(p.rank_id)} onOpen=${() => open(p.id)} />
          <span class="wipe-places">${seen.get(p.id).places.join(', ')}</span>
          <span class="muted">${fmtDate(seen.get(p.id).first)}</span>
          <span class=${`now ${now.has(p.id) ? 'now-in' : ''}`}>${now.has(p.id) ? 'Авторизован' : 'Не авторизован'}</span></li>`)}</ul>`}
    ${asking && html`<${Dialog} title="Начать новый вайп?" onClose=${() => setAsking(false)}>
      <p>Будут удалены без возможности вернуть:</p>
      <ul class="plain"><li>постройки: ${st.buildings.length}</li><li>текущие авторизации: ${st.authorizations.length}</li><li>список за вайп: ${people(all.length)}</li></ul>
      <p>Игроки, враги, ранги и доступы останутся.</p>
      <div class="actions"><button class="btn" onClick=${() => setAsking(false)}>Отмена</button>
        <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.resetWipe(), 'Новый вайп начат')) setAsking(false); }}>Начать новый вайп</${Busy}></div>
    </${Dialog}>`}
  </div>`;
}
