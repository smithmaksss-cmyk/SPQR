import { html, render, useState, useEffect } from '../vendor/preact-htm.js';
import { store, demo, steamBack, useStore, useRoute, attempt, Toasts, Busy } from './ui.js';
import { Home } from './home.js';
import { PlayersPage, PlayerCard } from './people.js';
import { EnemiesPage, BanDialog } from './enemies.js';
import { MePage } from './me.js';
import { DiscordPage, MemberCard } from './discord.js';
import { AuthPage } from './auth.js';
import { WipePage } from './wipe.js';
import { ChannelPage } from './chat.js';
import { ApplyPage } from './apply.js';
import { SettingsPage, isWaiting } from './settings.js';

function Gate({ children }) {
  return html`<main class="gate"><div class="gate-panel"><a class="wordmark wordmark-big" href="#/" aria-label="SPQR, на главную">SPQR</a>${children}</div></main>`;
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
  return html`<header class="top"><div class="top-in"><a class="wordmark" href="#/" aria-label="SPQR, на главную">SPQR</a>
      <div class="me me-right"><button class="link" onClick=${() => store.signOut()}>Выйти</button></div></div></header>
    <main class="page"><${MePage} st=${st} waiting /></main>`;
}

const TABS = [['players', 'Игроки'], ['wipe', 'Вайп'], ['discord', 'Discord'], ['enemies', 'Враги народа', 'Враги'], ['settings', 'Настройки', 'Опции'], ['auth', 'Авторизация', 'Авториз.']];

function App() {
  const st = useStore();
  const route = useRoute();
  const [card, setCard] = useState(null);
  const [ban, setBan] = useState(null);
  useEffect(() => { store.start(); }, []);
  useEffect(() => { setCard(null); setBan(null); }, [route]);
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
  else if (st.phase === 'loading') body = html`<${Gate}><p>Загрузка…</p></${Gate}>`;
  else if (st.phase === 'signin') body = html`<${SignIn} st=${st} />`;
  else if (st.phase === 'pending') body = html`<${Pending} st=${st} />`;
  else if (st.phase === 'error') body = html`<${Gate}><h1>Не удалось загрузить данные</h1><p>${st.error}</p>
    <button class="btn btn-main" onClick=${() => location.reload()}>Повторить</button></${Gate}>`;
  else {
    const isOwner = st.me.access === 'owner';
    const isAdmin = isOwner || st.me.access === 'admin';
    // Чаты с отметкой «отдельная вкладка» встают в меню сразу после вайпа
    const chatTabs = st.myChats.filter((c) => c.tab).map((c) => [`chat/${c.id}`, c.name]);
    const tabs = TABS.flatMap((t) => (t[0] === 'wipe' ? [t, ...chatTabs] : [t])).filter(([k]) => k !== 'settings' || isAdmin);
    const here = route[0] === 'chat' ? route.slice(0, 2).join('/') : route[0];
    const tab = here === 'me' || tabs.some(([k]) => k === here) ? here : 'players';
    // Кандидата с новой заявкой не считаем дважды
    const fresh = st.applications.filter((a) => a.status === 'new');
    const waiting = isAdmin ? st.profiles.filter((p) => isWaiting(p) && !fresh.some((a) => a.profile_id === p.id)).length + fresh.length : 0;
    const page = {
      st, isAdmin, isOwner, sub: route[1],
      open: (id) => setCard({ id }), openMember: (id) => setCard({ id, member: true }), openBan: setBan,
    };
    const Page = { players: PlayersPage, wipe: WipePage, discord: DiscordPage, enemies: EnemiesPage, settings: SettingsPage, auth: AuthPage, me: MePage }[tab] || ChannelPage;
    body = html`
      <header class="top"><div class="top-in">
        <a class="wordmark" href="#/" aria-label="SPQR, на главную">SPQR</a>
        <nav class="tabs" aria-label="Разделы">${tabs.map(([k, label, short]) => html`<a key=${k} class=${k === 'auth' ? 'tab-small' : ''} href=${`#/${k}`} aria-current=${k === tab ? 'page' : null}>
          ${short ? html`<span class="long">${label}</span><span class="short">${short}</span>` : label}${k === 'settings' && waiting > 0 && html`<span class="badge" title="Ждут ответа">${waiting}</span>`}</a>`)}</nav>
        <div class="me"><a href="#/me" title="Мой профиль" aria-current=${tab === 'me' ? 'page' : null}>${st.me.display_name}</a><button class="link" onClick=${() => store.signOut()}>${demo ? 'Закрыть пример' : 'Выйти'}</button></div>
      </div></header>
      ${demoBar}
      <main class="page"><${Page} key=${tab} ...${page} /></main>
      ${card && (card.member
        ? html`<${MemberCard} key=${`m${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`
        : html`<${PlayerCard} key=${`p${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`)}
      ${ban && html`<${BanDialog} st=${st} target=${ban} onClose=${(done) => { setBan(null); if (done) setCard(null); }} />`}`;
  }
  return html`${body}<${Toasts} />`;
}

render(html`<${App} />`, document.getElementById('app'));
