import { html, render, useState, useEffect } from '../vendor/preact-htm.js';
import { store, demo, steamBack, useStore, useRoute, attempt, Toasts, Busy, Avatar, Icon, Wordmark } from './ui.js';
import { Home } from './home.js';
import { PlayersPage, PlayerCard } from './people.js';
import { EnemiesPage, BanDialog } from './enemies.js';
import { MePage } from './me.js';
import { DiscordPage, MemberCard } from './discord.js';
import { AuthPage } from './auth.js';
import { WipePage } from './wipe.js';
import { ChatApp } from './chat.js';
import { ChroniclePage } from './chronicle.js';
import { StatusDialog } from './status.js';
import { ApplyPage } from './apply.js';
import { SettingsPage, isWaiting } from './settings.js';
import { YoutubePage } from './youtube.js';

function Gate({ children }) {
  return html`<main class="gate"><div class="gate-panel panel"><${Wordmark} />${children}</div></main>`;
}

function SignIn({ st }) {
  return html`<${Gate}>
    <h1>База клана</h1>
    ${st.signInError && html`<p class="notice">${st.signInError}</p>`}
    ${st.discordReady === false ? html`<p>Вход через Discord ещё не подключён.</p>`
      : html`<p>Войди через Discord. Если у тебя есть роль клана, база откроется сразу. Иначе заявку одобрит админ.</p>
        <${Busy} class="btn btn-main" onClick=${() => attempt(() => store.signIn())}>Войти через Discord</${Busy}>`}
    <p>Ещё не в клане? <a href="#/apply">Подай заявку</a></p>
  </${Gate}>`;
}

function Pending({ st }) {
  return html`<header class="top"><div class="top-in"><${Wordmark} />
      <div class="me me-right"><button class="link" onClick=${() => store.signOut()}>Выйти</button></div></div></header>
    <main class="page"><${MePage} st=${st} waiting /></main>`;
}

const TABS = [['players', 'Игроки'], ['wipe', 'Вайп'], ['chronicle', 'Летопись'], ['discord', 'Discord'], ['youtube', 'YouTube'], ['enemies', 'Враги народа'], ['settings', 'Настройки'], ['auth', 'Авторизация']];
const iconOf = (k) => (k.startsWith('chat/') ? 'hq' : k);

// Телефон: четыре раздела под пальцем, остальное в «Ещё»
function Dock({ tabs, tab, badge }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [tab]);
  const few = tabs.length < 4;
  const main = few ? [...tabs, ['me', 'Профиль']] : tabs.slice(0, 4), rest = few ? [] : [...tabs.slice(4), ['me', 'Мой профиль']];
  const inRest = rest.some(([k]) => k === tab);
  const link = ([k, label], cls) => html`<a key=${k} class=${cls} href=${`#/${k}`} aria-current=${k === tab ? 'page' : null} onClick=${() => setOpen(false)}><${Icon} name=${iconOf(k)} size=${22} /><span>${label}</span>${k === 'settings' && badge > 0 && html`<span class="badge">${badge}</span>`}</a>`;
  return html`<div class="dock-wrap">
    ${open && html`<button class="dock-shade" aria-label="Закрыть меню" onClick=${() => setOpen(false)}></button>
      <nav class="dock-more" aria-label="Остальные разделы">${rest.map((t) => link(t))}
        <button onClick=${() => store.signOut()}><${Icon} name="out" size=${22} /><span>${demo ? 'Закрыть пример' : 'Выйти'}</span></button></nav>`}
    <nav class="dock" aria-label="Разделы">${main.map((t) => link(t))}
      ${rest.length > 0 && html`<button aria-expanded=${open} class=${inRest || open ? 'on' : ''} onClick=${() => setOpen(!open)}><${Icon} name="more" size=${22} /><span>Ещё</span>${badge > 0 && !open && html`<span class="badge">${badge}</span>`}</button>`}</nav></div>`;
}

function App() {
  const st = useStore();
  const route = useRoute();
  const [card, setCard] = useState(null);
  const [ban, setBan] = useState(null);
  const [status, setStatus] = useState(null);
  useEffect(() => { store.start(); }, []);
  useEffect(() => { setCard(null); setBan(null); setStatus(null); }, [route]);
  // После входа через Discord ведём сразу в базу, а не на главную
  useEffect(() => {
    if (!['ready', 'pending'].includes(st.phase)) return;
    let back;
    try {
      back = sessionStorage.getItem('spqr-enter');
      if (!back) return;
      sessionStorage.removeItem('spqr-enter');
    } catch { return; }
    if (back.startsWith('#/')) location.hash = back;
    else if (!route[0]) location.hash = st.me?.steam_id ? '#/players' : '#/me';
  }, [st.phase]);
  const [steamDone, setSteamDone] = useState(!steamBack);
  useEffect(() => {
    if (steamDone || !['ready', 'pending'].includes(st.phase)) return;
    setSteamDone(true);
    attempt(() => store.finishSteam(steamBack), 'Steam привязан');
  }, [st.phase]);

  const demoBar = demo && html`<p class="demo-bar">Это пример с вымышленными людьми. Изменения пропадут после обновления страницы. <a href="./">Открыть настоящий сайт</a></p>`;
  let body;
  if (!route[0]) body = html`${demoBar}<${Home} st=${st} />`;
  else if (route[0] === 'apply') body = html`${demoBar}<${ApplyPage} st=${st} />`;
  // Каналы клана открыты всем, вход для них не нужен
  else if (route[0] === 'youtube' && st.phase !== 'ready' && !st.tier) body = html`${demoBar}<header class="top"><div class="top-in"><${Wordmark} /><div class="me me-right"><a class="btn" href="#/players">Вход для своих</a></div></div></header><main class="page"><${YoutubePage} st=${st} /></main>`;
  else if (st.phase === 'loading') body = html`<${Gate}><p>Загрузка…</p></${Gate}>`;
  else if (st.phase === 'signin') body = html`<${SignIn} st=${st} />`;
  else if (st.phase === 'pending' && !st.tier) body = html`<${Pending} st=${st} />`;
  else if (st.phase === 'error') body = html`<${Gate}><h1>Не удалось загрузить данные</h1><p>${st.error}</p>
    <button class="btn btn-main" onClick=${() => location.reload()}>Повторить</button></${Gate}>`;
  else {
    const isOwner = st.me.access === 'owner';
    const isAdmin = isOwner || st.me.access === 'admin';
    // Чаты с отметкой «отдельная вкладка» встают в меню сразу после вайпа
    const chatTabs = st.myChats.filter((c) => c.tab).map((c) => [`chat/${c.id}`, c.name]);
    // Рекрут видит только свой чат, резерв ещё и летопись. Остальное для них закрыто и в самой базе
    const tabs = st.tier === 'recruit' || st.tier === 'reserve'
      ? [...st.myChats.map((c) => [`chat/${c.id}`, c.name]), ...(st.tier === 'reserve' ? [['chronicle', 'Летопись']] : []), ['youtube', 'YouTube']]
      : TABS.flatMap((t) => (t[0] === 'wipe' ? [t, ...chatTabs] : [t])).filter(([k]) => k !== 'settings' || isAdmin);
    const here = route[0] === 'chat' ? route.slice(0, 2).join('/') : route[0];
    const tab = here === 'me' || tabs.some(([k]) => k === here) ? here : tabs[0][0];
    // Кандидата с новой заявкой не считаем дважды
    const fresh = st.applications.filter((a) => a.status === 'new');
    const waiting = isAdmin ? st.profiles.filter((p) => isWaiting(st, p) && !fresh.some((a) => a.profile_id === p.id)).length + fresh.length : 0;
    const page = {
      st, isAdmin, isOwner, sub: route[1], third: route[2],
      open: (id) => setCard({ id }), openMember: (id) => setCard({ id, member: true }), openBan: setBan, openStatus: setStatus,
    };
    const Page = { players: PlayersPage, wipe: WipePage, chronicle: ChroniclePage, discord: DiscordPage, youtube: YoutubePage, enemies: EnemiesPage, settings: SettingsPage, auth: AuthPage, me: MePage }[tab] || ChatApp;
    body = html`
      <header class="top"><div class="top-in">
        <${Wordmark} />
        <nav class="tabs" aria-label="Разделы">${tabs.map(([k, label]) => html`<a key=${k} class=${k === 'auth' ? 'tab-small' : ''} href=${`#/${k}`} aria-current=${k === tab ? 'page' : null}>
          ${label}${k === 'settings' && waiting > 0 && html`<span class="badge" title="Ждут ответа">${waiting}</span>`}${k === tab && html`<i class="line"></i>`}</a>`)}</nav>
        <div class="me"><a class="me-chip" href="#/me" title="Мой профиль" aria-current=${tab === 'me' ? 'page' : null}><${Avatar} src=${st.me.avatar_url} name=${st.me.display_name} key=${st.me.avatar_url} /><span>${st.me.display_name}</span></a>
          <button class="icon-btn" title=${demo ? 'Закрыть пример' : 'Выйти'} aria-label=${demo ? 'Закрыть пример' : 'Выйти'} onClick=${() => store.signOut()}><${Icon} name="out" /></button></div>
      </div></header>
      <${Dock} tabs=${tabs} tab=${tab} badge=${waiting} />
      ${demoBar}
      <main class="page"><${Page} key=${tab} ...${page} id=${tab.startsWith('chat/') ? tab.slice(5) : route[1]} waiting=${tab === 'me' && st.phase === 'pending'} /></main>
      ${card && (card.member
        ? html`<${MemberCard} key=${`m${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`
        : html`<${PlayerCard} key=${`p${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`)}
      ${ban && html`<${BanDialog} st=${st} target=${ban} onClose=${(done) => { setBan(null); if (done) setCard(null); }} />`}
      ${status && html`<${StatusDialog} st=${st} target=${status} onClose=${(done) => { setStatus(null); if (done) setCard(null); }} />`}`;
  }
  return html`${body}<${Toasts} />`;
}

render(html`<${App} />`, document.getElementById('app'));
