import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Avatar, copy, ic } from './ui.js';
import { Cubes } from './cubes.js';
import { ChronicleBlock } from './chronicle.js';
import { MeetsBlock } from './meets.js';
import { OrderBlock } from './hq.js';
import { TopBlock, Countdown } from './wipe.js';
import { useVoice } from './chat.js';
import { Video } from './youtube.js';
import { fmtDay, plural } from './logic.js';

/* Главная для своих. Блоки и их порядок у каждого свои, расположение хранит база */
const blank = { target: '_blank', rel: 'noopener noreferrer' };
const nickOf = (st, id) => st.discord_members.find((m) => m.id === id);
function Face({ st, id, name, openMember, brief, children }) {
  const m = nickOf(st, id), full = m?.nick || name || 'Участник', n = (brief && full.replace(/\s*\(.*\)\s*$/, '')) || full;
  return html`<button type="button" class="face" disabled=${!m} onClick=${() => openMember(id)} title=${m ? (n === full ? 'Открыть карточку' : full) : null}><${Avatar} src=${m?.avatar_url} name=${n} key=${m?.avatar_url} /><span>${n}${children}</span></button>`;
}
const Head = ({ title, count, href, more }) => html`<header class="home-block-head"><h2>${title}${count > 0 && html` <span class="head-count">${count}</span>`}</h2>${href && html`<a class="act" href=${href} ...${/^http/.test(href) ? blank : {}}>${more}</a>`}</header>`;

// Сколько человек уже на сервере
const howLong = (since) => { const m = Math.max(1, Math.floor((Date.now() - new Date(since)) / 60_000)); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`; };
const hhmm = (x) => new Date(x).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

/* Кто в игре: сначала люди, потом во что играют. Раст собираем по серверам: видно, к кому можно зайти */
function Thumb({ app }) {
  const [broken, setBroken] = useState(false);
  return /^\d{1,8}$/.test(app || '') && !broken && html`<img src=${`https://cdn.cloudflare.steamstatic.com/steam/apps/${app}/header.jpg`} alt="" width="460" height="215" onError=${() => setBroken(true)} />`;
}
// Сервер Rust: плашка с красной меткой. Без адреса сервер не виден
const Server = ({ name, ours }) => html`<span class=${`run-srv ${ours ? 'is-ours' : ''} ${name ? '' : 'is-off'}`} title=${name ? `Сервер Rust: ${name}` : null}><b>Rust</b><span>${name || 'сервер не виден'}</span>${ours && html`<small>Наш сервер</small>`}</span>`;
function Play({ st, openMember }) {
  const b = st.home;
  if (!b) return html`<section class="panel"><${Head} title="Кто в игре" /><p class="muted">Загрузка…</p></section>`;
  const servers = new Map(), games = new Map(), idle = [];
  const put = (map, k, p) => map.set(k, [...(map.get(k) || []), p]);
  for (const p of b.playing) { if (p.rust && p.addr) put(servers, p.addr, p); else if (p.rust) idle.push(p); else put(games, p.game || 'Другая игра', p); }
  const most = (x, y) => y[1].length - x[1].length;
  const ours = st.hq?.now?.server_addr, list = [...servers].sort((a, c) => (c[0] === ours) - (a[0] === ours) || most(a, c));
  const faces = (l) => html`<div class="faces">${l.map((p) => html`<${Face} key=${p.id} st=${st} id=${p.discord_id} name=${st.players.find((x) => x.id === p.id)?.nickname} openMember=${openMember} brief>${p.since && html`<small title=${`Зашёл в ${hhmm(p.since)}`}>${howLong(p.since)}</small>`}</${Face}>`)}</div>`;
  return html`<section class="panel"><${Head} title="Кто в игре" count=${b.playing.length} />
    ${!b.playing.length ? html`<p class="muted">Сейчас никто не играет.</p>` : html`<ul class="runs">
      ${list.map(([addr, l]) => html`<li class="run is-rust" key=${addr}>${faces(l)}<${Server} name=${l[0].server || addr} ours=${addr === ours} />
        <span class="run-go"><a class="btn btn-main" href=${`steam://connect/${addr}`}>Залететь</a><button type="button" class="act act-icon" title="Скопировать команду для консоли" aria-label="Скопировать команду для консоли" onClick=${() => copy(`client.connect ${addr}`, 'Скопировано. Вставь в консоль Rust, она открывается по F1')}>${ic('copy')}</button></span></li>`)}
      ${idle.length > 0 && html`<li class="run is-rust">${faces(idle)}<${Server} /></li>`}
      ${[...games].sort(most).map(([g, l]) => html`<li class="run" key=${g}>${faces(l)}<span class="run-game" title=${g}><${Thumb} app=${l[0].app} key=${l[0].app} /><span>${g}</span></span></li>`)}</ul>`}</section>`;
}

function Voice({ st, openMember }) {
  const { channels, guild, failed } = useVoice(true);
  const busy = (channels || []).filter((c) => c.people.length), n = busy.reduce((a, c) => a + c.people.length, 0);
  return html`<section class="panel"><${Head} title="Голосом в Discord" count=${n} />
    ${!channels ? html`<p class="muted">${failed ? 'Не удалось узнать, кто в голосовых.' : 'Узнаю, кто там…'}</p>` : !n && html`<p class="muted">Сейчас в голосовых никого.</p>`}
    ${busy.map((c) => html`<div class="play-server" key=${c.id}><div class="play-top"><h3>${c.name}</h3><a class="btn" href=${`https://discord.com/channels/${guild}/${c.id}`} ...${blank}>Зайти</a></div>
      <div class="faces">${c.people.map((p) => html`<${Face} key=${p.id} st=${st} id=${p.id} name=${p.name} openMember=${openMember}>${(p.live || p.deaf || p.mute) && html`<small>${p.live ? 'Стримит' : p.deaf ? 'Без звука' : 'Микрофон выключен'}</small>`}</${Face}>`)}</div></div>`)}</section>`;
}
function News({ st }) {
  const list = (st.pub?.news || []).slice(0, 3);
  return html`<section class="panel"><${Head} title="Новости" />${list.length ? html`<ul class="home-news">${list.map((n) => html`<li key=${n.id}><time class="muted" datetime=${n.published_at}>${fmtDay(n.published_at)}</time><h3>${n.title}</h3><p>${n.body}</p></li>`)}</ul>` : html`<p class="muted">Новостей пока нет.</p>`}</section>`;
}
function Tube({ st, w }) {
  const list = [...(st.pub?.videos || [])].filter((v) => v.kind !== 'short').sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, w > 1 ? w + 1 : 2);
  return html`<section class="panel tube home-tubes"><${Head} title="YouTube" href="#/youtube" more=${html`${ic('youtube')}Все ролики`} />${list.length ? html`<ul>${list.map((v) => html`<${Video} key=${v.id} v=${v} by=${st.pub.channels.find((c) => c.id === v.channel_id)} />`)}</ul>` : html`<p class="muted">Роликов пока нет.</p>`}</section>`;
}

const BLOCKS = {
  order: ['Приказ на вайп', 'hq', 'Сервер, старт и цель', OrderBlock], play: ['Кто в игре', 'players', 'К кому можно залететь', Play], voice: ['Голосом в Discord', 'discord', 'Кто сидит в каналах', Voice],
  chron: ['Летопись', 'chronicle', 'Последние записи о вайпах', ChronicleBlock], meets: ['Сборы', 'meets', 'Ближайшие, ответить можно сразу', MeetsBlock], news: ['Новости', 'tickets', 'Объявления клана', News],
  wipe: ['До вайпа', 'clock', 'Отсчёт до глобального вайпа', ({ st }) => html`<${Countdown} time=${st.pub?.site?.wipe_time} />`], top: ['Топ вайпа', 'wipe', 'Пятеро лучших по убийствам', TopBlock], tube: ['YouTube', 'youtube', 'Свежие ролики каналов', Tube],
};
const WIDE = { order: 2, play: 2, chron: 2 };
const START = { d: ['order', 'voice', 'play', 'meets', 'chron', 'wipe', 'top', 'news', 'tube'], off: [] };
// Новые блоки, которых в сохранённом наборе ещё нет, встают в конец. Незнакомые пропускаем
function tidy(saved) {
  const x = saved || { ...START, two: Object.keys(WIDE), three: [] }, known = (l) => [...new Set(l || [])].filter((k) => BLOCKS[k]);
  const off = known(x.off), fill = (l) => { const on = known(l).filter((k) => !off.includes(k)); return [...on, ...START.d.filter((k) => !on.includes(k) && !off.includes(k))]; };
  const d = fill(x.d);
  return { d, m: x.m ? fill(x.m) : d, off, two: known(x.two), three: known(x.three) };
}

export function InsidePage(props) {
  const { st } = props;
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    const load = () => store.loadHome().catch(() => {});
    store.loadHome().catch(fail);
    const t = setInterval(() => { if (!document.hidden) load(); }, 30_000), back = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, []);
  const n = st.home?.playing.length || 0;
  const save = async (x) => { if (await attempt(() => store.arrangeHome(x), x ? 'Главная сохранена' : 'Блоки стоят как вначале')) setEdit(false); };
  return html`<section class="inside"><${PageHead} title=${`Аве, ${(nickOf(st, st.me.discord_id)?.nick || st.me.display_name).replace(/\s*\(.*\)\s*$/, '')}`} lead=${n ? `${plural(n, 'Сейчас играет', 'Сейчас играют', 'Сейчас играют')} ${n} из клана.` : 'Что происходит в клане прямо сейчас.'} />
    <${Cubes} now=${tidy(st.homeLayout)} edit=${edit} info=${(k) => BLOCKS[k]} render=${(k, w) => { const B = BLOCKS[k][3]; return html`<${B} ...${props} w=${w} />`; }} onSave=${save} onClose=${() => setEdit(false)} />
    ${!edit && html`<p class="home-out"><a class="act" href="#/">${ic('home')}Страница клана для гостей</a><button type="button" class="act" onClick=${() => { setEdit(true); setTimeout(() => { const y = document.querySelector('.cubes').getBoundingClientRect().top + scrollY - (innerWidth > 900 ? 92 : 12); scrollTo({ top: y, behavior: 'smooth' }); }, 60); }}>${ic('board')}Настроить блоки</button></p>`}</section>`;
}
