import { html, render, useState, useEffect, useRef, useMemo } from '../vendor/preact-htm.js';
import { LiveStore, DemoStore } from './store.js';
import {
  upkeepPercent, parseSteamList, parseDiscord, playerName, playerAvatar, matchPlayer, steamStatus,
  plural, people, fmt, fmtDate,
} from './logic.js';

const params = new URLSearchParams(location.search);
const demo = params.has('demo');
const store = demo
  ? new DemoStore(params.get('demo') === 'viewer' ? 'viewer' : 'owner')
  : new LiveStore();

const ACCESS = { owner: 'Владелец', admin: 'Админ', viewer: 'Участник', pending: 'Ждёт одобрения' };
const byName = (a, b) => playerName(a).localeCompare(playerName(b), 'ru');

/* ---------- Общее ---------- */

let toastFn = () => {};
const toast = (text, opts = {}) => toastFn({ text, ...opts });
// Выполняет действие и показывает ошибку, если оно не удалось
async function attempt(fn, ok) {
  try {
    const r = await fn();
    if (ok) toast(ok);
    return r ?? true;
  } catch (e) {
    toast(e.message, { error: true });
    return false;
  }
}

function useStore() {
  const [, bump] = useState(0);
  useEffect(() => store.subscribe(() => bump((n) => n + 1)), []);
  return store.state;
}

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

function Toasts() {
  const [item, setItem] = useState(null);
  const timer = useRef();
  const area = useRef();
  toastFn = (t) => {
    clearTimeout(timer.current);
    // Поднимаем над открытым окном: последний показанный слой всегда сверху
    if (area.current?.showPopover) {
      if (area.current.matches(':popover-open')) area.current.hidePopover();
      area.current.showPopover();
    }
    setItem(t);
    timer.current = setTimeout(() => setItem(null), t.undo || t.error ? 7000 : 3500);
  };
  return html`<div class="toast-area" ref=${area} popover="manual" role="status" aria-live="polite">
    ${item && html`<div class=${`toast ${item.error ? 'toast-error' : ''}`}>
      <span>${item.text}</span>
      ${item.undo && html`<button class="link" onClick=${() => { setItem(null); item.undo(); }}>Вернуть</button>`}
    </div>`}
  </div>`;
}

function Dialog({ title, onClose, children, wide }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} class=${wide ? 'wide' : ''} aria-label=${title}
      onCancel=${(e) => { e.preventDefault(); onClose(); }}
      onMouseDown=${(e) => { if (e.target === ref.current) onClose(); }}>
    <div class="dialog-body">
      <header class="dialog-head"><h2>${title}</h2>
        <button class="icon-btn" aria-label="Закрыть" onClick=${onClose}><${Cross} /></button></header>
      ${children}
    </div>
  </dialog>`;
}

const Cross = () => html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" /></svg>`;

function Busy({ onClick, children, ...rest }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  return html`<button ...${rest} disabled=${busy || rest.disabled} onClick=${async () => {
    setBusy(true);
    try { await onClick(); } finally { if (alive.current) setBusy(false); }
  }}>${children}</button>`;
}

function Avatar({ src, name }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) return html`<img class="avatar" src=${src} alt="" loading="lazy" onError=${() => setBroken(true)} />`;
  return html`<span class="avatar avatar-text" aria-hidden="true">${/^\d+$/.test(name) ? '?' : [...name][0].toUpperCase()}</span>`;
}

function Rank({ rank }) {
  if (!rank) return null;
  return html`<span class="rank" style=${{ '--rank': rank.color }}>${rank.name}</span>`;
}

function Who({ p, rank, onOpen, sub }) {
  const name = playerName(p);
  return html`<button class="who" onClick=${onOpen} title="Открыть карточку">
    <${Avatar} src=${playerAvatar(p)} name=${name} key=${playerAvatar(p)} />
    <span class="who-text">
      <span class="who-name">${name}</span>
      <span class="who-sub">${sub ?? html`<${Rank} rank=${rank} /><${Status} p=${p} />${p.in_discord === false && html`<span class="gone">Нет в Discord</span>`}`}</span>
    </span>
  </button>`;
}

function Status({ p }) {
  const s = steamStatus(p);
  return html`<span class=${`status status-${s.kind}`}>${s.text}</span>`;
}

function Search({ value, onInput, label, autofocus }) {
  return html`<input class="search" type="search" value=${value} placeholder=${label} aria-label=${label}
    autocomplete="off" spellcheck="false" autofocus=${autofocus} onInput=${(e) => onInput(e.target.value)} />`;
}

const copy = (text) => navigator.clipboard.writeText(text)
  .then(() => toast('SteamID скопирован'), () => toast('Браузер не дал скопировать', { error: true }));

/* ---------- Постройки ---------- */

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

function BuildingsPage({ st, isAdmin, id, open }) {
  const [creating, setCreating] = useState(false);
  const { buildings, authorizations, settings } = st;
  const current = buildings.find((b) => b.id === id) || buildings[0];
  const count = (b) => authorizations.filter((a) => a.building_id === b.id).length;

  const dialog = creating && html`<${BuildingDialog} onClose=${() => setCreating(false)}
    onDone=${(b) => { setCreating(false); location.hash = `#/buildings/${b.id}`; }} />`;

  if (!buildings.length) {
    return html`<section class="empty">
      <h1>Построек пока нет</h1>
      <p>${isAdmin ? 'Добавь первую и пропиши в ней людей. Сайт сразу посчитает надбавку к содержанию.' : 'Когда админ добавит постройку, она появится здесь.'}</p>
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setCreating(true)}>Добавить постройку</button>`}
      ${dialog}
    </section>`;
  }
  return html`<div class="buildings">
    <nav class="building-list" aria-label="Постройки">
      ${buildings.map((b) => {
        const n = count(b);
        return html`<a key=${b.id} href=${`#/buildings/${b.id}`} aria-current=${b.id === current.id ? 'page' : null}>
          <span class="building-name">${b.name}</span>
          <span class="building-percent">+${fmt(upkeepPercent(n, settings))}%</span>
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
  const auths = st.authorizations.filter((a) => a.building_id === b.id && players.has(a.player_id));
  const list = auths.map((a) => players.get(a.player_id));
  const n = auths.length;
  const percent = upkeepPercent(n, settings);
  const next = upkeepPercent(n + 1, settings) - percent;

  const expel = (a) => attempt(async () => {
    await store.remove('authorizations', { building_id: b.id, player_id: a.player_id });
    toast(`${playerName(players.get(a.player_id))}: авторизация снята`, {
      undo: () => attempt(() => store.authorize(b.id, a.player_id, a.in_tc, a.in_lock)),
    });
  });
  const toggle = (a, key) => {
    const after = { in_tc: a.in_tc, in_lock: a.in_lock, [key]: !a[key] };
    if (!after.in_tc && !after.in_lock) return expel(a);
    return attempt(() => store.update('authorizations', { building_id: b.id, player_id: a.player_id }, { [key]: after[key] }));
  };

  return html`<section class="building">
    <header class="page-head">
      <h1>${b.name}</h1>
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
      <div>
        <h2>Авторизованы сейчас</h2>
        ${!n && html`<p class="muted">Никого. ${isAdmin ? 'Выбери людей из списка игроков.' : ''}</p>`}
        <ul class="rows">
          ${auths.map((a) => {
            const p = players.get(a.player_id);
            return html`<li key=${p.id} class="row">
              <${Who} p=${p} rank=${ranks.get(p.rank_id)} onOpen=${() => open(p.id)} />
              <div class="places" role="group" aria-label="Где авторизован">
                ${[['in_tc', 'Шкаф'], ['in_lock', 'Замок']].map(([k, label]) => (isAdmin
                  ? html`<button class="place" aria-pressed=${String(a[k])} onClick=${() => toggle(a, k)}>${label}</button>`
                  : a[k] && html`<span class="place place-static">${label}</span>`))}
              </div>
              ${isAdmin && html`<button class="icon-btn" title="Снять авторизацию" aria-label=${`Снять авторизацию: ${playerName(p)}`} onClick=${() => expel(a)}><${Cross} /></button>`}
            </li>`;
          })}
        </ul>
      </div>
      ${isAdmin && html`<${Picker} st=${st} b=${b} taken=${new Set(auths.map((a) => a.player_id))} />`}
    </div>

    ${dialog === 'rename' && html`<${BuildingDialog} b=${b} onClose=${() => setDialog(null)} />`}
    ${dialog === 'delete' && html`<${Dialog} title=${`Удалить «${b.name}»?`} onClose=${() => setDialog(null)}>
      <p>Список авторизованных в этой постройке исчезнет. Игроки и список за вайп останутся.</p>
      <div class="actions"><button class="btn" onClick=${() => setDialog(null)}>Оставить</button>
        <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.removeBuilding(b.id), 'Постройка удалена')) location.hash = '#/buildings'; }}>Удалить постройку</${Busy}></div>
    </${Dialog}>`}
  </section>`;
}

function Picker({ st, b, taken }) {
  const [q, setQ] = useState('');
  const [where, setWhere] = useState('in_tc');
  const free = st.players.filter((p) => !taken.has(p.id));
  const found = free.filter((p) => matchPlayer(p, q)).sort(byName);
  const add = (p) => attempt(() => store.authorize(b.id, p.id, where !== 'in_lock', where !== 'in_tc'));
  return html`<aside class="picker">
    <h2>Прописать игрока</h2>
    <fieldset class="segments"><legend>Где авторизован</legend>
      ${[['in_tc', 'Шкаф'], ['in_lock', 'Замок'], ['both', 'Оба']].map(([v, label]) => html`<label key=${v}>
        <input type="radio" name="where" checked=${where === v} onChange=${() => setWhere(v)} /><span>${label}</span></label>`)}
    </fieldset>
    <${Search} value=${q} onInput=${setQ} label="Ник или SteamID" />
    <ul class="rows picker-rows">
      ${found.slice(0, 60).map((p) => html`<li key=${p.id}>
        <${Busy} class="pick" onClick=${() => add(p)}>
          <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />
          <span class="who-text"><span class="who-name">${playerName(p)}</span>
            <span class="who-sub">${p.steam_id}</span></span>
          <span class="pick-action">Прописать</span>
        </${Busy}></li>`)}
    </ul>
    ${found.length > 60 && html`<p class="muted">Показаны первые 60. Уточни поиск.</p>`}
    ${!found.length && html`<p class="muted">${!st.players.length ? html`Список игроков пуст. <a href="#/players">Добавь SteamID</a>.`
      : !free.length ? 'Все игроки уже прописаны.' : 'Никого не нашлось. Проверь ник или добавь игрока в общий список.'}</p>`}
  </aside>`;
}

/* ---------- Игроки ---------- */

function PlayersPage({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [rank, setRank] = useState('');
  const [where, setWhere] = useState('');
  const [adding, setAdding] = useState(false);
  const ranks = new Map(st.ranks.map((r) => [r.id, r]));
  const homes = homesByPlayer(st);
  const shown = st.players.filter((p) => matchPlayer(p, q)
    && (!rank || (rank === 'none' ? !p.rank_id : p.rank_id === rank))
    && (!where || (where === 'in' ? homes.has(p.id) : !homes.has(p.id)))).sort(byName);

  return html`<section>
    <header class="page-head"><h1>Игроки</h1><span class="head-count">${st.players.length}</span>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-main" onClick=${() => setAdding(true)}>Добавить игроков</button></div>`}</header>
    ${!st.steamKey && isAdmin && html`<p class="notice">Ключ Steam ещё не подключён, поэтому ники и аватары не загружаются. SteamID уже можно добавлять.</p>`}
    ${st.players.length > 0 && html`<div class="filters">
      <${Search} value=${q} onInput=${setQ} label="Ник, SteamID или ссылка на профиль" />
      <select aria-label="Ранг" value=${rank} onChange=${(e) => setRank(e.target.value)}>
        <option value="">Все ранги</option>
        ${st.ranks.map((r) => html`<option value=${r.id}>${r.name}</option>`)}
        <option value="none">Без ранга</option></select>
      <select aria-label="Авторизация" value=${where} onChange=${(e) => setWhere(e.target.value)}>
        <option value="">Все</option><option value="in">Сейчас прописаны</option><option value="out">Не прописаны</option></select>
    </div>`}
    ${!st.players.length ? html`<div class="empty"><p>${isAdmin ? 'Вставь SteamID или ссылки на профили, можно сразу списком. Они останутся здесь и после вайпа.' : 'Админ ещё не добавил игроков.'}</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск или фильтры.</p>`
      : html`<ul class="rows players">
        ${shown.map((p) => html`<li key=${p.id} class="row">
          <${Who} p=${p} rank=${ranks.get(p.rank_id)} onOpen=${() => open(p.id)} />
          <${Homes} list=${homes.get(p.id)} />
          <span class="cell-hours">${p.rust_hours != null ? `${fmt(p.rust_hours)} ч` : ''}</span>
          <${Bans} p=${p} />
          <button class="steamid" title="Скопировать SteamID" onClick=${() => copy(p.steam_id)}>${p.steam_id}</button>
        </li>`)}</ul>`}
    ${adding && html`<${AddPlayers} st=${st} onClose=${() => setAdding(false)} />`}
  </section>`;
}

function homesByPlayer(st) {
  const names = new Map(st.buildings.map((b) => [b.id, b.name]));
  const map = new Map();
  for (const a of st.authorizations) {
    if (!names.has(a.building_id)) continue;
    if (!map.has(a.player_id)) map.set(a.player_id, []);
    map.get(a.player_id).push({ id: a.building_id, name: names.get(a.building_id) });
  }
  return map;
}

const Homes = ({ list }) => html`<span class="homes">${list
  ? list.map((h) => html`<a key=${h.id} class="home" href=${`#/buildings/${h.id}`}>${h.name}</a>`)
  : html`<span class="muted">Не прописан</span>`}</span>`;

function Bans({ p }) {
  const parts = [];
  if (p.vac_bans) parts.push(`VAC: ${p.vac_bans}`);
  if (p.game_bans) parts.push(`Игровых банов: ${p.game_bans}`);
  if (!parts.length) return html`<span class="bans"></span>`;
  return html`<span class="bans bans-has" title=${`Последний: ${p.days_since_ban} дн. назад`}>${parts.join(', ')}</span>`;
}

function AddPlayers({ st, onClose }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(null);
  const parsed = useMemo(() => parseSteamList(text), [text]);
  const total = parsed.ids.length + parsed.names.length;
  const save = async () => {
    setProblem(null);
    const ids = new Set(parsed.ids);
    const lost = [...parsed.bad];
    if (parsed.names.length) {
      const found = await attempt(() => store.resolveNames(parsed.names));
      if (!found) return;
      for (const n of parsed.names) found[n] ? ids.add(found[n]) : lost.push(`steamcommunity.com/id/${n}`);
    }
    if (ids.size) {
      const added = await attempt(() => store.addPlayers([...ids]));
      if (!added) return;
      const same = ids.size - added.length;
      toast(`Добавлено: ${added.length}${same ? `, уже были в списке: ${same}` : ''}`);
      if (added.length) attempt(() => store.syncSteam(added.map((a) => a.steam_id)));
    }
    if (lost.length) { setProblem(lost); setText(lost.join('\n')); } else onClose();
  };
  return html`<${Dialog} title="Добавить игроков" onClose=${onClose}>
    <label class="field"><span>SteamID или ссылки на профили</span>
      <textarea rows="7" autofocus spellcheck="false" value=${text} onInput=${(e) => setText(e.target.value)}
        placeholder=${'76561190000000000\nhttps://steamcommunity.com/id/nickname'}></textarea>
      <small>Можно сразу несколько: через пробел, запятую или с новой строки.</small></label>
    ${problem && html`<p class="notice">Не удалось распознать: ${problem.length}. Исправь эти строки или закрой окно. Остальные уже добавлены.</p>`}
    <div class="actions"><span class="muted">${total ? `Распознано: ${total}` : ''}${parsed.bad.length ? `${total ? ', н' : 'Н'}е распознано: ${parsed.bad.length}` : ''}</span>
      <${Busy} class="btn btn-main" disabled=${!total} onClick=${save}>Добавить игроков</${Busy}></div>
  </${Dialog}>`;
}

function PlayerCard({ st, id, isAdmin, isOwner, onClose }) {
  const p = st.players.find((x) => x.id === id);
  const [form, setForm] = useState(() => p && ({ alias: p.alias || '', rank_id: p.rank_id || '', rank_locked: !!p.rank_locked, discord: p.discord_id || '', note: p.note || '' }));
  const [asking, setAsking] = useState(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => { if (!p) onClose(); }, [!p]);
  if (!p) return null;
  const rank = st.ranks.find((r) => r.id === p.rank_id);
  const homes = homesByPlayer(st).get(p.id);
  const log = st.wipe_log.filter((l) => l.player_id === p.id);
  const field = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.target.value }) });
  const save = async () => {
    const d = parseDiscord(form.discord);
    if (d.bad) return toast('Нужен числовой ID Discord или ссылка вида discord.com/users/…', { error: true });
    if (await attempt(() => store.update('players', { id: p.id }, {
      alias: form.alias.trim() || null, rank_id: form.rank_id || null, rank_locked: !!d.id && form.rank_locked,
      discord_id: d.id, note: form.note.trim() || null,
    }), 'Карточка сохранена')) {
      if (d.id && d.id !== p.discord_id) store.syncDiscord(true).catch((e) => toast(e.message, { error: true }));
      onClose();
    }
  };
  const mapped = st.ranks.some((r) => r.discord_role_id);
  return html`<${Dialog} title=${playerName(p)} onClose=${onClose} wide>
    <div class="card-top">
      <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} />
      <dl class="facts">
        ${p.alias && p.nickname && html`<div><dt>Ник в Steam</dt><dd>${p.nickname}</dd></div>`}
        <div><dt>Статус</dt><dd><${Status} p=${p} /></dd></div>
        <div><dt>SteamID</dt><dd><button class="steamid" title="Скопировать SteamID" onClick=${() => copy(p.steam_id)}>${p.steam_id}</button></dd></div>
        <div><dt>Часов в Rust</dt><dd>${p.rust_hours != null ? fmt(p.rust_hours) : 'Скрыто или неизвестно'}</dd></div>
        ${p.steam_created_at && html`<div><dt>Аккаунт создан</dt><dd>${new Date(p.steam_created_at).getFullYear()}</dd></div>`}
        ${p.vac_bans != null && html`<div><dt>Баны</dt><dd>${p.vac_bans || p.game_bans ? html`<${Bans} p=${p} />, последний ${p.days_since_ban} дн. назад` : 'Нет'}</dd></div>`}
        <div><dt>Прописан сейчас</dt><dd><${Homes} list=${homes} /></dd></div>
        <div><dt>За этот вайп</dt><dd>${log.length ? log.map((l) => l.building_name).join(', ') : 'Не был авторизован'}</dd></div>
        ${p.discord_id && html`<div><dt>Discord</dt><dd>${p.discord_nick || 'Привязан'}${p.in_discord === false && html`, <span class="gone">нет на сервере</span>`}</dd></div>`}
        ${!isAdmin && rank && html`<div><dt>Ранг</dt><dd><${Rank} rank=${rank} /></dd></div>`}
        ${!isAdmin && p.note && html`<div><dt>Заметка</dt><dd class="note">${p.note}</dd></div>`}
      </dl>
    </div>
    <p class="card-links">
      <a href=${`https://steamcommunity.com/profiles/${p.steam_id}`} target="_blank" rel="noopener noreferrer">Профиль Steam</a>
      ${p.discord_id && html`<a href=${`https://discord.com/users/${p.discord_id}`} target="_blank" rel="noopener noreferrer">Профиль Discord</a>`}
    </p>
    ${isAdmin && html`<div class="card-form">
      <label class="field"><span>Имя на сайте</span><input maxlength="60" placeholder=${p.nickname || 'Как в Steam'} ...${field('alias')} /></label>
      <div class="field"><label class="field"><span>Ранг</span><select value=${form.rank_id} onChange=${(e) => setForm({ ...form, rank_id: e.target.value, rank_locked: true })}>
        <option value="">Без ранга</option>${st.ranks.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></label>
        ${mapped && form.discord.trim() && html`<label class="check"><input type="checkbox" checked=${form.rank_locked} onChange=${(e) => setForm({ ...form, rank_locked: e.target.checked })} /><span>Закрепить: роли Discord не меняют ранг</span></label>`}</div>
      <div class="field field-full"><label class="field"><span>Discord: ID или ссылка на профиль</span><input inputmode="url" placeholder="123456789012345678" ...${field('discord')} /></label>
        ${picking ? html`<${MemberPicker} st=${st} self=${p.id} hint=${p.nickname} onPick=${(m) => { setForm({ ...form, discord: m.id }); setPicking(false); }} />`
          : st.discordBot && html`<button type="button" class="link" onClick=${() => setPicking(true)}>Выбрать с сервера Discord</button>`}</div>
      <label class="field field-full"><span>Заметка</span><textarea rows="3" maxlength="2000" ...${field('note')}></textarea></label>
    </div>
    <div class="actions">
      ${isOwner && (asking
        ? html`<${Busy} class="btn btn-danger" onClick=${() => attempt(() => store.removePlayer(p.id), 'Игрок удалён')}>Точно удалить игрока</${Busy}>`
        : html`<button class="btn btn-quiet" onClick=${() => setAsking(true)}>Удалить из базы</button>`)}
      <${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div>`}
  </${Dialog}>`;
}

function MemberPicker({ st, self, hint, onPick }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { store.discordMembers().then(setList, (e) => { toast(e.message, { error: true }); setList([]); }); }, []);
  if (!list) return html`<p class="muted">Загружаю участников…</p>`;
  const taken = new Set(st.players.filter((p) => p.id !== self && p.discord_id).map((p) => p.discord_id));
  const low = (s) => (s || '').toLowerCase();
  const has = (m, t) => low(m.nick).includes(t) || low(m.username).includes(t);
  const near = low(hint);
  const found = list.filter((m) => !taken.has(m.id) && has(m, low(q.trim())))
    .sort((a, b) => (near ? has(b, near) - has(a, near) : 0) || a.nick.localeCompare(b.nick, 'ru'));
  return html`<div class="members">
    <${Search} value=${q} onInput=${setQ} label="Ник в Discord" autofocus />
    <ul class="picker-rows">${found.slice(0, 40).map((m) => html`<li key=${m.id}><button type="button" class="pick" onClick=${() => onPick(m)}>
      <${Avatar} src=${m.avatar} name=${m.nick} /><span class="who-text"><span class="who-name">${m.nick}</span><span class="who-sub">${m.username}</span></span>
      <span class="pick-action">Выбрать</span></button></li>`)}</ul>
    ${found.length > 40 && html`<p class="muted">Показаны первые 40 из ${found.length}. Уточни поиск.</p>`}
    ${!found.length && html`<p class="muted">Свободных участников с таким ником нет.</p>`}
  </div>`;
}

/* ---------- За вайп ---------- */

function WipePage({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  const ranks = new Map(st.ranks.map((r) => [r.id, r]));
  const now = homesByPlayer(st);
  const seen = new Map();
  for (const l of st.wipe_log) {
    if (!seen.has(l.player_id)) seen.set(l.player_id, { first: l.first_at, places: [] });
    seen.get(l.player_id).places.push(l.building_name);
  }
  const all = st.players.filter((p) => seen.has(p.id));
  const shown = all.filter((p) => matchPlayer(p, q)).sort((a, b) => seen.get(a.id).first.localeCompare(seen.get(b.id).first));
  return html`<section>
    <header class="page-head"><h1>За вайп</h1><span class="head-count">${all.length}</span>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-danger" onClick=${() => setAsking(true)}>Начать новый вайп</button></div>`}</header>
    <p class="lead">Все, кто был авторизован хотя бы раз с ${fmtDate(st.settings.wipe_started_at)}.</p>
    ${all.length > 0 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник или SteamID" /></div>`}
    ${!all.length ? html`<div class="empty"><p>Пока никого. Люди попадают сюда сами, как только их прописывают в постройке.</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск.</p>`
      : html`<ul class="rows wipe">
        ${shown.map((p) => html`<li key=${p.id} class="row">
          <${Who} p=${p} rank=${ranks.get(p.rank_id)} onOpen=${() => open(p.id)} />
          <span class="wipe-places">${seen.get(p.id).places.join(', ')}</span>
          <span class="muted">${fmtDate(seen.get(p.id).first)}</span>
          <span class=${`now ${now.has(p.id) ? 'now-in' : ''}`}>${now.has(p.id) ? 'Сейчас прописан' : 'Уже выписан'}</span>
        </li>`)}</ul>`}
    ${asking && html`<${Dialog} title="Начать новый вайп?" onClose=${() => setAsking(false)}>
      <p>Будут удалены без возможности вернуть:</p>
      <ul class="plain">
        <li>постройки: ${st.buildings.length}</li>
        <li>текущие авторизации: ${st.authorizations.length}</li>
        <li>список за вайп: ${people(all.length)}</li></ul>
      <p>База игроков (${st.players.length}), ранги и доступы останутся.</p>
      <div class="actions"><button class="btn" onClick=${() => setAsking(false)}>Отмена</button>
        <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.resetWipe(), 'Новый вайп начат')) setAsking(false); }}>Начать новый вайп</${Busy}></div>
    </${Dialog}>`}
  </section>`;
}

/* ---------- Настройки ---------- */

function SettingsPage({ st, isOwner }) {
  return html`<section class="settings">
    <header class="page-head"><h1>Настройки</h1></header>
    <${AccessList} st=${st} isOwner=${isOwner} />
    <${RanksEditor} st=${st} />
    <${DiscordBlock} st=${st} />
    <${UpkeepEditor} key=${UPKEEP.map(([k]) => st.settings[k]).join()} s=${st.settings} />
  </section>`;
}

function AccessList({ st, isOwner }) {
  const order = { pending: 0, owner: 1, admin: 2, viewer: 3 };
  const list = [...st.profiles].sort((a, b) => order[a.access] - order[b.access] || a.display_name.localeCompare(b.display_name, 'ru'));
  const change = (p, access) => attempt(() => store.setAccess(p.id, access), `${p.display_name}: ${ACCESS[access].toLowerCase()}`);
  return html`<div class="block">
    <h2>Доступ к сайту</h2>
    <p class="muted">Участник смотрит, админ редактирует. Админов назначает только владелец.</p>
    <ul class="rows">${list.map((p) => {
      const fixed = p.access === 'owner' || p.id === st.me.id || (!isOwner && p.access === 'admin');
      return html`<li key=${p.id} class="row">
        <span class="who who-static"><${Avatar} src=${p.avatar_url} name=${p.display_name || '?'} /><span class="who-text"><span class="who-name">${p.display_name}</span></span></span>
        ${fixed ? html`<span class="access-fixed">${ACCESS[p.access]}</span>`
          : p.access === 'pending' ? html`<${Busy} class="btn btn-main" onClick=${() => change(p, 'viewer')}>Одобрить</${Busy}>`
          : html`<select aria-label=${`Доступ: ${p.display_name}`} value=${p.access} onChange=${async (e) => {
              const el = e.target;
              if (!await change(p, el.value)) el.value = p.access;
            }}>
              <option value="viewer">Участник</option>
              ${isOwner && html`<option value="admin">Админ</option>`}
              <option value="pending">Закрыть доступ</option></select>`}
      </li>`;
    })}</ul>
  </div>`;
}

function RanksEditor({ st }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#c96a3a');
  const [asking, setAsking] = useState(null);
  const count = (r) => st.players.filter((p) => p.rank_id === r.id).length;
  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const sort = Math.max(0, ...st.ranks.map((r) => r.sort)) + 1;
    if (await attempt(() => store.insert('ranks', { name: name.trim(), color, sort }), 'Ранг добавлен')) setName('');
  };
  const roles = [...st.discord_roles].sort((a, b) => b.position - a.position);
  const roleOf = new Map(roles.map((r) => [r.id, r]));
  const used = new Set(st.ranks.map((r) => r.discord_role_id).filter(Boolean));
  const resync = () => store.syncDiscord(true).catch((e) => toast(e.message, { error: true }));
  const reorder = async (ids) => {
    for (const [i, id] of ids.entries()) {
      if (st.ranks.find((r) => r.id === id)?.sort !== i) await store.update('ranks', { id }, { sort: i });
    }
  };
  const lift = (i) => attempt(async () => {
    const ids = st.ranks.map((r) => r.id);
    [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
    await reorder(ids);
    resync();
  });
  // Новый ранг встаёт на то же место, что и роль в Discord
  const addRole = (role) => attempt(async () => {
    const [made] = await store.insert('ranks', { name: role.name.slice(0, 40), color: role.color || '#b9a58c', sort: st.ranks.length, discord_role_id: role.id });
    const ids = st.ranks.map((r) => r.id);
    const at = st.ranks.findIndex((r) => (roleOf.get(r.discord_role_id)?.position ?? Infinity) < role.position);
    ids.splice(at < 0 ? ids.length : at, 0, made.id);
    await reorder(ids);
    resync();
  }, 'Ранг добавлен');
  const edit = (r, patch) => attempt(() => store.update('ranks', { id: r.id }, patch), 'Ранг сохранён');
  return html`<div class="block">
    <h2>Ранги</h2>
    <p class="muted">Ранг не даёт прав на сайте. Если у человека несколько ролей, он получит ранг, который стоит выше.</p>
    <ul class="rows">${st.ranks.map((r, i) => html`<li key=${r.id} class="row rank-row">
      <input type="color" aria-label=${`Цвет: ${r.name}`} value=${r.color} onChange=${(e) => edit(r, { color: e.target.value })} />
      <input class="rank-input" aria-label="Название ранга" maxlength="40" value=${r.name} onChange=${(e) => {
        const v = e.target.value.trim();
        if (v && v !== r.name) edit(r, { name: v }); else e.target.value = r.name;
      }} />
      <button class="icon-btn" disabled=${!i} title="Поднять выше" aria-label=${`Поднять выше: ${r.name}`} onClick=${() => lift(i)}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 10l5-5 5 5" stroke="currentColor" stroke-width="1.8" fill="none" /></svg></button>
      <span class="rank-line">
      ${roles.length > 0 && html`<select aria-label=${`Роль Discord для ранга ${r.name}`} value=${r.discord_role_id || ''} onChange=${async (e) => { if (await edit(r, { discord_role_id: e.target.value || null })) resync(); }}>
        <option value="">Без роли Discord</option>
        ${roles.filter((d) => d.id === r.discord_role_id || !used.has(d.id)).map((d) => html`<option value=${d.id}>${d.name}</option>`)}</select>`}
      <span class="muted">${people(count(r))}</span>
      ${asking === r.id
        ? html`<${Busy} class="btn btn-danger" onClick=${() => attempt(() => store.remove('ranks', { id: r.id }), 'Ранг удалён')}>Точно удалить</${Busy}>`
        : html`<button class="btn btn-quiet" onClick=${() => setAsking(r.id)}>Удалить</button>`}</span>
    </li>`)}</ul>
    ${roles.length > 0 && html`<label class="field rank-from"><span>Добавить ранг из роли Discord</span>
      <select value="" onChange=${(e) => { const role = roleOf.get(e.target.value); e.target.value = ''; if (role) addRole(role); }}>
        <option value="">Выбери роль</option>
        ${roles.filter((d) => !used.has(d.id)).map((d) => html`<option value=${d.id}>${d.name}</option>`)}</select></label>`}
    <form class="rank-add" onSubmit=${add}>
      <input type="color" aria-label="Цвет нового ранга" value=${color} onInput=${(e) => setColor(e.target.value)} />
      <input aria-label="Название нового ранга" placeholder="Ранг без Discord" maxlength="40" value=${name} onInput=${(e) => setName(e.target.value)} />
      <button class="btn">Добавить ранг</button></form>
  </div>`;
}

function DiscordBlock({ st }) {
  const s = st.settings;
  const linked = st.players.filter((p) => p.discord_id).length;
  return html`<div class="block">
    <h2>Discord</h2>
    ${!st.discordBot ? html`<p class="muted">Бот ещё не подключён.</p>`
      : s.discord_error ? html`<p class="notice">${s.discord_error}.</p>`
      : s.discord_synced_at ? html`<p class="muted">Сервер ${s.discord_guild_name}. Обновлено ${fmtDate(s.discord_synced_at)}, дальше само каждые 5 минут.</p>`
      : html`<p class="muted">Роли ещё не загружались.</p>`}
    <p>Привязано к Discord: ${linked} из ${st.players.length}. Привязать можно в карточке игрока.</p>
    <label class="check"><input type="checkbox" checked=${s.auto_access} onChange=${async (e) => {
      const el = e.target, on = el.checked;
      if (await attempt(() => store.update('settings', { id: true }, { auto_access: on }), on ? 'Автоматический доступ включён' : 'Автоматический доступ выключен')) {
        if (on) store.syncDiscord(true).catch((x) => toast(x.message, { error: true }));
      } else el.checked = !on;
    }} /><span>Открывать просмотр автоматически тем, у кого есть роль из списка рангов. Когда роль снимут, доступ закроется. Кого одобрили или закрыли вручную, это не касается.</span></label>
    <${Busy} class="btn" onClick=${() => attempt(() => store.syncDiscord(true), 'Роли обновлены')}>Обновить сейчас</${Busy}>
  </div>`;
}

const UPKEEP = [['free_players', 'Игроков без надбавки', 1], ['mid_players', 'Следующих игроков по первой ставке', 1],
    ['mid_rate', 'Первая ставка, % за каждого', 0.5], ['high_rate', 'Вторая ставка, % за каждого', 0.5], ['max_percent', 'Максимум, %', 1]];

function UpkeepEditor({ s }) {
  const keys = UPKEEP;
  const [form, setForm] = useState(() => Object.fromEntries(keys.map(([k]) => [k, s[k]])));
  const changed = keys.some(([k]) => Number(form[k]) !== Number(s[k]));
  const save = (e) => {
    e.preventDefault();
    return attempt(() => store.update('settings', { id: true }, Object.fromEntries(keys.map(([k]) => [k, Number(form[k])]))), 'Расчёт сохранён');
  };
  return html`<div class="block">
    <h2>Расчёт надбавки</h2>
    <p class="muted">Сейчас стоят правила обычного сервера: 4 бесплатно, 6 по 2%, дальше по 4%. Меняй, если на вашем сервере другие.</p>
    <form class="upkeep-form" onSubmit=${save}>
      ${keys.map(([k, label, step]) => html`<label class="field" key=${k}><span>${label}</span>
        <input type="number" min="0" step=${step} required value=${form[k]} onInput=${(e) => setForm({ ...form, [k]: e.target.value })} /></label>`)}
      <button class="btn btn-main" disabled=${!changed}>Сохранить расчёт</button></form>
  </div>`;
}

/* ---------- Вход и каркас ---------- */

function Gate({ children }) {
  return html`<main class="gate"><div class="gate-panel"><p class="wordmark wordmark-big">SPQR</p>${children}</div></main>`;
}

function SignIn({ st }) {
  return html`<${Gate}>
    <h1>Учёт клана в Rust</h1>
    ${st.signInError && html`<p class="notice">${st.signInError}</p>`}
    ${st.discordReady === false
      ? html`<p>Вход через Discord ещё не подключён. Пока можно посмотреть сайт на вымышленных данных.</p>`
      : html`<p>Войди через Discord. Списки откроются, когда админ одобрит заявку.</p>
        <${Busy} class="btn btn-main" onClick=${() => attempt(() => store.signIn())}>Войти через Discord</${Busy}>`}
    <p><a href="?demo">Открыть пример</a></p>
  </${Gate}>`;
}

function Pending({ st }) {
  return html`<${Gate}>
    <h1>Заявка отправлена</h1>
    <p>${st.me ? `Ты вошёл как ${st.me.display_name}. ` : ''}Попроси админа клана одобрить доступ. Страница откроется сама.</p>
    <button class="btn" onClick=${() => store.signOut()}>Выйти</button>
  </${Gate}>`;
}

const TABS = [['buildings', 'Постройки'], ['players', 'Игроки'], ['wipe', 'За вайп'], ['settings', 'Настройки']];

function App() {
  const st = useStore();
  const route = useRoute();
  const [card, setCard] = useState(null);
  useEffect(() => { store.start(); }, []);
  useEffect(() => setCard(null), [route]);

  let body;
  if (st.phase === 'loading') body = html`<${Gate}><p class="muted">Загрузка…</p></${Gate}>`;
  else if (st.phase === 'signin') body = html`<${SignIn} st=${st} />`;
  else if (st.phase === 'pending') body = html`<${Pending} st=${st} />`;
  else if (st.phase === 'error') body = html`<${Gate}><h1>Не удалось загрузить данные</h1><p>${st.error}</p>
    <button class="btn btn-main" onClick=${() => location.reload()}>Повторить</button></${Gate}>`;
  else {
    const isOwner = st.me.access === 'owner';
    const isAdmin = isOwner || st.me.access === 'admin';
    const tabs = TABS.filter(([k]) => k !== 'settings' || isAdmin);
    const tab = tabs.some(([k]) => k === route[0]) ? route[0] : 'buildings';
    const waiting = isAdmin ? st.profiles.filter((p) => p.access === 'pending').length : 0;
    const page = { st, isAdmin, isOwner, open: setCard };
    body = html`
      <header class="top"><div class="top-in">
        <a class="wordmark" href="#/buildings" aria-label="SPQR, на главную">SPQR</a>
        <nav class="tabs" aria-label="Разделы">${tabs.map(([k, label]) => html`<a key=${k} href=${`#/${k}`} aria-current=${k === tab ? 'page' : null}>${label}${k === 'settings' && waiting > 0 && html`<span class="badge" title="Ждут одобрения">${waiting}</span>`}</a>`)}</nav>
        <div class="me"><span>${st.me.display_name}</span>
          <button class="link" onClick=${() => store.signOut()}>${demo ? 'Войти через Discord' : 'Выйти'}</button></div>
      </div></header>
      ${demo && html`<p class="demo-bar">Это пример с вымышленными людьми. Изменения пропадут после обновления страницы. <a href="./">Войти на настоящий сайт</a></p>`}
      <main class="page">
        ${tab === 'buildings' && html`<${BuildingsPage} ...${page} id=${route[1]} />`}
        ${tab === 'players' && html`<${PlayersPage} ...${page} />`}
        ${tab === 'wipe' && html`<${WipePage} ...${page} />`}
        ${tab === 'settings' && html`<${SettingsPage} ...${page} />`}
      </main>
      ${card && html`<${PlayerCard} key=${card} id=${card} ...${page} onClose=${() => setCard(null)} />`}`;
  }
  return html`${body}<${Toasts} />`;
}

render(html`<${App} />`, document.getElementById('app'));
