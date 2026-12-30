import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, Dialog, Busy, Confirm, Avatar, Status, Bans, CopyId, WriteDiscord, WriteTelegram, hours, ic } from './ui.js';
import { clanStatus } from './status.js';
import { NewLogin, useMissing } from './links.js';
import { HOW, NAME as SEEN, isNow } from './seen.js';
import { fmtDate, fmtDay, fmtFull, ago, steamName, otherNames } from './logic.js';

/* Настройки → Доступ: кто входил на сайт, что у кого привязано и что менялось */
const ACCESS = { owner: 'Владелец', admin: 'Админ', viewer: 'Участник', pending: 'Нет доступа' };
// Рекруты и резерв решения не ждут: у них свой, урезанный доступ
const limited = (st, p) => {
  const m = p.access === 'pending' && !p.manual && st.discord_members.find((x) => x.id === p.discord_id);
  const s = m && clanStatus(st, m);
  return s === 'Рекрут' || s === 'Резерв' ? s : null;
};
// Решения ждёт тот, кто уже всё привязал. Остальным сначала нужно закончить привязку
export const isWaiting = (st, p) => p.access === 'pending' && !p.manual && !p.held && !limited(st, p) && !(st.logins?.on && !(p.discord_id && p.steam_id));


/* История: вошёл, вышел, привязал, отвязал, сменился доступ. Копит её база */
const LINKS = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
function said({ kind, what, held, by }) {
  if (kind === 'link') return by ? `Привязан ${LINKS[what]}, сделал ${by}` : `Привязал ${LINKS[what]}`;
  if (kind === 'unlink') return by ? `Отвязан ${LINKS[what]}, сделал ${by}` : `Отвязал ${LINKS[what]}`;
  if (kind === 'access') {
    const text = held ? { admin: 'Права админа ждут привязок', viewer: 'Доступ участника ждёт привязок' }[what] : { owner: 'Стал владельцем', admin: 'Стал админом', viewer: 'Открыт доступ участника', pending: 'Доступ закрыт' }[what];
    return by ? `${text}, решил ${by}` : text;
  }
  return { new: 'Впервые вошёл на сайт', in: 'Вошёл на сайт', out: 'Вышел из аккаунта', left: 'Ушёл с сервера Discord', back: 'Зашёл на сервер Discord', gone: 'Отозвал согласие на обработку данных' }[kind];
}
const isLoss = (e) => ['out', 'unlink', 'left', 'gone'].includes(e.kind) || (e.kind === 'access' && (e.what === 'pending' || e.held));
const KINDS = [['', 'Всё'], ['in,out,new', 'Вход и выход'], ['link,unlink', 'Привязки'], ['access,gone', 'Доступ'], ['left,back', 'Discord']];
const time = (d) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const when = (d) => (d ? ` ${fmtDate(d)}` : '');
// Отвязанное показываем, только пока его и правда нет
const marksOf = (m, miss) => (!m ? [] : [m.out && `Вышел из аккаунта${when(m.out_at)}`, m.left && `Ушёл с сервера Discord${when(m.left_at)}`,
  ...Object.entries(m.lost || {}).filter(([k]) => miss.includes(k)).map(([k, at]) => `Отвязал ${LINKS[k]}${when(at)}`)].filter(Boolean));

function Log({ list, people }) {
  const days = [];
  for (const e of list) { const d = fmtDay(e.at); if (days[days.length - 1]?.d !== d) days.push({ d, list: [] }); days[days.length - 1].list.push(e); }
  return html`<div class="plog">${days.map(({ d, list }) => html`<section key=${d}><h3>${d}</h3><ul>${list.map((e) => { const p = people?.get(e.who); return html`<li key=${e.id} class=${isLoss(e) ? 'plog-row is-loss' : 'plog-row'}>
    <time datetime=${e.at}>${time(e.at)}</time>${people && html`<strong>${p?.display_name || 'Без имени'}</strong>`}<span>${said(e)}</span></li>`; })}</ul></section>`)}</div>`;
}

/* Карточка человека: всё, что сайт о нём знает. Видят владелец и админы */
function PersonCard({ st, p, line, isOwner, onClose, open, openMember }) {
  const [d, setD] = useState(null);
  const [log, setLog] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { store.personCard(p.id).then(setD, () => setD({ bad: true })); store.personLog(p.id).then(setLog, () => setLog([])); }, [p.id]);
  const m = st.discord_members.find((x) => x.id === p.discord_id), players = st.players.filter((x) => (p.discord_id && x.discord_id === p.discord_id) || (p.steam_id && x.steam_id === p.steam_id)).sort((a, b) => !!a.main_id - !!b.main_id);
  const roles = m ? st.discord_roles.filter((r) => m.roles.includes(r.id)).sort((a, b) => b.position - a.position) : [];
  const ok = d && !d.bad, tg = ok ? d.tg : null;
  const go = (f) => { onClose(); f(); };
  const seen = ok ? Object.entries({ ...d.seen, ...(d.site ? { site: { at: d.site } } : {}) }).sort((a, b) => new Date(b[1].at) - new Date(a[1].at)) : [];
  return html`<${Dialog} title=${p.display_name || 'Без имени'} onClose=${onClose} wide>
    <div class="card-top"><${Avatar} src=${p.avatar_url} name=${p.display_name || '?'} /><dl class="facts">
      <div><dt>Доступ</dt><dd>${line}</dd></div>
      ${m && html`<div><dt>Статус в клане</dt><dd>${clanStatus(st, m)}</dd></div>`}
      ${ok && html`<div><dt>На сайте с</dt><dd>${fmtDay(d.made)}${d.agreed ? '' : ', согласие не дал'}</dd></div>
      <div><dt>Сборы</dt><dd>${d.meets.yes || d.meets.came ? `Обещал прийти: ${d.meets.yes}, пришёл: ${d.meets.came}` : 'Ещё не отвечал'}</dd></div>`}
    </dl></div>
    <div class="write-to"><${WriteTelegram} tg=${tg} wait=${!d} />${p.discord_id ? html`<${WriteDiscord} id=${p.discord_id} />` : html`<button type="button" class="btn" disabled>Discord не привязан</button>`}</div>
    ${d?.bad && html`<p class="notice">Часть данных не загрузилась. Закрой карточку и открой ещё раз.</p>`}
    <section class="person-part"><h3>Привязки</h3><dl class="facts">
      <div><dt>Google</dt><dd>${!d ? '…' : d.google ? 'Привязан' : 'Не привязан'}</dd></div>
      <div><dt>Discord</dt><dd>${!p.discord_id ? 'Не привязан' : m ? html`${m.nick}, @${m.username}` : 'Привязан, но на сервере клана его нет'}</dd></div>
      <div><dt>Telegram</dt><dd>${!d ? '…' : !tg ? 'Не привязан' : `${tg.name || 'Без имени'}${tg.username ? `, @${tg.username}` : ', без @ника'}${tg.started ? '' : ', боту не писал'}`}</dd></div>
      ${tg?.chats.length > 0 && html`<div><dt>В чатах</dt><dd>${tg.chats.join(', ')}</dd></div>`}
      ${roles.length > 0 && html`<div><dt>Роли</dt><dd class="chips">${roles.map((r) => html`<span class="chip" key=${r.id} style=${{ '--rank': r.color || '#ab9c8b' }}>${r.name}</span>`)}</dd></div>`}</dl>
      ${m && html`<p><button type="button" class="act" onClick=${() => go(() => openMember(m.id))}>${ic('discord')}Карточка Discord и роли</button></p>`}</section>
    <section class="person-part"><h3>Steam</h3>${!players.length ? html`<p class="muted">Не привязан.</p>` : html`<ul class="person-steam">${players.map((x) => html`<li key=${x.id}><${Avatar} src=${x.avatar_url} name=${steamName(x)} />
        <span><button type="button" class="name" onClick=${() => go(() => open(x.id))}>${steamName(x)}</button><small>${x.rust_hours != null ? `${hours(x.rust_hours)} в Rust` : 'Часы скрыты'}${x.rust_hours_2w ? `, ${hours(x.rust_hours_2w)} за 2 недели` : ''}</small></span>
        <span><${Status} p=${x} />${(x.vac_bans > 0 || x.game_bans > 0) && html`<${Bans} p=${x} />`}</span><${CopyId} id=${x.steam_id} /></li>`)}</ul>`}</section>
    <section class="person-part"><h3>Последний раз в сети</h3>${!d ? html`<p class="muted">Загружаем…</p>` : !seen.length ? html`<p class="muted">Отметок пока нет.</p>` : html`<dl class="facts">${seen.map(([k, x]) => html`<div key=${k}><dt>${SEEN[k]}</dt><dd title=${fmtFull(x.at)}>${isNow(x) ? 'Сейчас' : ago(x.at)}${HOW[x.how] ? html` <span class="muted">${HOW[x.how]}</span>` : ''}</dd></div>`)}</dl>`}</section>
    <section class="person-part"><h3>История</h3>${!log ? html`<p class="muted">Загружаем…</p>` : !log.length ? html`<p class="muted">Записей пока нет.</p>` : html`<${Log} list=${all ? log : log.slice(0, 6)} />${log.length > 6 && !all && html`<button type="button" class="act" onClick=${() => setAll(true)}>${ic('down')}Показать всё: ${log.length}</button>`}`}</section>
  </${Dialog}>`;
}

function AllLog({ board, people }) {
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(40);
  if (!board) return html`<p class="muted">Загружаем…</p>`;
  const list = board.log.filter((e) => !kind || kind.split(',').includes(e.kind));
  return html`<div class="filters"><select aria-label="Какие события" value=${kind} onChange=${(e) => { setKind(e.target.value); setLimit(40); }}>${KINDS.map(([k, t]) => html`<option value=${k}>${t}</option>`)}</select></div>
    ${list.length ? html`<div class="panel plog-all"><${Log} list=${list.slice(0, limit)} people=${people} /></div>` : html`<p class="muted">Таких событий пока нет.</p>`}
    ${list.length > limit && html`<button class="btn more" onClick=${() => setLimit(limit + 40)}>Показать ещё ${Math.min(40, list.length - limit)}</button>`}
    <p class="muted">Здесь последние 200 событий, у каждого человека есть своя история. Записи хранятся 12 месяцев. Входы и выходы админов не записываются.</p>`;
}

export function AccessList({ st, isOwner, open, openMember }) {
  const [view, setView] = useState('people');
  const [group, setGroup] = useState('');
  const [person, setPerson] = useState(null);
  const [board, setBoard] = useState(null);
  const missing = useMissing(st);
  useEffect(() => {
    const load = () => document.hidden || store.peopleBoard().then(setBoard, () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [st.profiles]);
  const marks = board?.marks || {};
  const order = (p) => (isWaiting(st, p) ? 0 : { owner: 1, admin: 2, viewer: 3, pending: 4 }[p.access]);
  // Сначала те, кому нужно решение, дальше по числу привязок. Кто вошёл только через Google, оказывается внизу
  const lacks = (p) => (isWaiting(st, p) ? -1 : missing.of(p.id).filter((k) => LINKS[k]).length);
  const all = [...st.profiles].sort((a, b) => lacks(a) - lacks(b) || order(a) - order(b) || a.display_name.localeCompare(b.display_name, 'ru'));
  const GROUPS = [['', 'Все', () => true], ['admins', 'Админы', (p) => ['owner', 'admin'].includes(p.access)], ['viewers', 'Участники', (p) => p.access === 'viewer'],
    ['wait', 'Ждут одобрения', (p) => isWaiting(st, p)], ['closed', 'Нет доступа', (p) => p.access === 'pending' && !isWaiting(st, p)],
    ['miss', 'Не всё привязано', (p) => !!missing.names(p.id)], ['out', 'Вышли', (p) => marks[p.id]?.out || marks[p.id]?.left]]
    .map(([k, label, fits]) => [k, label, fits, all.filter(fits).length]).filter(([k, , , n]) => !k || n || k === group);
  const list = all.filter(GROUPS.find(([k]) => k === group)[2]);
  const aka = (p) => p.discord_id && otherNames({ name: p.display_name, steam: st.players.find((x) => x.discord_id === p.discord_id && !x.main_id)?.nickname, tg: st.tgNames?.[p.discord_id] });
  const line = (p) => `${p.held ? `${ACCESS[p.held]}, ждёт привязок` : isWaiting(st, p) ? 'Ждёт одобрения' : { Рекрут: 'Рекрут: только свой чат', Резерв: 'Резерв: свой чат и летопись' }[limited(st, p)] || ACCESS[p.access]}${p.access !== 'owner' && !p.held && !isWaiting(st, p) ? (p.manual ? ', вручную' : ', по роли Discord') : ''}`;
  const change = (p, v) => attempt(() => store.setAccess(p.id, v), v === 'auto' ? `${p.display_name}: доступ по роли Discord` : `${p.display_name}: ${ACCESS[v].toLowerCase()}`);
  const without = (p, on) => attempt(async () => { await store.setNoTelegram(p.id, on); await missing.load(); }, on ? `${p.display_name}: Telegram больше не нужен` : `${p.display_name}: Telegram снова нужен`);
  return html`<div class="block">
    <div class="segments access-view" role="group" aria-label="Что показать">${[['people', 'Люди'], ['log', 'История']].map(([k, t]) => html`<button type="button" key=${k} aria-pressed=${view === k} onClick=${() => setView(k)}>${t}</button>`)}</div>
    ${view === 'log' ? html`<${AllLog} board=${board} people=${new Map(st.profiles.map((p) => [p.id, p]))} />` : html`
    <div class="tally" role="group" aria-label="Кого показать">${GROUPS.map(([k, t, , n]) => html`<button type="button" class="chip-btn" key=${k} aria-pressed=${group === k} onClick=${() => setGroup(k)}>${t} <b>${n}</b></button>`)}</div>
    <ul class="rows panel list-panel">${list.map((p) => {
      const fixed = p.access === 'owner' || p.id === st.me.id || (!isOwner && p.access === 'admin');
      return html`<li key=${p.id} class="row access-row">
        <button type="button" class="who" aria-label=${`Карточка: ${p.display_name}`} onClick=${() => setPerson(p)}><${Avatar} src=${p.avatar_url} name=${p.display_name || '?'} /><span class="who-text"><span class="who-name">${p.display_name}</span>${aka(p) && html`<span class="who-aka">${aka(p)}</span>`}<span class="who-sub">${line(p)}</span>${missing.names(p.id) && html`<span class="who-miss">Нет: ${missing.names(p.id)}</span>`}${missing.of(p.id).includes('no_telegram') && html`<span class="who-sub">Пускаем без Telegram</span>`}${marksOf(marks[p.id], missing.of(p.id)).map((t) => html`<span class="who-mark" key=${t}>${t}</span>`)}</span></button>
        ${isOwner && st.logins?.on && missing.of(p.id).includes('telegram') && html`<${Confirm} cls="" ask=${missing.of(p.id).length > 1 ? 'Не требовать Telegram' : 'Пустить без Telegram'} sure="Да, без Telegram" onYes=${() => without(p, true)} />`}
        ${isOwner && st.logins?.on && missing.of(p.id).includes('no_telegram') && html`<${Confirm} ask="Требовать Telegram" sure="Точно требовать" onYes=${() => without(p, false)} />`}
        ${!fixed && isWaiting(st, p) && html`<${Busy} class="btn btn-main" onClick=${() => change(p, 'viewer')}>Одобрить</${Busy}>`}
        ${!fixed && html`<select aria-label=${`Доступ: ${p.display_name}`} value=${p.manual ? p.held || p.access : 'auto'} onChange=${async (e) => {
            const el = e.target;
            if (!await change(p, el.value)) el.value = p.manual ? p.held || p.access : 'auto';
          }}>
            <option value="auto">По роли Discord</option><option value="viewer">Участник</option>
            ${isOwner && html`<option value="admin">Админ</option>`}
            <option value="pending">Закрыть доступ</option></select>`}
      </li>`;
    })}</ul>
    <p class="muted">Участник смотрит, админ редактирует. Доступ по роли меняется вместе с Discord, выставленный вручную остаётся как есть.</p>`}
    ${isOwner && html`<${NewLogin} st=${st} />`}
    ${person && html`<${PersonCard} st=${st} p=${person} line=${line(person)} isOwner=${isOwner} open=${open} openMember=${openMember} onClose=${() => setPerson(null)} />`}
  </div>`;
}
