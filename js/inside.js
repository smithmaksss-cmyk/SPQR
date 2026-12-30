import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Busy, Avatar, Icon, copy, ic } from './ui.js';
import { useDrag, shift } from './drag.js';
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
function Face({ st, id, name, openMember, children }) {
  const m = nickOf(st, id), n = m?.nick || name || 'Участник';
  return html`<button type="button" class="face" disabled=${!m} onClick=${() => openMember(id)} title=${m ? 'Открыть карточку' : null}><${Avatar} src=${m?.avatar_url} name=${n} key=${m?.avatar_url} /><span>${n}${children}</span></button>`;
}
const Head = ({ title, count, href, more }) => html`<header class="home-block-head"><h2>${title}${count > 0 && html` <span class="head-count">${count}</span>`}</h2>${href && html`<a class="act" href=${href} ...${/^http/.test(href) ? blank : {}}>${more}</a>`}</header>`;

/* Кто в игре. Раст собираем по серверам: видно, к кому можно зайти */
function Play({ st, openMember }) {
  const b = st.home;
  if (!b) return html`<section class="panel"><${Head} title="Кто в игре" /><p class="muted">Загрузка…</p></section>`;
  const servers = new Map(), games = new Map(), idle = [];
  const put = (map, k, p) => map.set(k, [...(map.get(k) || []), p]);
  for (const p of b.playing) { if (p.rust && p.addr) put(servers, p.addr, p); else if (p.rust) idle.push(p); else put(games, p.game || 'Другая игра', p); }
  const ours = st.hq?.now?.server_addr, list = [...servers].sort((a, c) => (c[0] === ours) - (a[0] === ours) || c[1].length - a[1].length);
  const faces = (l) => html`<div class="faces">${l.map((p) => html`<${Face} key=${p.id} st=${st} id=${p.discord_id} name=${st.players.find((x) => x.id === p.id)?.nickname} openMember=${openMember} />`)}</div>`;
  return html`<section class="panel"><${Head} title="Кто в игре" count=${b.playing.length} />
    ${!b.playing.length && html`<p class="muted">${b.all ? 'Сейчас никто не играет.' : 'Сейчас никого не видно. Здесь те, кто сам включил показ.'}</p>`}
    ${list.map(([addr, l]) => html`<div class="play-server" key=${addr}><div class="play-top"><h3>${l[0].server || addr}${addr === ours && html`<span class="play-ours">Сервер клана</span>`}</h3>
        <span class="play-go"><a class="btn btn-main" href=${`steam://connect/${addr}`}>Залететь</a><button type="button" class="act act-icon" title="Скопировать команду для консоли" aria-label="Скопировать команду для консоли" onClick=${() => copy(`client.connect ${addr}`, 'Скопировано. Вставь в консоль Rust, она открывается по F1')}>${ic('copy')}</button></span></div>${faces(l)}</div>`)}
    ${idle.length > 0 && html`<div class="play-server"><h3>В Rust, сервер не виден</h3>${faces(idle)}</div>`}
    ${[...games].map(([g, l]) => html`<div class="play-server" key=${g}><h3>${g}</h3>${faces(l)}</div>`)}
    ${st.me.steam_id && html`<label class="check play-share"><input type="checkbox" checked=${b.open} onChange=${async (e) => { const el = e.target, on = el.checked; if (!await attempt(() => store.sharePlay(on), on ? 'Клан видит, где ты играешь' : 'Показ выключен')) el.checked = !on; }} /><span>Показывать клану, где я играю<small>${b.all ? 'Ты видишь всех, потому что ты админ. Остальные видят только тех, кто включил показ.' : 'Без этой галочки твою игру видят только админы.'}</small></span></label>`}</section>`;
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
function Tube({ st }) {
  const list = [...(st.pub?.videos || [])].filter((v) => v.kind !== 'short').sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, 2);
  return html`<section class="panel tube home-tubes"><${Head} title="YouTube" href="#/youtube" more=${html`${ic('youtube')}Все ролики`} />${list.length ? html`<ul>${list.map((v) => html`<${Video} key=${v.id} v=${v} by=${st.pub.channels.find((c) => c.id === v.channel_id)} />`)}</ul>` : html`<p class="muted">Роликов пока нет.</p>`}</section>`;
}

const BLOCKS = {
  order: ['Приказ на вайп', 'hq', 'Сервер, старт и цель', OrderBlock], play: ['Кто в игре', 'players', 'К кому можно залететь', Play], voice: ['Голосом в Discord', 'discord', 'Кто сидит в каналах', Voice],
  chron: ['Летопись', 'chronicle', 'Последние записи о вайпах', ChronicleBlock], meets: ['Сборы', 'meets', 'Ближайшие, ответить можно сразу', MeetsBlock], news: ['Новости', 'tickets', 'Объявления клана', News],
  wipe: ['До вайпа', 'clock', 'Отсчёт до глобального вайпа', ({ st }) => html`<${Countdown} time=${st.pub?.site?.wipe_time} />`], top: ['Топ вайпа', 'wipe', 'Пятеро лучших по убийствам', TopBlock], tube: ['YouTube', 'youtube', 'Свежие ролики каналов', Tube],
};
const START = { l: ['order', 'play', 'chron', 'news'], r: ['voice', 'meets', 'wipe', 'top', 'tube'], off: [] };
// На телефоне один столбец. Пока человек не расставил его сам, берём из двух столбцов по очереди
const weave = (l, r) => Array.from({ length: Math.max(l.length, r.length) }, (_, i) => [l[i], r[i]]).flat().filter(Boolean);
// Новые блоки, которых в сохранённом наборе ещё нет, показываем в конце. Незнакомые пропускаем
function tidy(saved) {
  const seen = new Set(), take = (l) => (l || []).filter((k) => BLOCKS[k] && !seen.has(k) && seen.add(k));
  const x = saved || START, out = { l: take(x.l), r: take(x.r), off: take(x.off) };
  out.r.push(...Object.keys(BLOCKS).filter((k) => !seen.has(k)));
  const on = new Set([...out.l, ...out.r]), m = [...new Set(x.m || [])].filter((k) => on.has(k));
  if (x.m) out.m = [...m, ...[...on].filter((k) => !m.includes(k))];
  return out;
}
const NARROW = matchMedia('(max-width: 900px)');
function useNarrow() {
  const [n, setN] = useState(NARROW.matches);
  useEffect(() => { const on = () => setN(NARROW.matches); NARROW.addEventListener('change', on); return () => NARROW.removeEventListener('change', on); }, []);
  return n;
}

function Arrange({ now, one, onSave, onClose }) {
  const [x, setX] = useState(() => (one ? { m: now.m || weave(now.l, now.r), off: now.off } : { l: now.l, r: now.r, off: now.off }));
  const drag = useDrag((id, to, before) => setX((o) => shift(o, id, to, before)));
  const main = one ? ['m'] : ['l', 'r'];
  const step = (k, id, d) => setX((o) => { const l = [...o[k]], i = l.indexOf(id), j = i + d; if (j < 0 || j >= l.length) return o; [l[i], l[j]] = [l[j], l[i]]; return { ...o, [k]: l }; });
  const save = () => {
    if (!one) return onSave({ ...x, ...(now.m ? { m: now.m.filter((k) => !x.off.includes(k)) } : {}) });
    // На телефоне меняем только порядок одного столбца. Скрытые блоки общие, вернувшиеся встают на компьютере справа
    const off = new Set(x.off), had = new Set([...now.l, ...now.r]);
    return onSave({ l: now.l.filter((k) => !off.has(k)), r: [...now.r.filter((k) => !off.has(k)), ...x.m.filter((k) => !had.has(k))], off: x.off, m: x.m });
  };
  const tile = (k, id, i, n) => { const [title, icon, why] = BLOCKS[id]; return html`<li key=${id} data-item=${id} class=${`tile-move ${drag.held === id ? 'is-held' : ''}`} ...${drag.grab(id)}>
      <span class="tile-grip" ...${drag.grab(id, true)} aria-hidden="true"><${Icon} name=${icon} size=${20} /></span><span class="tile-text"><b>${title}</b><small>${why}</small></span>
      <span class="tile-tools">${k === 'off' ? html`<button type="button" class="act" onClick=${() => setX((o) => shift(o, id, main[main.length - 1], null))}>${ic('plus')}Вернуть</button>`
        : html`<button type="button" class="icon-btn" disabled=${!i} aria-label=${`Выше: ${title}`} title="Выше" onClick=${() => step(k, id, -1)}><${Icon} name="up" /></button><button type="button" class="icon-btn" disabled=${i === n - 1} aria-label=${`Ниже: ${title}`} title="Ниже" onClick=${() => step(k, id, 1)}><${Icon} name="down" /></button>
          <button type="button" class="icon-btn" aria-label=${`Скрыть: ${title}`} title="Скрыть" onClick=${() => setX((o) => shift(o, id, 'off', null))}><${Icon} name="x" /></button>`}</span></li>`; };
  const col = (k) => { const l = drag.view(k, x[k]); return html`<ul class=${`home-col drop-col ${k === 'off' ? 'drop-off' : ''}`} data-list=${k} key=${k}>${l.map((id, i) => tile(k, id, i, l.length))}${!l.length && html`<li class="drop-empty">${k === 'off' ? 'Перетащи сюда то, что не нужно' : 'Перетащи блок сюда'}</li>`}</ul>`; };
  return html`<div class="arrange"><div class="arrange-bar"><p>Перетащи блоки, как удобно. Так главная будет выглядеть только у тебя.</p>
      <div class="arrange-act"><${Busy} class="btn" onClick=${() => onSave(null)}>Как было вначале</${Busy}><button type="button" class="btn" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div></div>
    <div class=${one ? 'home-one' : 'home-two'}>${main.map(col)}</div><h2>Скрытые блоки</h2>${col('off')}</div>`;
}

export function InsidePage(props) {
  const { st } = props, one = useNarrow();
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    const load = () => store.loadHome().catch(() => {});
    store.loadHome().catch(fail);
    const t = setInterval(() => { if (!document.hidden) load(); }, 30_000), back = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, []);
  const now = tidy(st.homeLayout), n = st.home?.playing.length || 0;
  const block = (k) => { const B = BLOCKS[k][3]; return html`<${B} key=${k} ...${props} />`; };
  const save = async (x) => { if (await attempt(() => store.arrangeHome(x), x ? 'Расположение сохранено' : 'Блоки стоят как вначале')) setEdit(false); };
  return html`<section class="inside"><${PageHead} title=${`Аве, ${(nickOf(st, st.me.discord_id)?.nick || st.me.display_name).replace(/\s*\(.*\)\s*$/, '')}`} lead=${n && st.home.all ? `${plural(n, 'Сейчас играет', 'Сейчас играют', 'Сейчас играют')} ${n} из клана.` : 'Что происходит в клане прямо сейчас.'}>
      ${!edit && html`<button type="button" class="btn" onClick=${() => setEdit(true)}>Настроить блоки</button>`}</${PageHead}>
    ${edit ? html`<${Arrange} key=${one} now=${now} one=${one} onSave=${save} onClose=${() => setEdit(false)} />`
      : one ? html`<div class="home-one">${(now.m || weave(now.l, now.r)).map(block)}</div>`
      : html`<div class="home-two">${['l', 'r'].map((k) => html`<div class="home-col" key=${k}>${now[k].map(block)}</div>`)}</div>`}
    <p class="home-out"><a class="act" href="#/">${ic('home')}Страница клана для гостей</a></p></section>`;
}
