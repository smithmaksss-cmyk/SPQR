import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Confirm, Avatar, Linkify } from './ui.js';
import { fmtDate, ago } from './logic.js';

export const KINDS = { bug: 'Баг на сайте', question: 'Вопрос', idea: 'Предложение', complaint: 'Жалоба', data: 'Мои данные', withdraw: 'Отозвать согласие', other: 'Другое' };
const HINT = {
  bug: 'Напиши, на какой странице это случилось, что ты нажал и что увидел.',
  data: 'Напиши, что нужно: узнать, что о тебе хранится, исправить ошибку или удалить данные.',
  withdraw: 'Запись истории игры остановится сразу. Когда админ выполнит просьбу, история удалится, а вход в закрытую часть сайта закроется до нового согласия.',
};
const STATUS = { new: 'Новый', work: 'В работе', closed: 'Закрыт' };
export const ticketNews = (st) => (st.tickets || []).filter((t) => t.unread).length;

function NewTicket({ kind: first, onClose }) {
  const [kind, setKind] = useState(KINDS[first] ? first : 'bug');
  const [subject, setSubject] = useState(first === 'withdraw' ? 'Отзываю согласие на обработку данных' : '');
  const [body, setBody] = useState('');
  const send = async (e) => {
    e.preventDefault();
    const id = await attempt(() => store.openTicket(kind, subject, body), 'Тикет отправлен');
    if (id) { onClose(); location.hash = `#/tickets/${id}`; }
  };
  return html`<${Dialog} title="Новый тикет" onClose=${onClose}><form onSubmit=${send}>
    <label class="field"><span>О чём</span><select value=${kind} onChange=${(e) => setKind(e.target.value)}>${Object.entries(KINDS).map(([k, t]) => html`<option key=${k} value=${k}>${t}</option>`)}</select>
      ${HINT[kind] && html`<small>${HINT[kind]}</small>`}</label>
    <label class="field"><span>Тема</span><input required maxlength="120" value=${subject} onInput=${(e) => setSubject(e.target.value)} /></label>
    <label class="field"><span>Сообщение</span><textarea required rows="6" maxlength="4000" value=${body} onInput=${(e) => setBody(e.target.value)}></textarea></label>
    <div class="actions"><button class="btn btn-main" disabled=${!subject.trim() || !body.trim()}>Отправить</button></div></form></${Dialog}>`;
}

function Ticket({ t, isAdmin }) {
  const [text, setText] = useState('');
  useEffect(() => { if (t.unread) store.seeTicket(t.id).catch(() => {}); }, [t.id, t.unread]);
  const staff = isAdmin && !t.mine, closed = t.status === 'closed';
  const send = async () => { if (await attempt(() => store.replyTicket(t.id, text))) setText(''); };
  const status = (s, done) => attempt(() => store.setTicket(t.id, s), done);
  return html`<section class="panel ticket">
    <header><div><h2>${t.subject}</h2><p class="muted">№ ${t.number}, ${KINDS[t.kind]}, ${fmtDate(t.created_at)}</p></div><span class=${`ticket-status is-${t.status}`}>${STATUS[t.status]}</span></header>
    ${t.kind === 'withdraw' && !closed && html`<div class="notice"><p>${staff ? 'Человек просит отозвать согласие. Запись его игры уже остановлена. Кнопка удалит историю серверов, закроет ему вход до нового согласия и закроет тикет.' : 'Запись твоей игры остановлена. Если передумал, закрой тикет, и она продолжится.'}</p>
      ${staff && html`<${Confirm} cls="btn-warn" ask="Отозвать согласие" sure="Удалить историю и отозвать" onYes=${() => attempt(() => store.withdrawTerms(t.id), 'Согласие отозвано, история удалена')} />`}</div>`}
    <ol class="ticket-talk">${t.messages.map((m) => html`<li key=${m.id} class=${m.staff ? 'by-staff' : ''}><${Avatar} src=${m.avatar} name=${m.name} key=${m.avatar} />
      <div><p class="ticket-who"><b>${m.name}</b>${m.staff && html`<span class="who-tag">Админ</span>`}<time class="muted">${fmtDate(m.at)}</time></p><p class="ticket-body"><${Linkify} text=${m.body} /></p></div></li>`)}</ol>
    <div class="ticket-reply"><textarea rows="3" maxlength="4000" aria-label="Ответ" placeholder=${closed && !staff ? 'Напиши, и тикет откроется снова' : 'Ответ'} value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
      <div class="actions"><div class="actions-left">
          ${staff && !closed && t.status !== 'work' && html`<${Busy} class="btn" onClick=${() => status('work', 'Взят в работу')}>Взять в работу</${Busy}>`}
          ${!closed && !(staff && t.kind === 'withdraw') && html`<${Busy} class="btn" onClick=${() => status('closed', 'Тикет закрыт')}>Закрыть тикет</${Busy}>`}
          ${staff && closed && t.kind !== 'withdraw' && html`<${Busy} class="btn" onClick=${() => status('work', 'Тикет открыт снова')}>Открыть снова</${Busy}>`}</div>
        <${Busy} class="btn btn-main" disabled=${!text.trim()} onClick=${send}>Отправить</${Busy}></div></div>
  </section>`;
}

export function TicketsPage({ st, isAdmin, sub, third }) {
  const [done, setDone] = useState(false);
  const [kind, setKind] = useState('');
  useEffect(() => { store.loadTickets().catch(fail); }, []);
  const creating = sub === 'new', all = st.tickets;
  const list = (all || []).filter((t) => (t.status === 'closed') === done && (!kind || t.kind === kind));
  const current = (all || []).find((t) => t.id === sub) || (!sub && list[0]);
  const shut = (all || []).filter((t) => t.status === 'closed').length;
  return html`<section>
    <${PageHead} title="Тикеты" lead=${isAdmin ? 'Обращения игроков к администрации: баги, вопросы, жалобы и просьбы.' : 'Нашёл баг, есть вопрос, жалоба или идея? Напиши администрации. Твои тикеты видишь ты и админы.'}>
      <a class="btn btn-main" href="#/tickets/new">Создать тикет</a></${PageHead}>
    ${!all ? html`<p class="muted">Загрузка…</p>` : !all.length ? html`<div class="empty"><p>${isAdmin ? 'Обращений пока нет.' : 'Ты ещё не писал администрации.'}</p></div>`
      : html`<div class="filters"><div class="segments" role="group" aria-label="Какие тикеты">${[[false, `Открытые ${all.length - shut}`], [true, `Закрытые ${shut}`]].map(([v, l]) => html`<button type="button" key=${l} aria-pressed=${done === v} onClick=${() => { setDone(v); location.hash = '#/tickets'; }}>${l}</button>`)}</div>
          ${isAdmin && html`<select aria-label="Вид тикета" value=${kind} onChange=${(e) => setKind(e.target.value)}><option value="">Все виды</option>${Object.entries(KINDS).map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select>`}</div>
        <div class="tickets"><nav class="ticket-list" aria-label="Список тикетов">${list.map((t) => html`<a key=${t.id} href=${`#/tickets/${t.id}`} aria-current=${t.id === current?.id ? 'page' : null}>
            <span class="ticket-name">${t.subject}${t.unread && html`<i class="badge" title="Новое сообщение"></i>`}</span>
            <span class="muted">${KINDS[t.kind]}${isAdmin ? `, ${t.messages[0].name}` : ''}</span><span class="muted">${STATUS[t.status]}, ${ago(t.updated_at)}</span></a>`)}
            ${!list.length && html`<p class="muted">Здесь пусто.</p>`}</nav>
          ${current ? html`<${Ticket} key=${current.id} t=${current} isAdmin=${isAdmin} />` : html`<p class="muted">${sub && !creating ? 'Этого тикета нет или он не твой.' : 'Выбери тикет слева.'}</p>`}</div>`}
    ${creating && html`<${NewTicket} kind=${third} onClose=${() => { location.hash = '#/tickets'; }} />`}
  </section>`;
}
