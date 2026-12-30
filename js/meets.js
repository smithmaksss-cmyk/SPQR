import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { useBoard, usePick, Recipients, PickNames, pickLine, bestVia, going, Care, MessageForm, Log } from './notify.js';
import { store, attempt, fail, toast, PageHead, Dialog, Busy, Confirm, Avatar, Search, Linkify, ic } from './ui.js';
import { plural, people, fmtMsk, fmtFull } from './logic.js';
import { toPeople } from './notify.js';
import { clanStatus } from './status.js';

const ANSWERS = [['yes', 'Буду'], ['maybe', 'Может быть'], ['no', 'Не буду']];
const ROLES = ['Рейд', 'PvP', 'Фарм', 'Стройка', 'Электрика', 'Пилот', 'Оборона'];
const REMIND = [['', 'Не напоминать'], [15, 'За 15 минут'], [30, 'За 30 минут'], [60, 'За час'], [180, 'За 3 часа'], [1440, 'За сутки']];
const OPEN = 3 * 36e5;
const letters = (n) => `${n} ${plural(n, 'сообщение', 'сообщения', 'сообщений')}`;
const time = (m) => Date.parse(m.starts_at);
export const isLive = (m, now = Date.now()) => !m.canceled_at && time(m) > now - OPEN;
export const myAnswer = (st, m) => m.answers.find((a) => a.id === st.meets?.me);
// Сколько сборов ждут моего ответа: кружок в меню
export const meetNews = (st) => (st.meets?.list || []).filter((m) => !m.canceled_at && time(m) > Date.now() && !myAnswer(st, m)).length;

function until(t) {
  const min = Math.round((t - Date.now()) / 6e4);
  if (min <= 0) return min > -180 ? 'Уже идёт' : '';
  if (min < 60) return `Через ${min} мин`;
  const h = Math.round(min / 60);
  if (h < 36) return `Через ${h} ч`;
  const d = Math.round(min / 1440);
  return `Через ${d} ${plural(d, 'день', 'дня', 'дней')}`;
}
const away = () => new Date().getTimezoneOffset() !== -180;
const nickOf = (st, id) => st.discord_members.find((m) => m.id === id);

const LEAD = { '': 'Когда играем и кто будет. Ответить можно здесь или кнопкой под сообщением бота.', past: 'Что было и кто пришёл.', came: 'Кто ходит на сборы, а кто только обещает. Видят админы.',
  new: 'Обычно хватает чата. В личку пиши, только если без человека никак.', send: 'Сообщение от бота клана. Обычно хватает чата, в личку пиши только важное.', edit: 'Поправь сбор и отметь, кому об этом сообщить.', call: 'Отметь, кого позвать ещё.',
  log: 'Последние 30 отправок. Любую можно убрать у всех, кому она пришла.' };
export function MeetsPage({ st, area, isAdmin, isOwner, sub, third, openMember }) {
  useEffect(() => {
    store.loadMeets().catch(fail);
    const t = setInterval(() => { if (!document.hidden) store.loadMeets().catch(() => {}); }, 30_000);
    return () => clearInterval(t);
  }, []);
  const page = sub === 'past' || (isAdmin && ['came', 'new', 'send', 'edit', 'call', 'log'].includes(sub)) ? sub : '';
  const nav = ['', 'past'].includes(page) ? [['meets', 'Ближайшие'], ['meets/past', 'Прошедшие']] : null;
  const title = { came: 'Явка', new: 'Новый сбор', send: 'Написать', edit: 'Изменить сбор', call: 'Позвать ещё', log: 'Отправленные' }[page] || 'Сборы';
  const list = st.meets?.list;
  const soon = (list || []).filter((m) => isLive(m)), past = (list || []).filter((m) => !isLive(m)).reverse();
  const cards = (l) => html`<div class="meets">${l.map((m) => html`<${Meet} key=${m.id} st=${st} m=${m} isAdmin=${isAdmin} openMember=${openMember} />`)}</div>`;
  const one = soon.find((m) => m.id === third);
  const fresh = html`<a class="btn btn-main" href="#/meets/new">Новый сбор</a>`;
  return html`<section class="notify">
    <${PageHead} title=${title} area=${area} lead=${LEAD[page]} nav=${nav} current=${page ? `meets/${page}` : 'meets'}>
      ${isAdmin && ['', 'past', 'came'].includes(page) && fresh}</${PageHead}>
    ${page === 'log' ? html`<${Log} st=${st} />` : page === 'send' ? html`<${WithBoard} st=${st} isOwner=${isOwner} openMember=${openMember} />`
      : !list ? html`<p class="muted">Загрузка…</p>`
      : page === 'new' ? html`<${MeetForm} key="new" st=${st} openMember=${openMember} />`
      : page === 'edit' || page === 'call' ? (one ? html`<${MeetForm} key=${`${page}${one.id}`} st=${st} meet=${one} more=${page === 'call'} openMember=${openMember} />` : html`<p class="muted">Этот сбор уже прошёл или отменён. <a class="act" href="#/meets">${ic('left')}К сборам</a></p>`)
      : page === 'came' ? html`<${CameTable} st=${st} list=${past} openMember=${openMember} />`
      : page === 'past' ? (past.length ? cards(past) : html`<p class="muted">Прошедших сборов ещё нет.</p>`)
      : soon.length ? cards(soon)
      : html`<div class="empty"><p>${isAdmin ? 'Ближайших сборов нет. Назначь время, и бот позовёт людей.' : 'Ближайших сборов нет. Когда админ назначит, сбор появится здесь.'}</p>${isAdmin && fresh}</div>`}
  </section>`;
}
// Рассылке нужны данные бота Telegram
function WithBoard(props) {
  const b = useBoard(props.st);
  if (!b || !props.st.meets) return html`<p class="muted">Загрузка…</p>`;
  return html`<${MessageForm} b=${b} ...${props} />`;
}

const Face = ({ st, id, openMember, note }) => { const m = nickOf(st, id); return html`<button class="face" onClick=${() => m && openMember(id)} title=${m ? 'Открыть карточку' : 'Нет на сервере'}><${Avatar} src=${m?.avatar_url} name=${m?.nick || '?'} key=${m?.avatar_url} /><span>${m?.nick || 'Участник'}${note && html`<small>${note}</small>`}</span></button>`; };

function Meet({ st, m, isAdmin, openMember }) {
  const [cancel, setCancel] = useState(false);
  const [mark, setMark] = useState(false);
  const live = isLive(m), d = new Date(m.starts_at), mine = myAnswer(st, m);
  const by = (a) => m.answers.filter((x) => x.answer === a);
  const busy = (r) => by('yes').filter((a) => a.role === r.name).length;
  const say = (answer, role = answer === 'yes' ? mine?.role : null) => attempt(() => store.answerMeet(m.id, answer, role));
  const said = new Set(m.answers.map((a) => a.id));
  const silent = isAdmin && live ? st.discord_members.filter((x) => clanStatus(st, x) === 'Гражданин' && !said.has(x.id)) : [];
  return html`<article class=${`panel meet ${m.canceled_at ? 'meet-off' : ''}`}>
    <time class="meet-date" datetime=${m.starts_at}><b>${d.getDate()}</b><span>${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }).replace(/^\d+\s/, '')}</span><small>${d.toLocaleDateString('ru-RU', { weekday: 'long' })}</small></time>
    <div class="meet-main"><header><div><h2>${m.title}</h2>
        <p class="meet-when"><b>${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</b>${away() && html` <span class="muted">у тебя, ${fmtMsk(m.starts_at)}</span>`} <span class=${m.canceled_at ? 'gone' : 'muted'}>${m.canceled_at ? 'Отменён' : live ? until(time(m)) : m.came_n ? `Пришли ${people(m.came_n)}` : ''}</span></p></div>
        ${isAdmin && live && html`<div class="meet-tools">${time(m) > Date.now() && html`<a class="btn" href=${`#/meets/call/${m.id}`}>Позвать ещё</a><a class="btn btn-quiet" href=${`#/meets/edit/${m.id}`}>Изменить</a>`}<button class="btn btn-quiet" onClick=${() => setCancel(true)}>Отменить</button></div>`}
        ${isAdmin && !m.canceled_at && time(m) <= Date.now() && html`<button class="btn" onClick=${() => setMark(true)}>${m.came?.length ? 'Изменить явку' : 'Отметить явку'}</button>`}</header>
      ${m.body && html`<p class="meet-body"><${Linkify} text=${m.body} /></p>`}
      ${live ? html`<div class="meet-answers" role="group" aria-label="Твой ответ">${ANSWERS.map(([k, t]) => html`<${Busy} key=${k} class=${`meet-say meet-${k}`} aria-pressed=${mine?.answer === k} disabled=${!st.meets.me} onClick=${() => say(k)}>${t}<b>${by(k).length}</b></${Busy}>`)}</div>`
        : !m.canceled_at && html`<p class="muted">${ANSWERS.map(([k, t]) => `${t}: ${by(k).length}`).join(', ')}${m.i_came ? '. Ты был на этом сборе' : ''}</p>`}
      ${m.roles.length > 0 && html`<div class="meet-roles"><h3>Роли</h3><div>${m.roles.map((r) => { const n = busy(r), my = mine?.answer === 'yes' && mine.role === r.name; return html`<${Busy} key=${r.name} class="meet-role" aria-pressed=${my} disabled=${!live || (!my && n >= r.need) || !st.meets.me} title=${my ? 'Освободить роль' : 'Занять роль'} onClick=${() => say('yes', my ? null : r.name)}>${r.name} <b>${n} из ${r.need}</b></${Busy}>`; })}</div></div>`}
      ${ANSWERS.map(([k, t]) => by(k).length > 0 && html`<div class="meet-who" key=${k}><h3>${t}</h3><div>${by(k).map((a) => html`<${Face} key=${a.id} st=${st} id=${a.id} openMember=${openMember} note=${a.role} />`)}</div></div>`)}
      ${silent.length > 0 && html`<details class="meet-silent"><summary>Не ответили: ${people(silent.length)}</summary><p class="muted">${silent.map((x) => x.nick).sort((a, b) => a.localeCompare(b, 'ru')).join(', ')}</p></details>`}
      <p class="muted meet-by">Назначил ${m.by_name}${m.remind && live ? `. Напоминание: ${REMIND.find(([k]) => k === m.remind)?.[1].toLowerCase() || `за ${m.remind} мин`}` : ''}</p>
    </div>
    ${cancel && html`<${CancelDialog} st=${st} m=${m} onClose=${() => setCancel(false)} />`}
    ${mark && html`<${CameDialog} st=${st} m=${m} onClose=${() => setMark(false)} />`}
  </article>`;
}

/* Блок на главной для своих: два ближайших сбора, ответить можно на месте */
export function MeetsBlock({ st, isAdmin }) {
  const list = (st.meets?.list || []).filter((m) => isLive(m)).slice(0, 2);
  return html`<section class="panel"><header class="home-block-head"><h2>Сборы</h2><a class="act" href="#/meets">${ic('meets')}Все сборы</a></header>
    ${!st.meets ? html`<p class="muted">Загрузка…</p>` : !list.length ? html`<p class="muted">Ближайших сборов нет.${isAdmin ? html` <a href="#/meets/new">Назначить</a>` : ''}</p>`
      : html`<div class="home-meets">${list.map((m) => { const mine = myAnswer(st, m), yes = m.answers.filter((a) => a.answer === 'yes').length; return html`<div class="home-meet" key=${m.id}><h3>${m.title}</h3><p class="muted">${fmtMsk(m.starts_at)}. ${until(time(m)).replaceAll(' ', '\u00a0')}</p>
        <div class="meet-answers" role="group" aria-label="Твой ответ">${ANSWERS.map(([k, t]) => html`<${Busy} key=${k} class=${`meet-say meet-${k}`} aria-pressed=${mine?.answer === k} disabled=${!st.meets.me} onClick=${() => attempt(() => store.answerMeet(m.id, k, k === 'yes' ? mine?.role : null))}>${t}</${Busy}>`)}</div><p class="muted">Идут: ${yes}</p></div>`; })}</div>`}</section>`;
}

function CancelDialog({ st, m, onClose }) {
  // Сразу отмечены только те, кто собирался. В чатах само приглашение просто исчезнет
  const p = usePick(st, bestVia(st, going(m)));
  const [list, setList] = useState(false);
  return html`<${Dialog} title="Отменить сбор?" onClose=${onClose} wide><p>${m.title}, ${fmtMsk(m.starts_at)}</p>
    <p>Приглашения и напоминания бот удалит у всех: и в личке, и в чатах.</p>
    <p>${p.total ? html`Об отмене напишет только тем, кто собирался. ${pickLine(p)}.` : 'Об отмене никому не напишет.'}</p>
    ${list ? html`<${Recipients} st=${st} p=${p} meet=${m} start="going" />` : html`<${PickNames} st=${st} p=${p} /><p><button type="button" class="act" onClick=${() => setList(true)}>${ic('players')}Выбрать, кому сообщить</button></p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Назад</button><${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.cancelMeet(m.id, p.targets), 'Сбор отменён')) onClose(); }}>${p.total ? 'Отменить сбор и сообщить' : 'Отменить сбор'}</${Busy}></div></${Dialog}>`;
}

const pad = (n) => String(n).padStart(2, '0');
const toInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const evening = () => { const d = new Date(); if (d.getHours() >= 20) d.setDate(d.getDate() + 1); d.setHours(21, 0, 0, 0); return d; };

/* Новый сбор, правка и «Позвать ещё»: слева сам сбор, справа кому написать */
function MeetForm({ st, meet = {}, more, openMember }) {
  const fresh = !meet.id, draft = useRef(meet.id || crypto.randomUUID());
  const [f, setF] = useState({ title: meet.title || '', body: meet.body || '', at: toInput(fresh ? evening() : new Date(meet.starts_at)), remind: fresh ? 60 : meet.remind || '' });
  const [roles, setRoles] = useState(meet.roles || []);
  const [own, setOwn] = useState('');
  const [asking, setAsking] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const p = usePick(st);
  const put = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const need = (name, n) => setRoles(n < 1 ? roles.filter((r) => r.name !== name) : roles.some((r) => r.name === name) ? roles.map((r) => (r.name === name ? { ...r, need: Math.min(99, n) } : r)) : [...roles, { name, need: 1 }]);
  const when = new Date(f.at), late = !(when > new Date());
  const names = [...new Set([...ROLES, ...roles.map((r) => r.name)])];
  const moved = !fresh && (f.title.trim() !== meet.title || f.body.trim() !== meet.body || f.at !== toInput(new Date(meet.starts_at)) || JSON.stringify(roles) !== JSON.stringify(meet.roles.map(({ name, need: n }) => ({ name, need: n }))));
  const told = new Set((meet.told || []).map((t) => t.id)), again = p.targets.filter((t) => told.has(t.id)).length;
  const save = async () => {
    // Время не трогали: отправляем как было, с точностью до секунды
    const starts_at = !fresh && f.at === toInput(new Date(meet.starts_at)) ? meet.starts_at : when.toISOString();
    const r = await attempt(() => store.saveMeet({ id: draft.current, fresh, title: f.title, body: f.body, starts_at, roles, remind: f.remind ? Number(f.remind) : null, targets: p.targets, urgent }).then((n) => ({ n })));
    if (!r) return;
    p.remember();
    const what = fresh ? 'Сбор создан' : moved ? 'Сбор изменён' : 'Сохранено';
    toast(r.n ? `${what}. ${letters(r.n)} уйдёт через минуту` : p.total ? `${what}. Писать некому: этим людям сегодня уже писали` : what);
    location.hash = '#/meets';
  };
  const submit = (e) => { e.preventDefault(); if (late) return toast('Время сбора должно быть впереди', { error: true }); if (p.total) setAsking(true); else save(); };
  return html`<div class="compose compose-meet"><form class="panel compose-text meet-form" onSubmit=${submit}>
      
      <label class="field"><span>Что за сбор</span><input required maxlength="100" placeholder="Рейд на карьер" value=${f.title} onInput=${put('title')} /></label>
      <div class="meet-two"><label class="field"><span>Когда</span><input type="datetime-local" required value=${f.at} onInput=${put('at')} />${away() && !Number.isNaN(when.getTime()) && html`<small>${fmtMsk(when)}</small>`}</label>
        <label class="field"><span>Напомнить</span><select value=${f.remind} onChange=${put('remind')}>${REMIND.map(([k, t]) => html`<option key=${k} value=${k}>${t}</option>`)}</select></label></div>
      ${f.remind !== '' && html`<p class="muted">Напоминание получат только те, кто ответил «Буду» или «Может быть».</p>`}
      <label class="field"><span>Подробности</span><textarea rows="3" maxlength="1000" placeholder="Сервер, что взять с собой" value=${f.body} onInput=${put('body')}></textarea></label>
      <fieldset><legend>Кто нужен</legend><div class="meet-pick">${names.map((name) => { const r = roles.find((x) => x.name === name); return r
        ? html`<span class="meet-need" key=${name}>${name}<button type="button" aria-label=${`Меньше: ${name}`} onClick=${() => need(name, r.need - 1)}>−</button><b>${r.need}</b><button type="button" aria-label=${`Больше: ${name}`} onClick=${() => need(name, r.need + 1)}>+</button></span>`
        : html`<button type="button" class="meet-add" key=${name} onClick=${() => need(name, 1)}>${name}</button>`; })}
        <input class="meet-own" maxlength="30" aria-label="Своя роль" placeholder="Своя роль, Enter" value=${own} onInput=${(e) => setOwn(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); const x = own.trim(); if (x && !roles.some((r) => r.name === x)) need(x, 1); setOwn(''); } }} /></div></fieldset>
      <button class="btn btn-main btn-big" disabled=${!f.title.trim()}>${fresh ? (p.total ? 'Создать и позвать' : 'Создать сбор') : p.total ? (moved ? 'Сохранить и сообщить' : 'Позвать') : 'Сохранить'}</button>
      <p class="muted">${p.total ? `Уйдёт ${letters(p.total)}. ${pickLine(p)}` : 'Никто не отмечен: сбор будет на сайте, бот никому не напишет.'}</p>
      ${!fresh && !more && html`<p class="muted">Уже отправленные приглашения поменяются сами, без нового уведомления. Отмечай людей, только если изменение важное.</p>`}
      ${!fresh && html`<button type="button" class="btn btn-quiet" onClick=${() => { location.hash = '#/meets'; }}>Не менять</button>`}</form>
    <${Recipients} st=${st} p=${p} openMember=${openMember} meet=${fresh ? null : meet} start=${more ? 'silent' : fresh ? 'Гражданин' : 'going'} />
    ${asking && html`<${Dialog} title=${moved ? 'Сообщить об изменении?' : 'Позвать людей?'} onClose=${() => setAsking(false)}>
      <blockquote class="letter">${`${moved && again ? 'Сбор изменился' : 'Сбор'}: ${f.title}\n${fmtMsk(when)}${f.body ? `\n\n${f.body}` : ''}${roles.length ? `\n\nНужны: ${roles.map((r) => `${r.name} (${r.need})`).join(', ')}` : ''}`}</blockquote>
      <${PickNames} st=${st} p=${p} />
      <p class="muted">Под сообщением будут кнопки «Буду», «Может быть» и «Не буду».${moved && again && again < p.total ? ' Кого зовёшь впервые, получат обычное приглашение.' : ''} После сбора бот сам уберёт его из лички.</p>
      <${Care} p=${p} urgent=${urgent} setUrgent=${setUrgent} soon=${when} />
      <div class="actions"><button class="btn" onClick=${() => setAsking(false)}>Назад</button><${Busy} class="btn btn-main" onClick=${save}>${p.dm ? `Да, написать ${toPeople(p.dm)} лично` : 'Да, отправить в чат'}</${Busy}></div></${Dialog}>`}</div>`;
}

/* Явка: отмечает админ, сайт подсказывает, кто в это время был в Rust */
function CameDialog({ st, m, onClose }) {
  const [on, setOn] = useState(() => new Set(m.came || []));
  const [seen, setSeen] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { store.meetSeen(m.id).then((x) => setSeen(new Set(x)), () => setSeen(new Set())); }, []);
  const said = new Map(m.answers.map((a) => [a.id, a.answer])), t = q.trim().toLowerCase();
  const order = (id) => ({ yes: 0, maybe: 1, no: 2 }[said.get(id)] ?? 3);
  const list = st.discord_members.filter((x) => clanStatus(st, x) !== 'Не в клане' || on.has(x.id) || said.has(x.id)).filter((x) => !t || x.nick.toLowerCase().includes(t))
    .sort((a, b) => order(a.id) - order(b.id) || (seen?.has(b.id) || 0) - (seen?.has(a.id) || 0) || a.nick.localeCompare(b.nick, 'ru'));
  const flip = (id) => { const x = new Set(on); if (!x.delete(id)) x.add(id); setOn(x); };
  return html`<${Dialog} title="Кто был на сборе" onClose=${onClose}><p class="muted">${m.title}, ${fmtFull(m.starts_at)}</p>
    ${seen?.size > 0 && html`<p><button class="btn" onClick=${() => setOn(new Set([...on, ...seen]))}>Отметить всех, кто был в Rust: ${seen.size}</button></p>`}
    <${Search} value=${q} onInput=${setQ} label="Ник" />
    <ul class="came-list">${list.map((x) => html`<li key=${x.id}><label><input type="checkbox" class="tick" checked=${on.has(x.id)} onChange=${() => flip(x.id)} /><${Avatar} src=${x.avatar_url} name=${x.nick} key=${x.avatar_url} /><span>${x.nick}</span><small>${[said.has(x.id) && `Ответ: ${ANSWERS.find(([k]) => k === said.get(x.id))[1].toLowerCase()}`, seen?.has(x.id) && 'был в Rust'].filter(Boolean).join(', ')}</small></label></li>`)}</ul>
    <p class="muted">«Был в Rust» видно только у тех, кто привязал Steam на сайте и дал согласие.</p>
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-main" onClick=${async () => { if (await attempt(() => store.markMeet(m.id, [...on]), 'Явка сохранена')) onClose(); }}>Сохранить, пришли ${on.size}</${Busy}></div></${Dialog}>`;
}

export function attendance(list) {
  const held = list.filter((m) => !m.canceled_at && m.came?.length), by = new Map();
  const row = (id) => { if (!by.has(id)) by.set(id, { id, came: 0, broke: 0, silent: held.length }); return by.get(id); };
  for (const m of held) {
    const came = new Set(m.came);
    came.forEach((id) => { row(id).came += 1; });
    m.answers.forEach((a) => { const r = row(a.id); r.silent -= 1; if (a.answer === 'yes' && !came.has(a.id)) r.broke += 1; });
  }
  return { held: held.length, rows: [...by.values()].sort((a, b) => b.came - a.came || a.broke - b.broke) };
}
function CameTable({ st, list, openMember }) {
  const { held, rows } = attendance(list);
  if (!held) return html`<p class="muted">Здесь появится таблица, когда отметишь явку хотя бы на одном прошедшем сборе.</p>`;
  return html`<p class="muted">Сборов с отмеченной явкой: ${held}</p><div class="panel list-panel came-table"><table><thead><tr><th>Участник</th><th>Был</th><th>Явка</th><th>Обещал и не пришёл</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr key=${r.id}><td><${Face} st=${st} id=${r.id} openMember=${openMember} /></td><td>${r.came} из ${held}</td><td>${Math.round((r.came / held) * 100)}%</td><td class=${r.broke ? 'gone' : 'muted'}>${r.broke || '–'}</td></tr>`)}</tbody></table></div>`;
}
