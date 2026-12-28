import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, PageHead, Busy, Confirm, Avatar, Linkify, Cross } from './ui.js';
import { plural } from './logic.js';

const time = (d) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayOf = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const INTENT = html`Discord отдаёт боту сообщения без текста. Открой <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">настройки приложения Discord</a>, раздел Bot, и включи Message Content Intent.`;

export function ChatPage({ st, isOwner }) {
  const [id, setId] = useState(null);
  // Чаты с отдельной вкладкой живут в главном меню
  const chats = st.myChats.filter((c) => !c.tab);
  const current = chats.find((c) => c.id === id) || chats[0];
  if (!current) return html`<div class="empty"><p>${isOwner ? 'Чаты ещё не выбраны, или у тебя нет ни одной из ролей, которым они открыты.' : 'Для твоих ролей в Discord открытых чатов нет.'}</p>
    ${isOwner && html`<a class="btn btn-main" href="#/settings/chats">Настроить чаты</a>`}</div>`;
  return html`<div class="chat">
    ${chats.length > 1 && html`<div class="segments" role="group" aria-label="Чат">${chats.map((c) => html`<button key=${c.id} aria-pressed=${c.id === current.id} onClick=${() => setId(c.id)}>${c.name}</button>`)}</div>`}
    <${Feed} key=${current.id} id=${current.id} isOwner=${isOwner} />
    ${FOOT}
  </div>`;
}
const FOOT = html`<p class="muted chat-foot">Последние 50 сообщений прямо из Discord. На сайте они не сохраняются, отвечать нужно в Discord.</p>`;

/* Канал отдельной вкладкой, например «Штаб» */
export function ChannelPage({ st, sub, isOwner }) {
  const c = st.myChats.find((x) => x.id === sub);
  if (!c) return null;
  return html`<section><${PageHead} title=${c.name} lead="Живой канал из Discord. Видят только те, у кого есть нужная роль.">${st.links?.tg_clan && html`<a class="btn btn-main" href=${st.links.tg_clan} target="_blank" rel="noopener noreferrer">Чат в Telegram</a>`}${isOwner && html`<a class="btn" href="#/settings/chats">Настроить</a>`}</${PageHead}><div class="chat"><${Feed} key=${c.id} id=${c.id} isOwner=${isOwner} />${FOOT}</div></section>`;
}

function Feed({ id, isOwner }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const box = useRef();
  const stick = useRef(true);
  useEffect(() => {
    let off = false;
    const load = async () => {
      if (document.hidden) return;
      try { const r = await store.chat({ action: 'messages', chat: id }); if (!off) { setData(r); setError(''); } } catch (e) { if (!off) setError(e.message); }
    };
    load();
    const t = setInterval(load, 15_000);
    document.addEventListener('visibilitychange', load);
    return () => { off = true; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [id]);
  // Держим низ ленты, пока человек сам не отлистал вверх
  useEffect(() => { if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight; }, [data]);
  if (!data) return error ? html`<p class="notice">${error}</p>` : html`<p class="muted">Загружаю сообщения…</p>`;
  if (data.no_content) return html`<p class="notice">${isOwner ? INTENT : 'Чат ещё настраивается. Загляни позже.'}</p>`;
  let last = null;
  return html`<div>${error && html`<p class="notice">${error}</p>`}
    <div class="feed" ref=${box} tabindex="0" aria-label="Сообщения" onScroll=${(e) => { const x = e.currentTarget; stick.current = x.scrollHeight - x.scrollTop - x.clientHeight < 60; }}>
      ${!data.messages.length && html`<p class="muted">Сообщений пока нет.</p>`}
      ${data.messages.map((m) => {
        const day = !last || dayOf(last.at) !== dayOf(m.at);
        const joined = !day && !m.reply && last.name === m.name && new Date(m.at) - new Date(last.at) < 5 * 60_000;
        last = m;
        const pics = [m.images && `${m.images} ${plural(m.images, 'картинка', 'картинки', 'картинок')}`, m.files && `${m.files} ${plural(m.files, 'файл', 'файла', 'файлов')}`, m.extra && 'вложение'].filter(Boolean).join(', ');
        return html`${day && html`<p class="feed-day" key=${`d${m.id}`}>${dayOf(m.at)}</p>`}
          <article class=${`msg ${joined ? 'msg-joined' : ''}`} key=${m.id}>
            ${!joined && html`<${Avatar} src=${m.avatar} name=${m.name} />`}
            <div>${m.reply && html`<p class="msg-reply">Ответ ${m.reply.name}: ${m.reply.text || 'вложение'}</p>`}
              ${!joined && html`<p class="msg-head"><strong>${m.name}</strong> <time datetime=${m.at}>${time(m.at)}</time></p>`}
              ${m.text && html`<p class="msg-text"><${Linkify} text=${m.text} />${m.edited && html` <small class="muted">изменено</small>`}</p>`}
              ${pics && html`<p class="muted msg-pics">${pics}, смотри в Discord</p>`}</div></article>`;
      })}
    </div></div>`;
}

/* Настройка: какой канал и каким ролям показывать */
export function ChatSettings({ st }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { store.chat({ action: 'channels' }).then(setInfo, (e) => setError(e.message)); }, []);
  const roles = [...st.discord_roles].sort((a, b) => b.position - a.position);
  const roleOf = new Map(roles.map((r) => [r.id, r]));
  const channelOf = new Map((info?.channels || []).map((c) => [c.id, c]));
  const used = new Set(st.chats.map((c) => c.channel_id));
  const groups = new Map();
  for (const c of info?.channels || []) if (!used.has(c.id)) groups.set(c.group || 'Без раздела', [...(groups.get(c.group || 'Без раздела') || []), c]);
  const save = (c, patch) => attempt(() => store.update('chats', { id: c.id }, patch), 'Сохранено');
  const add = (id) => attempt(() => store.insert('chats', { channel_id: id, name: channelOf.get(id).name.slice(0, 60), role_ids: [], sort: st.chats.length }), 'Чат добавлен. Теперь выбери, каким ролям он виден');
  return html`<div class="block">
    <p class="muted">Чат на сайте видит только тот, у кого в Discord есть хотя бы одна из выбранных ролей. Это относится и к тебе. Сообщения на сайте не хранятся.</p>
    ${error && html`<p class="notice">${error}</p>`}
    ${info && !info.content_on && html`<p class="notice">${INTENT}</p>`}
    <ul class="cards">${st.chats.map((c) => {
      const ch = channelOf.get(c.channel_id);
      return html`<li class="chat-row panel" key=${c.id}>
        <label class="field"><span>Название на сайте</span><input maxlength="60" value=${c.name} onChange=${(e) => { const v = e.target.value.trim(); if (v && v !== c.name) save(c, { name: v }); else e.target.value = c.name; }} /></label>
        <p class="muted">${!info ? '' : ch ? `Канал в Discord: ${ch.name}` : 'Канала больше нет в Discord'}${ch && !ch.readable ? html`. <span class="gone">Боту закрыт этот канал: дай ему права «Просматривать канал» и «Читать историю сообщений»</span>` : ''}</p>
        <div class="chips">${c.role_ids.map((r) => html`<span class="chip" key=${r} style=${{ '--rank': roleOf.get(r)?.color || '#ab9c8b' }}>${roleOf.get(r)?.name || 'Удалённая роль'}
            <${Busy} class="chip-x" title="Убрать роль" aria-label=${`Убрать роль: ${roleOf.get(r)?.name || ''}`} onClick=${() => save(c, { role_ids: c.role_ids.filter((x) => x !== r) })}><${Cross} /></${Busy}></span>`)}
          ${!c.role_ids.length && html`<span class="gone">Пока никто не видит</span>`}
          <select aria-label="Открыть для роли" value="" onChange=${(e) => { const v = e.target.value; e.target.value = ''; if (v) save(c, { role_ids: [...c.role_ids, v] }); }}>
            <option value="">Открыть для роли</option>${roles.filter((r) => !c.role_ids.includes(r.id)).map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></div>
        <label class="check"><input type="checkbox" checked=${c.tab} onChange=${(e) => save(c, { tab: e.target.checked })} /><span>Отдельная вкладка в меню</span></label>
        <${Confirm} ask="Убрать чат с сайта" sure="Точно убрать" onYes=${() => attempt(() => store.remove('chats', { id: c.id }), 'Чат убран с сайта')} />
      </li>`;
    })}</ul>
    <label class="field rank-from"><span>Добавить чат</span><select value="" disabled=${!info} onChange=${(e) => { const v = e.target.value; e.target.value = ''; if (v) add(v); }}>
      <option value="">${info ? 'Выбери канал Discord' : 'Загружаю каналы…'}</option>
      ${[...groups].map(([g, list]) => html`<optgroup label=${g}>${list.map((c) => html`<option value=${c.id}>${c.name}${c.voice ? ' (чат голосового канала)' : ''}${c.readable ? '' : ' (закрыт для бота)'}</option>`)}</optgroup>`)}</select></label>
  </div>`;
}
