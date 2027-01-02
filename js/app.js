import { html, render, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, demo, steamBack, useStore, useRoute, attempt, Toasts, Avatar, Icon, Wordmark } from './ui.js';
import { Home } from './home.js';
import { PlayersPage, PlayerCard } from './people.js';
import { EnemiesPage, BanDialog } from './enemies.js';
import { BasePage } from './base.js';
import { MePage } from './me.js';
import { DiscordPage, MemberCard } from './discord.js';
import { AuthPage } from './auth.js';
import { WipePage } from './wipe.js';
import { ChatApp } from './chat.js';
import { ChroniclePage } from './chronicle.js';
import { StatusDialog } from './status.js';
import { ApplyPage } from './apply.js';
import { SettingsPage } from './settings.js';
import { isWaiting } from './access.js';
import { noGoogle, GoogleGate } from './links.js';
import { ManagePage, ManageNav, manageBadges, Outbox } from './manage.js';
import { InsidePage } from './inside.js';
import { KanbanPage } from './kanban.js';
import { YoutubePage, tubeNews } from './youtube.js';
import { RaidPage } from './raid.js';
import { GenesPage } from './genes.js';
import { RecyclePage, CamsPage } from './tools.js';
import { MeetsPage, meetNews } from './meets.js';
import { TgPage } from './tg.js';
import { HqPage, hqNews } from './hq.js';
import { SupportPage } from './support.js';
import { TicketsPage, ticketNews } from './tickets.js';
import { DevPage } from './dev.js';
import { partOf } from './usage.js';
import { TERMS, LegalPage, isDoc, SignInButton, AgreeGate, newLogin } from './legal.js';

function Gate({ children }) {
  return html`<main class="gate"><div class="gate-panel panel"><${Wordmark} />${children}</div></main>`;
}

function SignIn({ st }) {
  return html`<${Gate}>
    <h1>База клана</h1>
    ${st.signInError && html`<p class="notice">${st.signInError}</p>`}
    ${st.discordReady === false ? html`<p>Вход через Discord ещё не подключён.</p>`
      : html`<p>${newLogin(st) ? 'Войди, а потом привяжи Discord, Steam и Telegram. Если у тебя есть роль клана, база откроется сама.' : 'Войди через Discord. Если у тебя есть роль клана, база откроется сразу. Иначе заявку одобрит админ.'}</p>
        <${SignInButton} />`}
    <p>Ещё не в клане? <a href="#/apply">Подай заявку</a></p>
  </${Gate}>`;
}

function Pending({ st, route }) {
  const n = ticketNews(st);
  return html`<header class="top"><div class="top-in"><${Wordmark} />
      <div class="me me-right"><a href="#/me">${noGoogle(st) ? 'Назад' : 'Профиль'}</a><a href="#/tickets">Тикеты${n > 0 && html`<span class="badge">${n}</span>`}</a><button class="link" onClick=${() => store.signOut()}>Выйти</button></div></div></header>
    <main class="page">${route[0] === 'tickets' ? html`<${TicketsPage} st=${st} sub=${route[1]} third=${route[2]} />` : html`<${MePage} st=${st} waiting />`}</main>`;
}

const PLAYERS = ['players', 'Игроки'];
const TABS = [['home', 'Главная'], ['hq', 'Штаб'], ['chronicle', 'Летопись'], ['discord', 'Discord'], ['wipe', 'Топ'], PLAYERS, ['tracker', 'Трекер'], ['youtube', 'YouTube']];
// Трекер игроков живёт отдельным сайтом на том же адресе: вход у них общий, обратно ведёт его кнопка «Клановый сайт»
const TRACKER = '/rust-tracker/';
const hrefOf = (k) => (k === 'tracker' ? TRACKER : `#/${k}`);
// Трекер на другой странице, свой адрес здесь он не меняет: открытие отмечаем по нажатию
const leave = (k) => { if (k === 'tracker') store.emit('page_view', 'tracker/main'); };
// «Управление» видят админы. У остальных граждан «Сборы» стоят в шапке на месте «Игроков», а «Игроки» лежат в «Ещё»
const MEETS = ['meets', 'Сборы'];
const AREA = [['manage', 'Обзор'], MEETS, ['settings', 'Люди и сайт'], ['telegram', 'Telegram'], ['board', 'Доска задач']];
// Базу игроков пополняют все граждане, целиком видят сенат и админы
const BASE = ['base', 'База игроков'];
// Враги народа открыты только админам, база остальным список не отдаёт
const ENEMIES = ['enemies', 'Враги народа'];
const DEV = ['dev', 'Разработчику'];
const EXTRA = [['raid', 'Рейд'], ['genes', 'Селекционер'], ['recycle', 'Переработчик'], ['cams', 'Камеры'], ENEMIES, BASE, ['auth', 'Авторизация'], ['tickets', 'Тикеты'], ['support', 'Помощники'], DEV];
const iconOf = (k) => (k.startsWith('chat/') ? 'hq' : k);

function More({ items, tab, badges }) {
  const sum = items.reduce((n, [k]) => n + (badges[k] || 0), 0);
  const [open, setOpen] = useState(false);
  const box = useRef();
  useEffect(() => { setOpen(false); }, [tab]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button').focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const here = items.some(([k]) => k === tab);
  return html`<div class="tab-more" ref=${box}><button type="button" class=${here ? 'on' : ''} aria-expanded=${open} onClick=${() => setOpen(!open)}>Ещё${sum > 0 && html`<span class="badge" title="Новое">${sum}</span>`}<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 6l5 5 5-5" stroke="currentColor" stroke-width="1.8" fill="none" /></svg>${here && html`<i class="line"></i>`}</button>
    ${open && html`<div class="tab-menu">${items.map(([k, label]) => html`<a key=${k} href=${`#/${k}`} aria-current=${k === tab ? 'page' : null} onClick=${() => { setOpen(false); leave(k); }}>${label}${badges[k] > 0 && html`<span class="badge">${badges[k]}</span>`}</a>`)}</div>`}</div>`;
}

// Телефон: четыре раздела под пальцем, остальное в «Ещё»
function Dock({ tabs, tab, badges, area }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [tab]);
  const few = tabs.length < 4;
  const main = few ? [...tabs, ['me', 'Профиль']] : tabs.slice(0, 4), rest = few ? [] : tabs.slice(4);
  const badge = rest.reduce((n, [k]) => n + (badges[k] || 0), 0);
  const inRest = tab === 'me' || rest.some(([k]) => k === tab);
  const link = ([k, label], cls) => html`<a key=${k} class=${cls} href=${hrefOf(k)} aria-current=${k === tab ? 'page' : null} onClick=${() => { setOpen(false); leave(k); }}><${Icon} name=${iconOf(k)} size=${22} /><span>${label}</span>${badges[k] > 0 && html`<span class="badge">${badges[k]}</span>`}</a>`;
  return html`<div class="dock-wrap">
    ${open && html`<button class="dock-shade" aria-label="Закрыть меню" onClick=${() => setOpen(false)}></button>
      <nav class="dock-more" aria-label="Остальные разделы">${rest.filter((t) => !area?.includes(t)).map((t) => link(t))}
        ${area && rest.length > 0 && html`<h2>Управление</h2>${area.map((t) => link(t))}<h2>Аккаунт</h2>`}${rest.length > 0 && link(['me', 'Мой профиль'])}
        <button onClick=${() => store.signOut()}><${Icon} name="out" size=${22} /><span>${demo ? 'Закрыть пример' : 'Выйти'}</span></button></nav>`}
    <nav class="dock" aria-label="Разделы">${main.map((t) => link(t))}
      ${rest.length > 0 && html`<button aria-expanded=${open} class=${inRest || open ? 'on' : ''} onClick=${() => setOpen(!open)}><${Icon} name="more" size=${22} /><span>Ещё</span>${badge > 0 && !open && html`<span class="badge">${badge}</span>`}</button>`}</nav></div>`;
}

// Личное объявление во весь экран. Закрывается только кнопкой
function Shout({ s }) {
  const box = useRef();
  useEffect(() => { box.current.showModal(); }, []);
  return html`<dialog ref=${box} class="shout" aria-label=${s.title} onCancel=${(e) => e.preventDefault()}><h2>${s.title}</h2><p>${s.body}</p>
    <button type="button" class="btn btn-main" onClick=${() => store.shoutSeen(s.id).catch(() => {})}>Понял</button></dialog>`;
}

function App() {
  const st = useStore();
  const route = useRoute();
  const [card, setCard] = useState(null);
  const [ban, setBan] = useState(null);
  const [status, setStatus] = useState(null);
  useEffect(() => { store.start(); }, []);
  useEffect(() => { setCard(null); setBan(null); setStatus(null); }, [route]);
  useEffect(() => { if (route[0] === 'tracker') location.replace(TRACKER); }, [route]);
  // Рассылка переехала в «Сборы»: старые закладки ведут туда же
  useEffect(() => { if (route[0] === 'notify') location.replace(`#/meets/${route[1] || 'send'}`); }, [route]);
  useEffect(() => { if (route[0] === 'meets' && ['chat', 'bot'].includes(route[1])) location.replace(route[1] === 'bot' ? '#/telegram/bot' : '#/telegram/main'); }, [route]);
  // После входа ведём сразу в базу, а не на главную
  useEffect(() => {
    if (!['ready', 'pending'].includes(st.phase)) return;
    let back;
    try {
      back = sessionStorage.getItem('spqr-enter');
      if (!back) return;
      sessionStorage.removeItem('spqr-enter');
    } catch { return; }
    if (back.startsWith('#/')) location.hash = back;
    else if (!route[0]) location.hash = st.me?.steam_id ? '#/home' : '#/me';
  }, [st.phase]);
  const counted = ['ready', 'pending'].includes(st.phase) && st.me?.agreed_version === TERMS;
  useEffect(() => { if (counted) store.emit('page_view', partOf(route)); }, [route, counted]);
  const [steamDone, setSteamDone] = useState(!steamBack);
  useEffect(() => {
    if (steamDone || !['ready', 'pending'].includes(st.phase) || (st.me && st.me.agreed_version !== TERMS)) return;
    setSteamDone(true);
    attempt(() => store.finishSteam(steamBack), 'Steam привязан');
  }, [st.phase, st.me?.agreed_version]);

  const demoBar = demo && window.top === window.self && html`<p class="demo-bar">Пример с вымышленными людьми, изменения не сохраняются. <a href="./">Открыть настоящий сайт</a></p>`;
  let body;
  if (!route[0] && !(noGoogle(st) && st.me?.agreed_version === TERMS)) body = html`${demoBar}<${Home} st=${st} />`;
  else if (isDoc(route[0])) body = html`<${LegalPage} kind=${route[0]} />`;
  // Без согласия дальше главной и открытых страниц не пускаем
  else if (route[0] !== 'youtube' && ['ready', 'pending'].includes(st.phase) && st.me && st.me.agreed_version !== TERMS) body = html`<${AgreeGate} st=${st} />`;
  // Google обязателен. Тикеты оставили, чтобы можно было попросить помощи
  else if (noGoogle(st) && route[0] !== 'tickets') body = html`${demoBar}<${GoogleGate} st=${st} />`;
  else if (route[0] === 'apply') body = html`${demoBar}<${ApplyPage} st=${st} />`;
  // Каналы клана открыты всем, вход для них не нужен
  else if (route[0] === 'youtube' && st.phase !== 'ready' && !st.tier) body = html`${demoBar}<header class="top"><div class="top-in"><${Wordmark} /><div class="me me-right"><a class="btn" href="#/players">Вход для своих</a></div></div></header><main class="page"><${YoutubePage} st=${st} sub=${route[1]} third=${route[2]} /></main>`;
  else if (st.phase === 'loading') body = html`<${Gate}><p>Загрузка…</p></${Gate}>`;
  else if (st.phase === 'signin') body = html`<${SignIn} st=${st} />`;
  else if (st.phase === 'pending' && !st.tier) body = html`<${Pending} st=${st} route=${route} />`;
  else if (st.phase === 'error') body = html`<${Gate}><h1>Не удалось загрузить данные</h1><p>${st.error}</p>
    <button class="btn btn-main" onClick=${() => location.reload()}>Повторить</button></${Gate}>`;
  else {
    const isOwner = st.me.access === 'owner';
    const isAdmin = isOwner || st.me.access === 'admin';
    // Чаты с отметкой «отдельная вкладка», например «Штаб», стоят в меню первыми
    const extra = EXTRA.filter((t) => (t !== BASE || st.known) && (![ENEMIES, DEV].includes(t) || isAdmin));
    const chatTabs = st.myChats.filter((c) => c.tab).map((c) => [`chat/${c.id}`, c.name]);
    // Рекрут видит только свой чат, резерв ещё и летопись. Остальное для них закрыто и в самой базе
    const tabs = st.tier === 'recruit' || st.tier === 'reserve'
      ? [...st.myChats.map((c) => [`chat/${c.id}`, c.name]), ...(st.tier === 'reserve' ? [['chronicle', 'Летопись']] : []), ['youtube', 'YouTube'], ['tickets', 'Тикеты']]
      : [TABS[0], ...chatTabs, ...(isAdmin ? [...TABS.slice(1), ...AREA] : [...TABS.slice(1).map((t) => (t[0] === 'players' ? MEETS : t)), PLAYERS]), ...extra];
    const full = st.tier !== 'recruit' && st.tier !== 'reserve';
    const area = isAdmin && full ? AREA : null;
    const hidden = full ? [...(area ? [] : [PLAYERS]), ...extra] : [];
    const line = tabs.filter((t) => ![...hidden, ...(area || [])].some(([k]) => k === t[0]));
    const here = route[0] === 'chat' ? route.slice(0, 2).join('/') : route[0];
    const tab = here === 'me' || tabs.some(([k]) => k === here) ? here : st.phase === 'ready' ? 'home' : tabs[0][0];
    // Кандидата с новой заявкой не считаем дважды
    const fresh = st.applications.filter((a) => a.status === 'new');
    const waiting = isAdmin ? st.profiles.filter((p) => isWaiting(st, p) && !fresh.some((a) => a.profile_id === p.id)).length + fresh.length : 0;
    const badges = { settings: waiting, hq: tab === 'hq' ? 0 : hqNews(st), youtube: tab === 'youtube' ? 0 : tubeNews(st), tickets: ticketNews(st), meets: tab === 'meets' ? 0 : meetNews(st), telegram: tab === 'telegram' || !isAdmin ? 0 : st.tgTodo || 0 };
    const inArea = area?.some(([k]) => k === tab), todo = (area || []).reduce((n, [k]) => n + (badges[k] || 0), 0);
    const desk = area && manageBadges(st, waiting, badges.meets);
    const page = {
      area: !!area,
      st, isAdmin, isOwner, sub: route[1], third: route[2],
      open: (id) => setCard({ id }), openMember: (id) => setCard({ id, member: true }), openBan: setBan, openStatus: setStatus,
    };
    const Page = { home: InsidePage, board: KanbanPage, players: PlayersPage, wipe: WipePage, chronicle: ChroniclePage, discord: DiscordPage, youtube: YoutubePage, tickets: TicketsPage, support: SupportPage, raid: RaidPage, genes: GenesPage, recycle: RecyclePage, cams: CamsPage, manage: ManagePage, meets: MeetsPage, telegram: TgPage, hq: HqPage, enemies: EnemiesPage, base: BasePage, dev: DevPage, tracker: () => null, settings: SettingsPage, auth: AuthPage, me: MePage }[tab] || ChatApp;
    body = html`
      <header class="top"><div class="top-in">
        <${Wordmark} to=${full ? '#/home' : '#/'} />
        <nav class="tabs" aria-label="Разделы">${line.map(([k, label]) => html`<a key=${k} href=${hrefOf(k)} aria-current=${k === tab ? 'page' : null} onClick=${() => leave(k)}>
          ${label}${badges[k] > 0 && html`<span class="badge" title=${{ hq: 'Новый приказ', tickets: 'Новые сообщения', meets: 'Ждут твоего ответа' }[k] || 'Новые ролики'}>${badges[k]}</span>`}${k === tab && html`<i class="line"></i>`}</a>`)}${area && html`<a href="#/manage" class=${inArea ? 'on' : ''} aria-current=${inArea ? 'page' : null}>
          Управление${todo > 0 && !inArea && html`<span class="badge" title="Ждут твоего решения">${todo}</span>`}${inArea && html`<i class="line"></i>`}</a>`}${hidden.length > 0 && html`<${More} items=${hidden} tab=${tab} badges=${badges} />`}</nav>
        <div class="me"><a class="me-chip" href="#/me" title="Мой профиль" aria-current=${tab === 'me' ? 'page' : null}><${Avatar} src=${st.me.avatar_url} name=${st.me.display_name} key=${st.me.avatar_url} /><span>${st.me.display_name}</span></a>
          <button class="icon-btn" title=${demo ? 'Закрыть пример' : 'Выйти'} aria-label=${demo ? 'Закрыть пример' : 'Выйти'} onClick=${() => store.signOut()}><${Icon} name="out" /></button></div>
      </div></header>
      <${Dock} tabs=${tabs} tab=${tab} badges=${badges} area=${area} />
      ${demoBar}
      ${inArea ? html`<main class="page desk"><${ManageNav} route=${route} isOwner=${isOwner} badges=${desk} /><${Page} key=${tab} ...${page} badges=${desk} /></main>`
        : html`<main class="page"><${Page} key=${tab} ...${page} id=${tab.startsWith('chat/') ? tab.slice(5) : route[1]} waiting=${tab === 'me' && st.phase === 'pending'} /></main>`}
      ${isAdmin && html`<${Outbox} st=${st} />`}
      ${card && (card.member
        ? html`<${MemberCard} key=${`m${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`
        : html`<${PlayerCard} key=${`p${card.id}`} id=${card.id} ...${page} onClose=${() => setCard(null)} />`)}
      ${ban && html`<${BanDialog} st=${st} target=${ban} onClose=${(done) => { setBan(null); if (done) setCard(null); }} />`}
      ${status && html`<${StatusDialog} st=${st} target=${status} onClose=${(done) => { setStatus(null); if (done) setCard(null); }} />`}`;
  }
  return html`${body}${st.shout && st.phase === 'ready' && html`<${Shout} key=${st.shout.id} s=${st.shout} />`}<${Toasts} />`;
}

// Чужая страница могла открыть сайт в невидимой рамке и подставить клик под нужную кнопку. В рамке не работаем
// Пример с вымышленными людьми показываем в рамке у «Разработчику»: настоящих данных и кнопок в нём нет
if (window.top === window.self || demo) render(html`<${App} />`, document.getElementById('app'));
else document.getElementById('app').textContent = 'Открой сайт в отдельной вкладке.';
