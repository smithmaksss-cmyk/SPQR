import { html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, Confirm, Avatar, Search, copy, ic } from './ui.js';
import { plural, people, fmtFull, ago } from './logic.js';
import { clanStatus } from './status.js';
import { openBot, BotHelp } from './links.js';
import { usePictures, PickButton, Picked, Pictures } from './pictures.js';

const TIERS = [['Гражданин', 'Граждане'], ['Резерв', 'Резерв'], ['Рекрут', 'Рекруты']];
const VIA = { discord: 'Discord', telegram: 'Telegram' };
// В истории есть и письма в чаты: о сборах и итогах вайпа
const WHERE = { ...VIA, chat_dc: 'чат Discord', chat_tg: 'чат Telegram' };
const MAX = 1800;
const msgs = (n) => `${n} ${plural(n, 'сообщение', 'сообщения', 'сообщений')}`;
const at = (u) => (u ? `@${u}` : '');

export function useBoard(st) {
  useEffect(() => { store.loadBoard().catch(fail); }, []);
  return st.tg;
}

/* ---------- Кому отправить ---------- */
function Tick({ on, some, disabled, onChange, label }) {
  const ref = useRef();
  useEffect(() => { ref.current.indeterminate = !on && !!some; }, [on, some]);
  return html`<input type="checkbox" class="tick" ref=${ref} checked=${on} disabled=${disabled} aria-label=${label} onChange=${(e) => onChange(e.target.checked)} />`;
}
const keyOf = (t) => `${t.via}:${t.id}`;
const LAST = 'spqr-to';
const lastPick = () => { try { const x = JSON.parse(localStorage.getItem(LAST)); return Array.isArray(x) ? x.filter((k) => typeof k === 'string') : []; } catch { return []; } };

/* Выбор получателей: люди по отдельности в Discord и Telegram, чаты по отдельности. Общий для сборов и сообщений */
export function usePick(st, start = []) {
  const [picked, setPicked] = useState(() => new Set(start.map(keyOf)));
  const reach = useMemo(() => new Set(st.meets?.reach || []), [st.meets]);
  const clan = useMemo(() => st.discord_members.map((m) => ({ m, tier: clanStatus(st, m) })).filter((x) => x.tier !== 'Не в клане')
    .sort((x, y) => x.m.nick.localeCompare(y.m.nick, 'ru')), [st.discord_members, st.ranks, st.settings]);
  const rooms = st.meets?.rooms || [];
  // Человек мог выйти из клана или отвязать Telegram, пока страница открыта
  const all = [...rooms, ...clan.flatMap(({ m }) => [{ via: 'discord', id: m.id }, ...(reach.has(m.id) ? [{ via: 'telegram', id: m.id }] : [])])];
  const targets = all.filter((t) => picked.has(keyOf(t))).map(({ via, id }) => ({ via, id }));
  const by = (via) => targets.filter((t) => t.via.startsWith(via));
  return {
    reach, clan, rooms, targets, total: targets.length, by, valid: new Set(all.map(keyOf)),
    has: (via, id) => picked.has(`${via}:${id}`),
    dm: new Set(targets.filter((t) => !t.via.startsWith('chat')).map((t) => t.id)).size,
    // Одному человеку одно письмо: отметил Telegram, галочка Discord снимается, и наоборот
    set: (keys, on) => setPicked((p) => { const next = new Set(p); keys.forEach((k) => { if (!on) return next.delete(k); const [via, id] = k.split(':'); if (via === 'discord') next.delete(`telegram:${id}`); if (via === 'telegram') next.delete(`discord:${id}`); return next.add(k); }); return next; }),
    noDm: () => setPicked((p) => new Set([...p].filter((k) => k.startsWith('chat')))),
    only: (keys) => setPicked(new Set(keys)),
    remember: () => { try { if (targets.length) localStorage.setItem(LAST, JSON.stringify(targets.map(keyOf))); } catch { /* без сохранения */ } },
  };
}
// Кому писать о сборе в личку: в Telegram, если он привязан, иначе в Discord
export const bestVia = (st, ids) => ids.map((id) => ({ id, via: st.meets?.reach?.includes(id) ? 'telegram' : 'discord' }));
export const going = (m) => m.answers.filter((a) => a.answer !== 'no').map((a) => a.id);
const SAID = { yes: 'Будет', maybe: 'Может быть', no: 'Не будет' };

export function Recipients({ st, p, openMember, meet, start = 'Гражданин' }) {
  const [q, setQ] = useState('');
  const [tier, setTier] = useState(start);
  const said = new Map((meet?.answers || []).map((a) => [a.id, a.answer])), told = new Set((meet?.told || []).map((t) => t.id));
  const fits = (x, k) => (k === 'silent' ? !said.has(x.m.id) : k === 'going' ? ['yes', 'maybe'].includes(said.get(x.m.id)) : !k || x.tier === k);
  const t = q.trim().toLowerCase();
  const shown = p.clan.filter((x) => fits(x, tier) && (!t || x.m.nick.toLowerCase().includes(t) || x.m.username.toLowerCase().includes(t)));
  const keys = (via) => shown.map((x) => `${via}:${x.m.id}`).filter((k) => p.valid.has(k));
  const head = (via) => { const l = keys(via), n = l.filter((k) => p.has(via, k.slice(via.length + 1))).length; return html`<th><label>${VIA[via]}<${Tick} on=${l.length > 0 && n === l.length} some=${n > 0} disabled=${!l.length} label=${`${VIA[via]}: отметить всех в списке`} onChange=${(on) => p.set(l, on)} /></label></th>`; };
  const last = lastPick().filter((k) => p.valid.has(k));
  const segs = [...(meet ? [['going', 'Собирались'], ['silent', 'Не ответили']] : []), ...TIERS, ['', 'Все']];
  return html`<div class="to">
    ${p.rooms.length > 0 && html`<div class="to-rooms"><h3>В чаты</h3><div>${p.rooms.map((r) => html`<label class="to-room" key=${keyOf(r)}><${Tick} on=${p.has(r.via, r.id)} label=${`Чат ${r.title}`} onChange=${(on) => p.set([keyOf(r)], on)} /><span>${r.title}<small>${r.via === 'chat_tg' ? 'Telegram' : 'Discord'}${told.has(r.id) ? ', уже звали' : ''}</small></span></label>`)}</div></div>`}
    <div class="to-people"><h3>Лично</h3><span class="to-quick">${last.length > 0 && html`<button type="button" class="act" onClick=${() => p.only(last)}>${ic('redo')}Как в прошлый раз (${last.length})</button>`}
      ${p.total > 0 && html`<button type="button" class="act" onClick=${() => p.only([])}>${ic('x')}Снять всё</button>`}</span></div>
    <div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник" />
      <div class="segments" role="group" aria-label="Кого показать">${segs.map(([k, label]) => html`<button type="button" key=${k} aria-pressed=${tier === k} onClick=${() => setTier(k)}>${label} ${p.clan.filter((x) => fits(x, k)).length}</button>`)}</div></div>
    <div class="panel list-panel to-list"><table><thead><tr><th>Кому</th>${head('discord')}${head('telegram')}</tr></thead>
      <tbody>${shown.map(({ m, tier: k }) => html`<tr key=${m.id}><td><span class="to-who"><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} /><span>${m.nick}</span><small>${[!TIERS.some(([x]) => x === tier) && k, meet && (SAID[said.get(m.id)] || (told.has(m.id) && 'Звали, молчит'))].filter(Boolean).join(', ')}</small></span></td>
        <td><label><${Tick} on=${p.has('discord', m.id)} label=${`${m.nick}, Discord`} onChange=${(on) => p.set([`discord:${m.id}`], on)} /></label></td>
        <td>${p.reach.has(m.id) ? html`<label><${Tick} on=${p.has('telegram', m.id)} label=${`${m.nick}, Telegram`} onChange=${(on) => p.set([`telegram:${m.id}`], on)} /></label>` : openMember ? html`<button type="button" class="link" title="Привязать Telegram" onClick=${() => openMember(m.id)}>Привязать</button>` : html`<span class="muted">Не привязан</span>`}</td></tr>`)}</tbody></table>
      ${!shown.length && html`<p class="muted to-none">Никого не нашлось.</p>`}</div></div>`;
}
export const pickLine = (p) => [['chat', 'Чаты'], ['discord', 'Discord'], ['telegram', 'Telegram']].map(([k, t]) => [t, p.by(k).length]).filter(([, n]) => n).map(([t, n]) => `${t}: ${n}`).join(', ');
// Последняя проверка перед отправкой: все имена
export function PickNames({ st, p }) {
  const nick = (id) => st.discord_members.find((m) => m.id === id)?.nick;
  const rows = [['В чаты', p.by('chat').map((t) => p.rooms.find((r) => keyOf(r) === keyOf(t)).title)], ['Лично в Discord', p.by('discord').map((t) => nick(t.id))], ['Лично в Telegram', p.by('telegram').map((t) => nick(t.id))]];
  const slow = p.by('discord').length;
  return html`<div class="to-names">${rows.map(([t, l]) => l.length > 0 && html`<p key=${t}><strong>${t}, ${l.length}:</strong> ${l.join(', ')}</p>`)}
    ${slow > 40 && html`<p class="muted">Discord не любит, когда бот быстро пишет многим, поэтому пауза между письмами чуть больше секунды. Это займёт около ${Math.ceil(slow / 35)} мин.</p>`}</div>`;
}
export const toPeople = (n) => `${n} ${plural(n, 'человеку', 'людям', 'людям')}`;
const night = (soon) => { const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', hour12: false })) % 24; return h < 9 && !(soon && soon - Date.now() < (10 - h) * 36e5); };
/* Последний шаг перед отправкой: сколько людей потревожим и когда уйдёт */
export function Care({ p, urgent, setUrgent, soon }) {
  const rooms = p.by('chat').length;
  return html`<div class="care">${p.dm > 0 && html`<p class="notice"><b>В личку: ${people(p.dm)}.</b> Каждый получит уведомление на телефон.${rooms > 0 ? html` <button type="button" class="act" onClick=${p.noDm}>${ic('discord')}Отправить только в чаты</button>` : ''}</p>`}
    <p class="muted">Уйдёт через ${urgent ? '15 секунд' : 'минуту'}, до этого отправку можно отменить.${p.dm > 0 && !urgent ? `${night(soon) ? ' Сейчас ночь, личные письма подождут до 9:00 МСК.' : ''} Больше трёх писем в сутки одному человеку бот не отправит.` : ''}</p>
    ${p.dm > 0 && html`<label class="check"><input type="checkbox" checked=${urgent} onChange=${(e) => setUrgent(e.target.checked)} /><span>Срочно: отправить сразу, даже ночью и сверх трёх писем</span></label>`}</div>`;
}

/* ---------- Обычное сообщение ---------- */
export function MessageForm({ st, b, isOwner, openMember }) {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const [keep, setKeep] = useState('24');
  const draft = useRef(crypto.randomUUID());
  const pics = usePictures(4, true);
  const p = usePick(st);
  const ready = (text.trim() || pics.list.length) && text.length <= MAX && p.total > 0;
  const lost = b.bot && !text && st.settings.site_links ? p.clan.filter((x) => x.tier === 'Гражданин' && !p.reach.has(x.m.id)).map((x) => x.m.id) : [];
  const call = () => {
    setText(`Привяжи Telegram, чтобы сборы и новости клана приходили туда.\n1. Открой свой профиль на сайте: ${location.origin}${location.pathname}#/me\n2. Нажми «Привязать Telegram», а в боте «Старт».`);
    p.only(lost.map((id) => `discord:${id}`));
  };
  const send = async () => {
    if (!await attempt(() => store.sendNotice(draft.current, text.trim(), pics.list, p.targets, { urgent, keep: keep ? Number(keep) : null }))) return;
    p.remember();
    draft.current = crypto.randomUUID();
    setAsking(false); setUrgent(false); setText(''); pics.clear(); p.only([]);
  };
  return html`<div class="compose">
    <div class="panel compose-text" onDrop=${pics.onDrop} onDragOver=${pics.onDragOver}>
      <textarea rows="9" value=${text} aria-label="Текст уведомления" placeholder="Например: сервер переехал, новый адрес в закрепе." onInput=${(e) => setText(e.target.value)} onPaste=${pics.onPaste}></textarea>
      <${Picked} pics=${pics} />
      <div class="compose-foot"><${PickButton} pics=${pics} cls="btn" text="Картинка" /><span class=${text.length > MAX ? 'gone' : 'muted'}>${text.length} из ${MAX}</span></div>
      ${!b.bot && html`<p class="notice">Бот Telegram ещё не подключён, пока можно отправлять только в Discord.${isOwner ? html` <a href="#/telegram/bot">Подключить</a>` : ''}</p>`}
      <label class="field"><span>Убрать из лички</span><select value=${keep} onChange=${(e) => setKeep(e.target.value)}><option value="12">Через 12 часов</option><option value="24">Через сутки</option><option value="47">Через двое суток</option><option value="">Не убирать</option></select><small>В чатах сообщение останется.</small></label>
      <button class="btn btn-main btn-big" disabled=${!ready} onClick=${() => setAsking(true)}>Отправить сообщение</button>
      <p class="muted">${p.total ? pickLine(p) : 'Отметь, кому и куда отправить.'}</p></div>
    <div>${lost.length > 0 && html`<p class="to-call"><span class="muted">Граждан без Telegram: ${lost.length}</span><button type="button" class="btn" onClick=${call}>Позвать их привязать Telegram</button></p>`}
      <${Recipients} st=${st} p=${p} openMember=${openMember} /></div>
    ${asking && html`<${Dialog} title="Отправить сообщение?" onClose=${() => setAsking(false)}>
      <blockquote class="letter">${text.trim() || 'Без текста'}${pics.list.length > 0 && html`<small>Картинок: ${pics.list.length}</small>`}</blockquote>
      <${PickNames} st=${st} p=${p} /><${Care} p=${p} urgent=${urgent} setUrgent=${setUrgent} />
      <div class="actions"><button class="btn" onClick=${() => setAsking(false)}>Назад</button><${Busy} class="btn btn-main" disabled=${!p.total} onClick=${send}>${p.dm ? `Да, написать ${toPeople(p.dm)} лично` : 'Да, отправить в чат'}</${Busy}></div></${Dialog}>`}
  </div>`;
}

/* ---------- Отправленные ---------- */
const STATE = { sent: 'Дошло', wait: 'В очереди', busy: 'Отправляю', closed: 'Личка закрыта', error: 'Не отправилось', stop: 'Остановлено', limit: 'Уже три письма за сутки', dup: 'Такое уже получали' };
const KIND = { post: 'Сообщение', invite: 'Приглашение на сбор', moved: 'Сбор изменился', remind: 'Напоминание', cancel: 'Отмена сбора' };
const MISSED = ['closed', 'error', 'stop', 'limit', 'dup'];
export function Log() {
  const [list, setList] = useState(null);
  const load = () => store.notices().then(setList, fail);
  const going = !!list?.some((n) => n.targets.some((t) => t.state === 'busy' || t.erase === 'busy' || (t.can && t.off && new Date(t.off) <= new Date()) || (t.state === 'wait' && new Date(n.go_at) - Date.now() < 120_000)));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!going) return undefined; const t = setInterval(() => { if (!document.hidden) load(); }, 3000); return () => clearInterval(t); }, [going]);
  if (!list) return html`<p class="muted">Загрузка…</p>`;
  if (!list.length) return html`<p class="muted">Бот ещё никому не писал.</p>`;
  return html`<ul class="cards">${list.map((n) => {
    const count = (s) => n.targets.filter((t) => t.state === s).length, left = count('wait') + count('busy'), bad = n.targets.filter((t) => MISSED.includes(t.state)), real = n.targets.length - count('limit') - count('dup') - count('stop');
    const can = n.targets.filter((t) => t.can).length, gone = n.targets.filter((t) => t.erase === 'done').length, line = n.targets.filter((t) => t.erase === 'edit').length, later = n.go_at && new Date(n.go_at) > new Date();
    const off = n.targets.filter((t) => t.can && t.off && new Date(t.off) > new Date()).map((t) => t.off).sort()[0];
    return html`<li class="panel note" key=${n.id}><header><strong>${KIND[n.kind] || KIND.post}</strong><span class="muted">${fmtFull(n.at)}, ${n.by_name}</span></header>
      ${n.body && html`<p class="note-body">${n.body}</p>`}<${Pictures} paths=${n.pictures} />
      <p class="note-sum"><b>${left ? (later ? `Ждёт отправки: ${left}, уйдёт ${fmtFull(n.go_at)}` : `Отправлено ${real - left} из ${real}`) : `Дошло ${count('sent')} из ${real}`}</b>
        ${left > 0 && html`<${Confirm} ask="Остановить" sure="Точно остановить" onYes=${() => attempt(async () => { await store.stopNotice(n.id); await load(); }, 'Остальным не уйдёт')} />`}
        ${!left && can > 0 && html`<${Confirm} ask="Убрать у всех" sure=${`Точно убрать: ${msgs(can)}`} cls="btn-warn" onYes=${() => attempt(async () => { await store.recallNotice(n.id); await load(); }, 'Убираю, это займёт до минуты')} />`}</p>
      ${left > 0 && !later && html`<progress value=${real - left} max=${real}></progress>`}
      ${(gone > 0 || line > 0 || off) && html`<p class="muted">${[gone > 0 && `Убрано: ${gone}`, line > 0 && `Заменено короткой строкой: ${line}, Telegram не даёт удалять старше двух суток`, off && `Само исчезнет из лички ${fmtFull(off)}`].filter(Boolean).join('. ')}.</p>`}
      ${bad.length > 0 && html`<p class="muted">${MISSED.map((s) => { const x = bad.filter((t) => t.state === s); return x.length > 0 && html`<span key=${s}>${STATE[s]}: ${x.map((t) => `${t.name} (${WHERE[t.via]})`).join(', ')}. </span>`; })}</p>`}</li>`;
  })}</ul>`;
}

/* ---------- Основной чат ---------- */
const WHY = (r) => (!r.on_server ? 'Нет на сервере Discord' : { reserve: 'Сейчас в резерве', recruit: 'Сейчас рекрут' }[r.tier] || 'Без гражданства');
export function Chat({ st, b, isOwner, openMember }) {
  const [all, setAll] = useState(false);
  const [match, setMatch] = useState(null);
  const [byHand, setByHand] = useState(null);
  const [total, setTotal] = useState(null);
  const nick = (id) => st.discord_members.find((m) => m.id === id);
  const chat = b.chats.find((c) => c.id === b.main);
  if (!b.bot || !b.main) return html`<p class="notice">${!b.bot ? 'Бот Telegram ещё не подключён.' : 'Основной чат ещё не выбран.'} ${isOwner ? html`<a href="#/telegram/bot">Настроить</a>` : 'Это делает владелец сайта.'}</p>`;
  const leave = b.room.filter((r) => r.leave), stranger = b.room.filter((r) => !r.discord_id), known = b.room.filter((r) => r.discord_id && !r.leave);
  const kick = (r) => store.tgDo({ action: 'kick', tg_id: r.tg_id });
  const kickAll = async () => {
    let n = 0;
    try { for (const r of leave) { await kick(r); n += 1; } } catch (e) { fail(e); }
    await store.loadBoard().catch(() => {});
    if (n) toast(`Убрано из чата: ${people(n)}`);
    setAll(false);
  };
  const invite = (i) => attempt(async () => {
    const r = await store.tgDo({ action: 'invite', id: i.id });
    await store.loadBoard();
    if (r.link) setByHand({ link: r.link, name: nick(i.discord_id)?.nick }); else toast(`Приглашение ушло в ${VIA[r.via]}`);
  });
  const check = () => attempt(async () => { const r = await store.tgDo({ action: 'check' }); setTotal(r.total); await store.loadBoard(); }, 'Чат сверен');
  const face = (r) => { const m = nick(r.discord_id); return html`<span class="to-who"><${Avatar} src=${m?.avatar_url} name=${m?.nick || r.name} key=${m?.avatar_url} /><span class="who-text"><span class="who-name">${m ? html`<button class="name" onClick=${() => openMember(m.id)}>${m.nick}</button>` : r.name}</span><span class="who-sub">${[m && r.name, at(r.username)].filter(Boolean).join(', ')}</span></span></span>`; };
  return html`<div class="tg-chat">
    <div class="wipe-line"><div><h2>${chat?.title || 'Основной чат'}</h2><p class="muted">Бот знает в чате ${people(b.room.length)}${total ? ` из ${total}, считая ботов` : ''}. Остальных узнает, когда они напишут в чат или привяжут Telegram.</p></div><${Busy} class="btn" onClick=${check}>Сверить сейчас</${Busy}></div>
    ${chat && !(chat.can_ban && chat.can_invite) && html`<p class="notice">Боту не хватает прав. Сделай его админом чата и включи «Блокировка участников» и «Пригласительные ссылки», потом нажми «Сверить сейчас».</p>`}
    <section class="panel"><header class="tg-head"><h2>Убрать из чата ${leave.length > 0 && html`<span class="head-count">${leave.length}</span>`}</h2>${leave.length > 1 && html`<button class="btn btn-warn" onClick=${() => setAll(true)}>Убрать всех</button>`}</header>
      ${leave.length ? html`<ul class="rows">${leave.map((r) => html`<li class="tg-row" key=${r.tg_id}>${face(r)}<span class="muted">${WHY(r)}</span><${Confirm} ask="Убрать из чата" sure="Точно убрать" cls="btn-warn" onYes=${() => attempt(async () => { await kick(r); await store.loadBoard(); }, 'Убран из чата')} /></li>`)}</ul>`
        : html`<p class="muted">Все, кого бот узнал, сейчас граждане.</p>`}
      <p class="muted">Убранный не сможет вернуться по общей ссылке. Когда ему снова дадут гражданство, приглашение откроет вход.</p></section>
    <section class="panel"><h2>Пригласить в чат ${b.invites.length > 0 && html`<span class="head-count">${b.invites.length}</span>`}</h2>
      ${b.invites.length ? html`<ul class="rows">${b.invites.map((i) => { const m = nick(i.discord_id); return html`<li class="tg-row" key=${i.id}><span class="to-who"><${Avatar} src=${m?.avatar_url} name=${m?.nick || '?'} key=${m?.avatar_url} /><span class="who-text"><span class="who-name">${m?.nick || 'Участник'}</span><span class="who-sub">${i.was_reserve ? 'Из резерва в граждане' : 'Новый гражданин'}, ${ago(i.at)}</span></span></span>
          <span class="muted">${i.told ? 'Общая ссылка уже ушла в письме о гражданстве' : b.reach.includes(i.discord_id) ? 'Напишет в Telegram' : 'Напишет в Discord'}</span>
          <span class="tg-buttons"><${Busy} class="btn btn-main" onClick=${() => invite(i)}>Отправить приглашение</${Busy}><${Busy} class="btn btn-quiet" onClick=${() => attempt(async () => { await store.tgSkip(i.id); await store.loadBoard(); })}>Не нужно</${Busy}></span></li>`; })}</ul>`
        : html`<p class="muted">Никто не ждёт. Человек появится здесь, когда в Discord ему дадут гражданство.</p>`}
      ${b.waiting.length > 0 && html`<p class="muted">Ссылка отправлена, ещё не зашли: ${b.waiting.map((w) => nick(w.discord_id)?.nick || 'участник').join(', ')}.</p>`}</section>
    ${stranger.length > 0 && html`<section class="panel"><h2>Кого бот не узнал <span class="head-count">${stranger.length}</span></h2>
      <p class="muted">Они сидят в чате, но Telegram к профилю не привязали. Укажи, кто это, и бот будет следить за гражданством.</p>
      <ul class="rows">${stranger.map((r) => html`<li class="tg-row" key=${r.tg_id}>${face(r)}<span></span><button class="btn" onClick=${() => setMatch(r)}>Указать, кто это</button></li>`)}</ul></section>`}
    ${known.length > 0 && html`<details class="panel"><summary>Граждане в чате, ${known.length}</summary><ul class="rows">${known.map((r) => html`<li class="tg-row" key=${r.tg_id}>${face(r)}<span class="muted">${r.boss ? 'Админ чата' : { self: 'Привязал сам', invite: 'Зашёл по личной ссылке', admin: 'Указал админ' }[r.how]}</span><${Confirm} ask="Это не он" sure="Точно отвязать" onYes=${() => attempt(async () => { await store.tgMatch(r.tg_id, null); await store.loadBoard(); }, 'Связь убрана')} /></li>`)}</ul></details>`}
    ${all && html`<${Dialog} title=${`Убрать из чата: ${people(leave.length)}?`} onClose=${() => setAll(false)}><p>${leave.map((r) => nick(r.discord_id)?.nick || r.name).join(', ')}</p><p class="muted">Они сразу потеряют доступ к чату.</p>
      <div class="actions"><button class="btn" onClick=${() => setAll(false)}>Отмена</button><${Busy} class="btn btn-danger" onClick=${kickAll}>Да, убрать</${Busy}></div></${Dialog}>`}
    ${match && html`<${Match} st=${st} b=${b} r=${match} onClose=${() => setMatch(null)} />`}
    ${byHand && html`<${Dialog} title="Личка закрыта" onClose=${() => setByHand(null)}><p>Бот не смог написать${byHand.name ? ` игроку ${byHand.name}` : ''}. Отправь ему эту ссылку сам. Она сработает один раз и действует 7 дней.</p>
      <p><input readonly value=${byHand.link} aria-label="Ссылка" onFocus=${(e) => e.target.select()} /></p></${Dialog}>`}
  </div>`;
}

function Match({ st, b, r, onClose }) {
  const [q, setQ] = useState('');
  const taken = new Set(b.room.map((x) => x.discord_id).filter(Boolean)), t = q.trim().toLowerCase(), like = (r.username || r.name).toLowerCase();
  const list = st.discord_members.filter((m) => !taken.has(m.id) && (!t || m.nick.toLowerCase().includes(t) || m.username.toLowerCase().includes(t)))
    .sort((a, c) => (c.username.toLowerCase() === like) - (a.username.toLowerCase() === like) || (clanStatus(st, a) === 'Не в клане') - (clanStatus(st, c) === 'Не в клане') || a.nick.localeCompare(c.nick, 'ru'));
  return html`<${Dialog} title=${`Кто это: ${r.name}`} onClose=${onClose}>${r.username && html`<p class="muted">${at(r.username)}</p>`}
    <${Search} value=${q} onInput=${setQ} label="Ник в Discord" />
    <ul class="picker-rows">${list.slice(0, 30).map((m) => html`<li key=${m.id}><${Busy} class="pick" onClick=${async () => { if (await attempt(async () => { await store.tgLink(r.tg_id, m.id); await store.loadBoard(); }, 'Запомнил')) onClose(); }}><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} /><span class="who-text"><span class="who-name">${m.nick}</span><span class="who-sub">${clanStatus(st, m)}</span></span><span class="pick-action">Это он</span></${Busy}></li>`)}</ul></${Dialog}>`;
}

/* ---------- Подключение ---------- */
const FATHER = 'https://t.me/BotFather', SECRETS = 'https://supabase.com/dashboard/project/caevkajdjnblyrrhlvgp/functions/secrets';
export function Bot({ b, st }) {
  const site = st.settings.site_links === true;
  const out = (href, t) => html`<a href=${href} target="_blank" rel="noopener noreferrer">${t}</a>`;
  const connect = () => attempt(async () => { await store.tgDo({ action: 'setup' }); await store.loadBoard(); }, 'Бот подключён');
  const choose = (id) => attempt(async () => { await store.tgMain(id); await store.tgDo({ action: 'check' }).catch(fail); await store.loadBoard(); }, 'Основной чат выбран');
  const main = b.chats.find((c) => c.id === b.main), right = main?.can_ban && main?.can_invite;
  return html`<ol class="bot-steps">
    <li class=${`panel ${b.bot ? 'ok' : ''}`}><h2>1. Создай бота и подключи его</h2>${b.bot ? html`<p>Подключён ${out(`https://t.me/${b.bot}`, `@${b.bot}`)}</p><${Busy} class="btn" onClick=${connect}>Подключить заново</${Busy}>`
      : html`<p>Открой ${out(FATHER, '@BotFather')}, отправь команду /newbot, придумай имя и адрес. Он пришлёт ключ бота.</p>
        <p>Ключ не пиши в чат и не показывай никому. Вставь его в ${out(SECRETS, 'секреты Supabase')}: имя TELEGRAM_BOT_TOKEN, значение ключ. Сохрани и вернись сюда.</p><${Busy} class="btn btn-main" onClick=${connect}>Подключить бота</${Busy}>`}</li>
    <li class=${`panel ${right ? 'ok' : ''}`}><h2>2. Добавь бота в чат и сделай админом</h2><p>В основном чате открой участников, добавь ${b.bot ? `@${b.bot}` : 'бота'} и назначь админом. Нужны два права: «Блокировка участников» и «Пригласительные ссылки».</p>
      ${b.main && !right && html`<p class="notice">Прав пока не хватает: ${[!main?.can_ban && 'блокировка участников', !main?.can_invite && 'пригласительные ссылки'].filter(Boolean).join(', ')}.</p>`}</li>
    <li class=${`panel ${b.main ? 'ok' : ''}`}><h2>3. Выбери основной чат</h2>${b.chats.length ? html`<ul class="rows">${b.chats.map((c) => html`<li class="tg-row" key=${c.id}><strong>${c.title}</strong><span></span>${c.id === b.main ? html`<span class="muted">Основной</span>` : html`<${Confirm} ask="Сделать основным" sure="Да, этот чат" onYes=${() => choose(c.id)} />`}</li>`)}</ul>` : html`<p class="muted">Чат появится здесь, когда добавишь бота.</p>`}
      <button class="btn btn-quiet" onClick=${() => store.loadBoard().catch(fail)}>Обновить список</button></li>
    <li class="panel"><h2>Ссылки на сайт</h2><p>${site ? 'Боты дают людям ссылки на сайт: в ответах в Telegram и в письмах в Discord о приёме и гражданстве.' : 'Выключены. Ни Telegram, ни письма в Discord ссылок на сайт не содержат. Включи, когда будешь готов пускать людей.'}</p>
      <${Confirm} ask=${site ? 'Выключить ссылки' : 'Включить ссылки'} sure=${site ? 'Точно выключить' : 'Точно включить'} cls="" onYes=${() => attempt(() => store.setSiteLinks(!site), site ? 'Ссылки на сайт выключены' : 'Ссылки на сайт включены')} /></li></ol>`;
}

/* ---------- Карточка участника: Telegram, который привязывает админ ---------- */
export function MemberTelegram({ st, member: m }) {
  const [t, setT] = useState(null);
  const [q, setQ] = useState('');
  const load = async () => setT(await store.tgPerson(m.id));
  useEffect(() => { load().catch(fail); }, []);
  // Открыта страница рассылки: список получателей под карточкой тоже обновляем
  const again = async () => { await load(); await store.loadMeets(); if (st.tg) await store.loadBoard(); };
  if (!t) return null;
  const who = q.trim(), good = /^(\d{3,16}|@?[A-Za-z]\w{3,31})$/.test(who);
  const link = () => attempt(async () => {
    const r = await store.tgLink(who, m.id);
    setQ('');
    await again();
    toast(r.started ? 'Telegram привязан, бот написал человеку' : 'Telegram привязан. Осталось, чтобы человек нажал «Старт»');
  });
  const pass = () => attempt(async () => { await copy(`https://t.me/${t.bot}?start=${await store.tgPass(m.id)}`, 'Личная ссылка скопирована'); });
  const inClan = clanStatus(st, m) !== 'Не в клане';
  return html`<section class="link-steam"><h3>Telegram</h3>
    ${!t.bot ? html`<p class="muted">Бот Telegram ещё не подключён.</p>` : t.tg_id ? html`
      <dl class="facts"><div><dt>Аккаунт</dt><dd>${[t.name, at(t.username)].filter(Boolean).join(', ') || 'Имя появится после «Старт»'}</dd></div><div><dt>User ID</dt><dd>${t.tg_id}</dd></div>
        <div><dt>Уведомления</dt><dd>${t.started ? 'Приходят' : t.quiet ? 'Человек их отключил' : 'Ждём, когда нажмёт «Старт»'}</dd></div></dl>
      ${!t.started && html`<p class="muted">${t.quiet ? 'Включить их снова может только он сам: открыть бота и нажать «Старт».' : `Бот не может написать первым. Попроси человека открыть @${t.bot} и нажать «Старт».`}</p>`}
      <div class="actions">${!t.started && html`<button class="btn" onClick=${() => copy(`https://t.me/${t.bot}?start`, 'Ссылка на бота скопирована')}>Скопировать ссылку на бота</button>`}
        <${Confirm} ask="Отвязать Telegram" sure="Точно отвязать" onYes=${() => attempt(async () => { await store.tgMatch(t.tg_id, null); await again(); }, 'Telegram отвязан')} /></div>`
    : html`${inClan && html`<div class="tg-way"><p>Проще всего отправить человеку личную ссылку. Он откроет её, нажмёт «Старт», и Telegram привяжется сам. Ссылка сработает один раз и действует 7 дней.</p>
        <${Busy} class="btn btn-main" onClick=${pass}>Скопировать личную ссылку</${Busy}></div>`}
      <form class="tg-way" onSubmit=${(e) => { e.preventDefault(); if (good) link(); }}><label class="field"><span>Или привяжи сам по user ID</span>
        <input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Например, 123456789" autocomplete="off" />
        <small>Свой ID человек узнает у бота @${t.bot} командой /id. Подойдёт и @ник, если бот уже видел этого человека.</small></label>
        <${Busy} class="btn" disabled=${!good} onClick=${link}>Привязать по ID</${Busy}></form>`}
  </section>`;
}

/* ---------- Профиль: привязать свой Telegram ---------- */
export function MyTelegram() {
  const [me, setMe] = useState(null), [help, setHelp] = useState(null);
  const load = () => store.tgMe().then(setMe, () => setMe((x) => x || { error: true }));
  // Человек возвращается из Telegram на вкладку: сразу показываем результат
  useEffect(() => { load(); addEventListener('focus', load); return () => removeEventListener('focus', load); }, []);
  if (!me) return html`<p class="muted">Загрузка…</p>`;
  if (me.error) return html`<p class="muted">Не удалось узнать, привязан ли Telegram.</p><button class="btn" onClick=${load}>Проверить ещё раз</button>`;
  if (!me.bot) return html`<p class="muted">Привязать Telegram можно будет, когда владелец сайта подключит бота.</p>`;
  const link = () => attempt(async () => setHelp(await openBot()));
  const who = [me.name, at(me.username)].filter(Boolean).join(', ');
  return html`<div class="my-tg">${me.linked ? html`<dl class="facts">${who && html`<div><dt>Аккаунт</dt><dd>${who}</dd></div>`}<div><dt>Уведомления</dt><dd>${me.started ? 'Приходят' : 'Не приходят'}</dd></div></dl>` : ''}
    ${me.linked && me.started ? html`<${Confirm} ask="Отвязать" sure="Точно отвязать" onYes=${() => attempt(async () => { await store.tgUnlink(); await load(); }, 'Telegram отвязан')} />`
      : html`<p class="muted">${me.linked ? 'Telegram привязан, осталось включить уведомления.' : 'Привяжи Telegram, чтобы получать сборы и новости клана.'} Откроется бот, нажми в нём «Старт». Имя, ник и номер аккаунта увидят админы.</p>
        <${Busy} class="btn btn-main" onClick=${link}>${me.linked ? 'Включить уведомления' : 'Привязать Telegram'}</${Busy}>${help && html`<${BotHelp} ...${help} />`}`}</div>`;
}
