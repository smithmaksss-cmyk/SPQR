import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, Confirm, Avatar, Search, PageHead } from './ui.js';
import { plural, people, fmtFull, ago } from './logic.js';
import { clanStatus } from './status.js';
import { useBoard, Chat, Bot } from './notify.js';

const at = (u) => (u ? `@${u}` : '');
const LEAD = { '': 'Кто сидит в чатах клана. Отметь людей и исключи их сразу из нужных чатов.', gone: 'Кому закрыт вход и кто кого исключил.', main: 'Кто потерял гражданство и кого пора позвать в основной чат.', bot: 'Подключение бота Telegram.' };
const NONE = 'Не узнан';

export function TgPage({ st, area, isOwner, sub, openMember }) {
  const page = ['gone', 'main'].includes(sub) || (sub === 'bot' && isOwner) ? sub : '';
  const load = () => store.loadRooms();
  useEffect(() => { load().catch(fail); const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 30_000); return () => clearInterval(t); }, []);
  const r = st.rooms, todo = st.tgTodo || 0;
  return html`<section class="notify tg">
    <${PageHead} title="Telegram" area=${area} lead=${LEAD[page]} nav=${[['telegram', 'Люди в чатах'], ['telegram/gone', 'Исключённые'], ['telegram/main', todo ? `Гражданство (${todo})` : 'Гражданство'], ...(isOwner ? [['telegram/bot', 'Бот']] : [])]} current=${page ? `telegram/${page}` : 'telegram'} />
    ${page === 'main' || page === 'bot' ? html`<${WithBoard} page=${page} st=${st} isOwner=${isOwner} openMember=${openMember} />`
      : !r ? html`<p class="muted">Загрузка…</p>`
      : !r.bot || !r.chats.length ? html`<div class="empty"><p>${r.bot ? 'Бота пока нет ни в одном чате. Добавь его в чат и сделай админом.' : 'Бот Telegram ещё не подключён.'}</p>${isOwner && html`<a class="btn btn-main" href="#/telegram/bot">Настроить бота</a>`}</div>`
      : page === 'gone' ? html`<${Gone} st=${st} r=${r} openMember=${openMember} />` : html`<${People} st=${st} r=${r} openMember=${openMember} />`}</section>`;
}
function WithBoard({ page, ...props }) {
  const b = useBoard(props.st);
  if (!b) return html`<p class="muted">Загрузка…</p>`;
  return page === 'main' ? html`<${Chat} b=${b} ...${props} />` : html`<${Bot} b=${b} ...${props} />`;
}
function Face({ st, p, openMember }) {
  const m = p.discord_id && st.discord_members.find((x) => x.id === p.discord_id);
  return html`<span class="to-who"><${Avatar} src=${m?.avatar_url} name=${m?.nick || p.name || '?'} key=${m?.avatar_url} /><span class="who-text"><span class="who-name">${m ? html`<button type="button" class="link" onClick=${() => openMember(m.id)}>${m.nick}</button>` : p.name || 'Без имени'}</span><span class="who-sub">${[m && p.name, at(p.username)].filter(Boolean).join(', ') || `ID ${p.tg_id}`}</span></span></span>`;
}

/* ---------- Люди ---------- */
function People({ st, r, openMember }) {
  const [chat, setChat] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [out, setOut] = useState(null);
  const [who, setWho] = useState('');
  const kindOf = (p) => { const m = p.discord_id && st.discord_members.find((x) => x.id === p.discord_id); return !p.discord_id ? NONE : m ? clanStatus(st, m) : 'Не в клане'; };
  const all = r.people.map((p) => ({ ...p, kind: kindOf(p), boss: p.in.every((x) => x.boss) }));
  const here = all.filter((p) => !chat || p.in.some((x) => x.chat === chat)), t = q.trim().toLowerCase().replace(/^@/, '');
  const nick = (p) => st.discord_members.find((x) => x.id === p.discord_id)?.nick || '';
  const shown = here.filter((p) => (!kind || p.kind === kind) && (!t || [p.name, p.username, nick(p), p.tg_id].some((x) => (x || '').toLowerCase().includes(t))));
  // Отмеченный мог уйти из чата сам, пока страница открыта
  const chosen = all.filter((p) => picked.has(p.tg_id) && !p.boss), free = shown.filter((p) => !p.boss);
  const pick = (ids, on) => setPicked((s) => { const n = new Set(s); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; });
  const kinds = [...new Set(here.map((p) => p.kind))].sort((a, b) => ['Гражданин', 'Резерв', 'Рекрут', 'Не в клане', NONE].indexOf(a) - ['Гражданин', 'Резерв', 'Рекрут', 'Не в клане', NONE].indexOf(b));
  const now = r.chats.find((c) => c.id === chat), title = (id) => r.chats.find((c) => c.id === id)?.title;
  const check = () => attempt(async () => { try { for (const c of now ? [now] : r.chats) await store.tgDo({ action: 'check', chat: c.id }); } finally { await store.loadRooms(); } }, now ? 'Чат сверен' : 'Чаты сверены');
  const find = () => attempt(async () => { const x = await store.tgDo({ action: 'find', who: who.trim() }); await store.loadRooms(); setWho(''); setChat(''); setKind(''); setQ(who.trim().replace(/^@/, '')); toast(`${x.name}: в ${x.here} ${plural(x.here, 'чате', 'чатах', 'чатах')}`); });
  const weak = r.chats.filter((c) => !c.can_ban);
  return html`<div class="tg-people">
    <div class="tg-chats" role="group" aria-label="Чат">${[{ id: '', title: 'Все чаты' }, ...r.chats].map((c) => { const n = c.id ? all.filter((p) => p.in.some((x) => x.chat === c.id)).length : all.length; return html`<button type="button" key=${c.id} class="panel tg-card" aria-pressed=${chat === c.id} onClick=${() => { setChat(c.id); setKind(''); }}><strong>${c.title}</strong><b>${n}</b><small>${c.id ? (c.total != null ? `видно из ${c.total}` : 'ещё не сверяли') : 'человек видит бот'}</small></button>`; })}</div>
    ${weak.length > 0 && html`<p class="notice">Боту не хватает права «Блокировка участников»: ${weak.map((c) => c.title).join(', ')}. Без него исключать не получится.</p>`}
    <div class="tg-hint"><p class="muted">Telegram не даёт боту список участников. Он видит админов, тех, кто привязал Telegram, и всех, кто писал или заходил при нём. Остальные появятся после первого сообщения.</p><${Busy} class="btn" onClick=${check}>${now ? 'Сверить чат' : 'Сверить все'}</${Busy}></div>
    <div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник, имя или ID" />
      <div class="segments" role="group" aria-label="Кого показать">${['', ...kinds].map((k) => html`<button type="button" key=${k} aria-pressed=${kind === k} onClick=${() => setKind(k)}>${k || 'Все'} ${k ? here.filter((p) => p.kind === k).length : here.length}</button>`)}</div></div>
    <div class="panel list-panel tg-list"><table><thead><tr><th><input type="checkbox" class="tick" aria-label="Отметить всех в списке" checked=${free.length > 0 && free.every((p) => picked.has(p.tg_id))} disabled=${!free.length} onChange=${(e) => pick(free.map((p) => p.tg_id), e.target.checked)} /></th><th>Человек</th><th>Статус</th><th>Где сидит</th><th></th></tr></thead>
      <tbody>${shown.map((p) => html`<tr key=${p.tg_id} class=${picked.has(p.tg_id) && !p.boss ? 'on' : ''}><td><input type="checkbox" class="tick" aria-label=${`Отметить: ${nick(p) || p.name}`} disabled=${p.boss} checked=${picked.has(p.tg_id) && !p.boss} onChange=${(e) => pick([p.tg_id], e.target.checked)} /></td>
        <td><${Face} st=${st} p=${p} openMember=${openMember} /></td><td class=${['Не в клане', NONE].includes(p.kind) ? 'tg-odd' : ''}>${p.kind}</td>
        <td><span class="tg-in">${r.chats.filter((c) => p.in.some((x) => x.chat === c.id)).map((c) => html`<span key=${c.id} class=${c.id === chat ? 'on' : ''}>${c.title}${p.in.find((x) => x.chat === c.id).boss ? ', админ' : ''}</span>`)}</span></td>
        <td>${p.boss ? html`<span class="muted">Админ чата</span>` : html`<button type="button" class="btn btn-warn" onClick=${() => setOut([p])}>Исключить</button>`}</td></tr>`)}</tbody></table>
      ${!shown.length && html`<p class="muted to-none">Никого не нашлось.</p>`}</div>
    <form class="panel tg-find" onSubmit=${(e) => { e.preventDefault(); if (who.trim()) find(); }}><label class="field"><span>Нет в списке? Найди по Telegram ID</span><input value=${who} placeholder="123456789" onInput=${(e) => setWho(e.target.value)} /></label><button class="btn" disabled=${!/^(\d{3,16}|@?[A-Za-z]\w{3,31})$/.test(who.trim())}>Найти в чатах</button></form>
    ${chosen.length > 0 && html`<div class="tg-bar"><span><b>Отмечено: ${chosen.length}</b> ${chosen.slice(0, 4).map((p) => nick(p) || p.name).join(', ')}${chosen.length > 4 ? ' и другие' : ''}</span><button type="button" class="btn btn-quiet" onClick=${() => setPicked(new Set())}>Снять</button><button type="button" class="btn btn-danger" onClick=${() => setOut(chosen)}>Исключить отмеченных</button></div>`}
    ${out && html`<${OutDialog} list=${out} r=${r} chat=${chat} nick=${nick} title=${title} onClose=${(done) => { setOut(null); if (done) setPicked(new Set()); }} />`}</div>`;
}

function OutDialog({ list, r, chat, nick, onClose }) {
  // Предлагаем только чаты, где эти люди сидят и не админы
  const where = r.chats.filter((c) => list.some((p) => p.in.some((x) => x.chat === c.id && !x.boss)));
  const [on, setOn] = useState(() => (chat && where.some((c) => c.id === chat) ? [chat] : where.map((c) => c.id)));
  const [back, setBack] = useState(false);
  const [reason, setReason] = useState('');
  const [left, setLeft] = useState(null);
  const [bad, setBad] = useState(null);
  const jobs = list.map((p) => ({ p, chats: p.in.filter((x) => on.includes(x.chat) && !x.boss).map((x) => x.chat) })).filter((j) => j.chats.length);
  const simple = where.filter((c) => on.includes(c.id) && !c.locks), one = list.length === 1;
  const go = async () => {
    const wrong = [];
    let n = 0;
    for (const { p, chats } of jobs) {
      setLeft(jobs.length - n);
      try { const x = await store.tgDo({ action: 'out', tg_id: p.tg_id, chats, back, reason: reason.trim() }); wrong.push(...x.bad.map((b) => `${nick(p) || p.name}. ${b}`)); if (x.ok) n += 1; } catch (e) { wrong.push(`${nick(p) || p.name}: ${e.message}`); }
    }
    setLeft(null);
    await store.loadRooms().catch(() => {});
    if (n) toast(`Исключено: ${people(n)}`);
    if (wrong.length) setBad(wrong); else onClose(true);
  };
  if (bad) return html`<${Dialog} title="Не всё получилось" onClose=${() => onClose(true)}><ul class="tg-bad">${bad.map((b) => html`<li key=${b}>${b}</li>`)}</ul><div class="actions"><span></span><button class="btn btn-main" onClick=${() => onClose(true)}>Понятно</button></div></${Dialog}>`;
  return html`<${Dialog} title=${one ? `Исключить: ${nick(list[0]) || list[0].name}?` : `Исключить ${people(list.length)}?`} onClose=${() => onClose(false)}>
    ${!one && html`<p>${list.map((p) => nick(p) || p.name).join(', ')}</p>`}
    <fieldset class="tg-from"><legend>Откуда</legend>${where.map((c) => html`<label class="check" key=${c.id}><input type="checkbox" checked=${on.includes(c.id)} onChange=${(e) => setOn(e.target.checked ? [...on, c.id] : on.filter((x) => x !== c.id))} /><span>${c.title}</span></label>`)}</fieldset>
    <fieldset class="tg-from"><legend>Можно ли вернуться</legend><label class="check"><input type="radio" name="back" checked=${!back} onChange=${() => setBack(false)} /><span>Закрыть вход, пока админ не разрешит</span></label><label class="check"><input type="radio" name="back" checked=${back} onChange=${() => setBack(true)} /><span>Сможет зайти снова по ссылке</span></label></fieldset>
    ${simple.length > 0 && !back && html`<p class="muted">${simple.map((c) => c.title).join(', ')}: обычная группа. Telegram уберёт человека, но запрета на вход в таких группах нет.</p>`}
    <label class="field"><span>Причина, для истории</span><input maxlength="300" placeholder="Необязательно" value=${reason} onInput=${(e) => setReason(e.target.value)} /></label>
    <div class="actions"><button class="btn" onClick=${() => onClose(false)}>Отмена</button><${Busy} class="btn btn-danger" disabled=${!jobs.length} onClick=${go}>${left ? `Осталось ${left}` : 'Да, исключить'}</${Busy}></div></${Dialog}>`;
}

/* ---------- Исключённые ---------- */
const DID = { out: 'исключил', ban: 'исключил и закрыл вход', back: 'снова открыл вход' };
function Gone({ st, r, openMember }) {
  const title = (id) => r.chats.find((c) => c.id === id)?.title;
  return html`<div class="tg-people"><section class="panel"><h2>Вход закрыт ${r.banned.length > 0 && html`<span class="head-count">${r.banned.length}</span>`}</h2>
      ${r.banned.length ? html`<ul class="rows">${r.banned.map((p) => html`<li class="tg-row" key=${p.chat + p.tg_id}><${Face} st=${st} p=${p} openMember=${openMember} /><span class="muted">${title(p.chat)}${p.by ? `. Исключил ${p.by}, ${ago(p.at)}` : '. Заблокирован в самом Telegram'}</span>
        <${Confirm} ask="Открыть вход" sure="Точно открыть" cls="" onYes=${() => attempt(async () => { await store.tgDo({ action: 'back', tg_id: p.tg_id, chat: p.chat }); await store.loadRooms(); }, 'Теперь сможет зайти по ссылке')} /></li>`)}</ul>` : html`<p class="muted">Никому вход не закрыт.</p>`}</section>
    <section class="panel"><h2>История</h2>${r.log.length ? html`<ul class="rows tg-log">${r.log.map((l) => html`<li key=${l.id}><span><b>${l.by_name}</b> ${DID[l.kind]}: <b>${l.name}</b>, ${l.chat}${l.reason ? html`<small>${l.reason}</small>` : ''}</span><time class="muted">${fmtFull(l.at)}</time></li>`)}</ul>` : html`<p class="muted">Через сайт ещё никого не исключали.</p>`}</section></div>`;
}
