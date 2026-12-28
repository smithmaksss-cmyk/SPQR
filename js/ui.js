import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { LiveStore } from './store.js';
import { DemoStore } from './demo.js';
import { playerName, playerAvatar, steamStatus, whereabouts, fmt } from './logic.js';

const params = new URLSearchParams(location.search);
// Возврат со страницы Steam: код забираем из адреса сразу, чтобы он там не остался
const fromSteam = new URLSearchParams(location.hash.slice(1));
export const steamBack = fromSteam.has('steam') || fromSteam.has('steam_error')
  ? { code: fromSteam.get('steam'), n: fromSteam.get('n'), error: fromSteam.get('steam_error') } : null;
if (steamBack) history.replaceState(null, '', `${location.pathname}#/me`);
export const demo = params.has('demo');
export const store = demo
  ? new DemoStore(['viewer', 'admin'].includes(params.get('demo')) ? params.get('demo') : 'owner')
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

export function useRoute() {
  const read = () => (/^#\/?/.test(location.hash) ? location.hash.replace(/^#\/?/, '').split('/') : ['']);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); scrollTo(0, 0); };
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
      ${item.undo && html`<button class="link" onClick=${() => { setItem(null); item.undo(); }}>Вернуть</button>`}
    </div>`}
  </div>`;
}

export function Dialog({ title, onClose, children, wide }) {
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

export function Confirm({ ask, sure, onYes, cls = 'btn-quiet' }) {
  const [asking, setAsking] = useState(false);
  return asking
    ? html`<${Busy} class="btn btn-danger" onClick=${async () => { await onYes(); setAsking(false); }}>${sure}</${Busy}>`
    : html`<button type="button" class=${`btn ${cls}`} onClick=${() => setAsking(true)}>${ask}</button>`;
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

export function Status({ p }) {
  const s = steamStatus(p);
  return html`<span class=${`status status-${s.kind}`}>${s.text}</span>`;
}

export function Who({ p, rank, onOpen, sub }) {
  const name = playerName(p);
  return html`<button class="who" onClick=${onOpen} title="Открыть карточку">
    <${Avatar} src=${playerAvatar(p)} name=${name} key=${playerAvatar(p)} />
    <span class="who-text">
      <span class="who-name">${name}</span>
      <span class="who-sub">${sub ?? html`<${Rank} rank=${rank} /><${Status} p=${p} />${p.in_discord === false && html`<span class="gone">Нет в Discord</span>`}`}</span>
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

export const hours = (n) => (n == null ? '' : `${fmt(n)} ч`);
export const copy = (text, ok = 'SteamID скопирован') => navigator.clipboard.writeText(text)
  .then(() => toast(ok), () => toast('Браузер не дал скопировать', { error: true }));

export function SubNav({ items, current }) {
  return html`<nav class="subnav" aria-label="Подразделы">${items.map(([href, label]) => html`<a key=${href} href=${`#/${href}`} aria-current=${href === current ? 'page' : null}>${label}</a>`)}</nav>`;
}

// Текст, в котором ссылки можно нажать
export const Linkify = ({ text }) => String(text || '').split(/(https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]])/).map((bit, i) => (i % 2
  ? html`<a href=${bit} target="_blank" rel="noopener noreferrer">${bit.replace(/^https?:\/\/(www\.)?/, '')}</a>` : bit));
