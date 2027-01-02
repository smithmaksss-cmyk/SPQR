import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { LiveStore } from './store.js';
import { playerName, playerAvatar, topTitle, steamStatus, whereabouts, fmt, hits } from './logic.js';

const params = new URLSearchParams(location.search);
// Возврат со страницы Steam: код забираем из адреса сразу, чтобы он там не остался
const fromSteam = new URLSearchParams(location.hash.slice(1));
export const steamBack = fromSteam.has('steam') || fromSteam.has('steam_error')
  ? { code: fromSteam.get('steam'), n: fromSteam.get('n'), error: fromSteam.get('steam_error') } : null;
if (steamBack) history.replaceState(null, '', `${location.pathname}#/me`);
export const demo = params.has('demo');
export const store = demo
  ? new (await import('./demo.js')).DemoStore(params.get('demo'))
  : new LiveStore();

export const byName = (a, b) => playerName(a).localeCompare(playerName(b), 'ru');

let toastFn = () => {};
export const toast = (text, opts = {}) => toastFn({ text, ...opts });
export const fail = (e) => toast(e.message, { error: true });
// Выполняет действие и показывает ошибку, если оно не удалось
export async function attempt(fn, ok) {
  try {
    const r = await fn();
    if (ok) toast(ok);
    return r ?? true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export function useStore() {
  const [, bump] = useState(0);
  useEffect(() => store.subscribe(() => bump((n) => n + 1)), []);
  return store.state;
}

// Плавная смена вида: браузер сам перетекает из старого кадра в новый.
// Где это не поддерживается или движение отключено в системе, меняем сразу
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export function smooth(change, kind = 'part') {
  // Поверх открытого окна снимок страницы не делаем: шапка сайта на миг легла бы на окно
  if (!document.startViewTransition || calm.matches || document.hidden || document.querySelector('dialog[open]')) return change();
  document.documentElement.dataset.move = kind;
  const t = document.startViewTransition(() => new Promise((ok) => { change(); setTimeout(ok); }));
  t.ready.catch(() => {});
  t.finished.catch(() => {});
}

export function useRoute() {
  const read = () => (/^#\/?/.test(location.hash) ? location.hash.replace(/^#\/?/, '').split('/') : ['']);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const chat = (h) => /^#\/(chat\/|discord\/chat|discord$)/.test(h);
    const tube = (h) => /^#\/youtube/.test(h);
    let last = location.hash;
    const on = () => {
      const go = () => { setRoute(read()); scrollTo(0, 0); };
      // Внутри чата меняется только лента, вся страница стоит на месте
      if ((chat(last) && chat(location.hash)) || (tube(last) && tube(location.hash))) go(); else smooth(go, 'page');
      last = location.hash;
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function Toasts() {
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
      ${item.undo && html`<button class="link" onClick=${() => { setItem(null); item.undo(); }}>${item.undoText || 'Вернуть'}</button>`}
    </div>`}
  </div>`;
}

export function Dialog({ title, onClose, children, wide }) {
  const ref = useRef();
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { ref.current.showModal(); }, []);
  const close = () => {
    if (calm.matches) return onClose();
    setLeaving(true);
    setTimeout(onClose, 120);
  };
  return html`<dialog ref=${ref} class=${`${wide ? 'wide' : ''} ${leaving ? 'leaving' : ''}`} aria-label=${title}
      onCancel=${(e) => { e.preventDefault(); close(); }}
      onMouseDown=${(e) => { if (e.target === ref.current) close(); }}>
    <div class="dialog-body">
      <header class="dialog-head"><h2>${title}</h2>
        <button class="icon-btn" aria-label="Закрыть" onClick=${close}><${Cross} /></button></header>
      ${children}
    </div>
  </dialog>`;
}

export const Cross = () => html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" /></svg>`;

export function Busy({ onClick, children, ...rest }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  return html`<button type="button" ...${rest} disabled=${busy || rest.disabled} onClick=${async () => {
    setBusy(true);
    try { await onClick(); } finally { if (alive.current) setBusy(false); }
  }}>${children}</button>`;
}

export function Confirm({ ask, sure, onYes, cls = 'btn-quiet', disabled }) {
  const [asking, setAsking] = useState(false);
  return asking
    ? html`<${Busy} class="btn btn-danger" onClick=${async () => { await onYes(); setAsking(false); }}>${sure}</${Busy}>`
    : html`<button type="button" class=${`btn ${cls}`} disabled=${disabled} onClick=${() => setAsking(true)}>${ask}</button>`;
}

export function Avatar({ src, name }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) return html`<img class="avatar" src=${src} alt="" loading="lazy" onError=${() => setBroken(true)} />`;
  return html`<span class="avatar avatar-text" aria-hidden="true">${!name || /^\d+$/.test(name) ? '?' : [...name][0].toUpperCase()}</span>`;
}

export function Rank({ rank }) {
  if (!rank) return null;
  return html`<span class="rank" style=${{ '--rank': rank.color }}>${rank.name}</span>`;
}

// Звание в рамке своего цвета
export const Title = ({ name, color }) => html`<span class="title" style=${{ '--rank': color || '#a3a7b2' }}>${name}</span>`;
// Старшее звание игрока по его ролям в Discord
export function playerTitle(p) {
  const m = p.discord_id && store.state.discord_members.find((x) => x.id === p.discord_id);
  return m ? topTitle(store.state.discord_roles.filter((r) => m.roles.includes(r.id))) : null;
}

// Что человек делает в Steam, база отдаёт только админам
export function Status({ p }) {
  if (!('persona_state' in p)) return null;
  const s = steamStatus(p);
  return html`<span class=${`status status-${s.kind}`} title=${s.kind === 'game' && p.game_name ? `Играет в ${p.game_name}` : s.text}><span>${s.text}</span></span>`;
}

// Ники в Steam и Telegram под именем, каждый целиком и на своём месте
export const Aka = ({ name, steam, tg }) => { const t = tg && (tg.username ? `@${tg.username}` : tg.name); return (steam && steam !== name) || t ? html`<span class="who-aka">${steam && steam !== name && html`<span>Steam: ${steam}</span>`}${t && html`<span>Telegram: ${t}</span>`}</span>` : null; };
export function Who({ p, rank, onOpen, sub, tag }) {
  const name = playerName(p);
  return html`<button class="who" onClick=${onOpen} title="Открыть карточку">
    <${Avatar} src=${playerAvatar(p)} name=${name} key=${playerAvatar(p)} />
    <span class="who-text">
      <span class="who-name">${name}${tag && html`<span class="who-tag">${tag}</span>`}</span>
      ${p.discord_id && !p.main_id && html`<${Aka} name=${name} steam=${p.nickname} tg=${store.state.tgNames?.[p.discord_id]} />`}<span class="who-sub">${sub ?? html`<${Rank} rank=${playerTitle(p) || rank} /><${Status} p=${p} />${p.in_discord === false && html`<span class="gone">Нет в Discord</span>`}`}</span>
    </span>
  </button>`;
}

export function Where({ p }) {
  const w = whereabouts(p);
  if (!w) return html`<span class="where muted"></span>`;
  return html`<span class="where" title=${w.name}><span class=${w.now ? 'status-rust' : 'muted'}>${w.now ? 'Сейчас' : w.when}</span> ${w.name}</span>`;
}

export function Bans({ p }) {
  const parts = [];
  if (p.vac_bans) parts.push(`VAC: ${p.vac_bans}`);
  if (p.game_bans) parts.push(`Игровых банов: ${p.game_bans}`);
  if (!parts.length) return html`<span class="bans"></span>`;
  return html`<span class="bans bans-has" title=${`Последний: ${p.days_since_ban} дн. назад`}>${parts.join(', ')}</span>`;
}

export function Search({ value, onInput, label, autofocus }) {
  return html`<input class="search" type="search" value=${value} placeholder=${label} aria-label=${label}
    autocomplete="off" spellcheck="false" autofocus=${autofocus} onInput=${(e) => onInput(e.target.value)} />`;
}

export const hours = (n) => (n == null ? '' : `${fmt(n)}\u00a0ч`);
export const copy = (text, ok = 'SteamID скопирован') => navigator.clipboard.writeText(text)
  .then(() => { toast(ok); return true; }, () => { toast('Браузер не дал скопировать', { error: true }); return false; });

export function SubNav({ items, current }) {
  const nav = useRef();
  // На телефоне подвозим открытый раздел в видимую часть
  useEffect(() => {
    const el = nav.current.querySelector('[aria-current]');
    if (el) nav.current.scrollLeft = el.offsetLeft - nav.current.offsetLeft - (nav.current.clientWidth - el.offsetWidth) / 2;
  }, [current]);
  return html`<nav class="subnav" ref=${nav} aria-label="Подразделы">${items.map(([href, label, n]) => html`<a key=${href} href=${`#/${href}`} aria-current=${href === current ? 'page' : null}>${label}${n != null && html` <span class="tab-num">${n}</span>`}${href === current && html`<i class="line subline"></i>`}</a>`)}</nav>`;
}

// Текст, в котором ссылки можно нажать
export const Linkify = ({ text }) => String(text || '').split(/(https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]])/).map((bit, i) => (i % 2
  ? html`<a href=${bit} target="_blank" rel="noopener noreferrer">${bit.replace(/^https?:\/\/(www\.)?/, '')}</a>` : bit));

// Текст с подсветкой найденного одним куском. words: результат seek, links: ссылки нажимаются
const bits = (text, words) => (words?.on ? hits(text, words.words).map(([bit, on]) => (on ? html`<mark>${bit}</mark>` : bit)) : text);
export const Hit = ({ text, words, links }) => html`<span class="hit">${!links ? bits(text || '', words) : String(text || '').split(/(https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]])/).map((bit, i) => (i % 2
  ? html`<a href=${bit} target="_blank" rel="noopener noreferrer">${bits(bit.replace(/^https?:\/\/(www\.)?/, ''), words)}</a>` : bits(bit, words)))}</span>`;

// Иконки одной толщины линий, рисованы на сетке 24
const ICONS = {
  tracker: 'M12 4.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15zM12 2v5M12 17v5M2 12h5M17 12h5',
  players: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.4a3.5 3.5 0 0 1 0 6.2M18 14.4c2.2.8 3.5 2.8 3.5 5.6',
  wipe: 'M7 4h10v5a5 5 0 0 1-10 0V4zM7 5.5H3.5V7A3.5 3.5 0 0 0 7 10.5M17 5.5h3.5V7a3.5 3.5 0 0 1-3.5 3.5M12 14v3.5M8 20.5h8M9.5 17.5h5v3h-5z',
  chronicle: 'M7 3.5h12.5v14a3 3 0 0 1-3 3H6.5M7 3.5a2.5 2.5 0 0 0-2.5 2.5v11.5M4.5 17.5a3 3 0 0 0 3 3M4.5 17.5h9v1a2 2 0 0 0 2 2M10.5 8h5.5M10.5 12h5.5',
  hq: 'M6 21.5V2.5M6 4h13l-3.5 4.5L19 13H6',
  telegram: 'M3 11.5L21 4l-3 16-6.500-4.500L8.500 19v-5L18 7 6.500 12.800z',
  discord: 'M4 5h16v11.5h-8.5L7 20.5v-4H4zM8.5 10.750h.01M12 10.750h.01M15.5 10.750h.01',
  enemies: 'M4 3.5l11.5 11.5M20 3.5L8.5 15M13 17.5l4.5-4.5M11 17.5L6.5 13M15.750 15.250l4 4.250M8.250 15.250l-4 4.250',
  youtube: 'M3 7.5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM10 8.750v6.500l5.250-3.250z',
  support: 'M12 20C5 15.5 3.5 12 3.5 9a4.3 4.3 0 0 1 8.5-1.2A4.3 4.3 0 0 1 20.5 9c0 3-1.5 6.5-8.5 11z',
  tickets: 'M4 5h16v11H11l-4.500 4v-4H4zM8.5 9h7M8.5 12h4.500',
  raid: 'M11 8.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM14.500 9.500l2-2M16.500 7.500c0-2 1-3.500 3-3.500M20.500 7.500h.01M19 10h.01',
  genes: 'M12 21v-9M12 13c-4.500 0-7-2.500-7-7 4.500 0 7 2.500 7 7zM12 11c0-4 2.500-6.500 7-6.500 0 4-2.500 6.500-7 6.500z',
  meets: 'M4 6h16v14H4zM4 10.500h16M8.500 3.500v4M15.500 3.500v4M8.500 15.500l2.500 2.250 4.500-4.250',
  recycle: 'M9 5l3-1.500 3 1.500 2 3.500M18.500 12l1.500 3-1.500 3.500H15M9 18.500H5.500L4 15l2-3.500M17.500 5.500l-.5 3-3-.5M16.500 16.500l-2 2 2 2M3.500 12.500l2.500-1.500 1.500 2.500',
  cams: 'M4 5l13 3.500-1.500 5.500L2.500 10.500zM17 9.500l4 1-1 3.500-4-1M8 12.500l-1.500 5.500H3M3 15.500v5',
  manage: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  auth: 'M8 11a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM11.250 12.250L20 3.5M16.5 7l3 3M14 9.5l2 2',
  ext: 'M9 5H5v14h14v-4M13 5h6v6M19 5l-9 9',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  right: 'M9 6l6 6-6 6',
  clock: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 7.500V12l3 2',
  dev: 'M8.5 7.5L4 12l4.5 4.500M15.500 7.500L20 12l-4.500 4.500M13.500 5l-3 14',
  base: 'M4 6c0-1.400 3.600-2.500 8-2.500s8 1.100 8 2.500-3.600 2.500-8 2.500S4 7.400 4 6zM4 6v12c0 1.400 3.600 2.500 8 2.500s8-1.100 8-2.500V6M4 12c0 1.400 3.600 2.500 8 2.500s8-1.100 8-2.500',
  board: 'M4 4.500h4.500v15H4zM10 4.500h4.500v9H10zM16 4.500h4v12h-4z',
  left: 'M15 6l-6 6 6 6',
  redo: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5',
  x: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  map: 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14',
  pen: 'M5 19l1-4L16 5l3 3L9 18z',
  home: 'M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z',
  chart: 'M4 20h16M7 16.500v-5M12 16.500V6M17 16.500v-8',
  bot: 'M5 9h14v10H5zM12 9V5M12 4.500h.01M9.500 13.500h.01M14.500 13.500h.01M10 16.500h4M2.500 12.500v3M21.500 12.500v3',
  shield: 'M12 3.500l7 2.500v5.500c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6zM12 8v8M9 12h6',
  copy: 'M9 9h11v11H9zM5.5 15H4V4h11v1.5',
  eye: 'M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  done: 'M4.5 12.5l5 5 10-11',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  out: 'M14 4H5v16h9M10 12h11M17 8l4 4-4 4',
  me: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c0-3.900 3.300-6.5 7.5-6.5s7.5 2.600 7.5 6.5',
};
export function CopyId({ id, what = 'SteamID' }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (done) { const t = setTimeout(() => setDone(false), 1600); return () => clearTimeout(t); } }, [done]);
  return html`<button type="button" class=${done ? 'steamid is-done' : 'steamid'} title=${`Скопировать ${what}`} aria-label=${`Скопировать ${what} ${id}`} onClick=${async () => setDone(await copy(id, `${what} скопирован`))}><span>${id}</span><${Icon} name=${done ? 'done' : 'copy'} size=${17} /></button>`;
}
export const Icon = ({ name, size = 20 }) => html`<svg class="icon" viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width=${name === 'more' ? 3 : 1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;

// Значок в латунной клетке: стоит первым внутри .act
export const ic = (name) => html`<i><${Icon} name=${name} size=${17} /></i>`;
// Открыть личный чат с человеком. Discord открывает его профиль, там есть поле для сообщения
export const WriteDiscord = ({ id, main }) => html`<span class="write"><a class=${main ? 'btn btn-main' : 'btn'} href=${`discord://-/users/${id}`}>Написать в Discord</a><a class="act" href=${`https://discord.com/users/${id}`} target="_blank" rel="noopener noreferrer">${ic('ext')}В браузере</a></span>`;
export const WriteTelegram = ({ tg, main, wait }) => (wait ? html`<button type="button" class="btn" disabled>Telegram…</button>` : !tg ? html`<span class="write"><button type="button" class="btn" disabled>Telegram не привязан</button></span>`
  : tg.username ? html`<span class="write"><a class=${main ? 'btn btn-main' : 'btn'} href=${`https://t.me/${tg.username}`} target="_blank" rel="noopener noreferrer">Написать в Telegram</a></span>`
  : html`<span class="write"><a class="btn" href=${`tg://user?id=${tg.id}`} title="У человека нет @ника, поэтому чат откроется, только если вы уже есть друг у друга в Telegram">Написать в Telegram</a><small>Нет @ника, может не открыться</small></span>`);

// Кнопки «написать» в карточке. Ник в Telegram сайт показывает только админам
export function WriteTo({ id, isAdmin }) {
  const [t, setT] = useState(null);
  useEffect(() => { if (isAdmin) store.tgPerson(id).then((x) => setT(x.tg_id ? { id: x.tg_id, username: x.username } : 0), () => setT(0)); }, [id]);
  return html`<div class="write-to">${isAdmin && t !== null && html`<${WriteTelegram} tg=${t || null} />`}<${WriteDiscord} id=${id} /></div>`;
}

export const Wordmark = ({ to = '#/' }) => html`<a class="wordmark" href=${to} aria-label="SPQR, на главную"><img src="img/shield.webp" alt="" width="21" height="40" /><span>SPQR</span></a>`;

// Шапка страницы: название, пояснение, действия справа, подразделы снизу
// area: страница открыта в «Управлении», где разделы стоят сбоку, поэтому шапка простая
export function PageHead({ title, count, lead, children, nav, current, area }) {
  if (area) return html`<header class="desk-head"><div><h1>${title}${count != null && html` <span class="head-count">${count}</span>`}</h1>${lead && html`<p class="muted">${lead}</p>`}</div>${children && html`<div class="head-actions">${children}</div>`}
      ${nav && html`<nav class="segments" aria-label="Подразделы">${nav.map(([href, label]) => html`<a key=${href} href=${`#/${href}`} aria-current=${href === current ? 'page' : null}>${label}</a>`)}</nav>`}</header>`;
  return html`<header class="band"><div class="band-in">
      <div class="band-row"><div class="band-text"><div class="band-title"><h1>${title}${count != null && html` <span class="head-count">${count}</span>`}</h1></div>${lead && html`<p class="band-lead">${lead}</p>`}</div>
        ${children && html`<div class="head-actions">${children}</div>`}</div>
      ${nav && html`<${SubNav} items=${nav} current=${current} />`}
    </div></header>`;
}
