import { html, useState, useEffect, useLayoutEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { store, attempt, toast, PageHead, Busy, Confirm, Avatar, Cross } from './ui.js';
import { plural } from './logic.js';
import { Rich, ServerEmoji, Spoiler, flat, emojiUrl } from './dtext.js';
import { usePictures, PickButton, Picked, Lightbox } from './pictures.js';
import { BOT_INVITE } from './status.js';

const INTENT = html`Discord отдаёт боту сообщения без текста. Открой <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">настройки приложения Discord</a>, раздел Bot, и включи Message Content Intent.`;
const ChannelRights = ({ can, channel }) => html`<div class="notice"><p>Писать сюда с сайта пока нельзя: у бота есть право на вебхуки, но в настройках этого канала оно закрыто. В Discord:</p>
  <ol><li>Наведи на канал «${channel || can.channel}», нажми шестерёнку, открой «Права доступа» и расширенные права.</li>
    <li>Нажми плюс у списка «Роли/Участники» и добавь бота ${can?.bot ? html`<strong>${can.bot}</strong>` : 'сайта'}.</li>
    <li>У пунктов «Просматривать канал» и «Управлять вебхуками» поставь зелёную галочку и сохрани.</li></ol></div>`;
const HookRights = () => html`<p class="notice">Чтобы писать в Discord с сайта, боту нужно право «Управлять вебхуками». <a href=${BOT_INVITE} target="_blank" rel="noopener noreferrer">Добавь бота заново</a> на тот же сервер, нужные права уже отмечены в ссылке.</p>`;

/* ---------- Мелочи ---------- */
const P = {
  voice: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', mute: 'M9 9.500V7a3 3 0 0 1 6 0v5c0 .5-.1 1-.3 1.400M6 11.500a6 6 0 0 0 9.500 4.700M18 11.500c0 .9-.2 1.700-.5 2.400M12 17.500V21M4 3.500l16 17', deaf: 'M4.500 15v-2.500a7.500 7.500 0 0 1 12-6M19.300 10.500c.1.600.2 1.300.2 2V15M4.500 14h3v6h-3zM16.500 17v3h3v-3M4 3.500l16 17',
  hash: 'M9.5 4L7.500 20M16.500 4l-2 16M4.500 9h16M3.500 15h16', menu: 'M4 7h16M4 12h16M4 17h16', people: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20c0-3.600 2.900-6 6.500-6s6.500 2.400 6.500 6M16 4.400a3.500 3.500 0 0 1 0 6.200M18 14.400c2.200.8 3.500 2.800 3.500 5.600',
  reply: 'M9 6L3.500 11.500 9 17M4 11.500h9.500a7 7 0 0 1 7 7', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', bin: 'M4.500 7h15M9.500 7V4h5v3M6.500 7l1 13h9l1-13', smile: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM8.500 14.500c1 1.300 2.200 2 3.500 2s2.500-.7 3.500-2M9 9.750h.01M15 9.750h.01', send: 'M4 12L20 4l-5 16-3.500-6.500z', down: 'M12 5v14M6 13l6 6 6-6', file: 'M6 3.500h8l4.500 4.500v12.500H6zM14 3.500V8h4.500', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM9 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
};
const Ic = ({ n, size = 20 }) => html`<svg class="icon" viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[n]} /></svg>`;
const hm = (d) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayKey = (d) => new Date(d).toDateString();
const dayName = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
function when(d) {
  const k = dayKey(d);
  if (k === dayKey(Date.now())) return `сегодня в ${hm(d)}`;
  if (k === dayKey(Date.now() - 864e5)) return `вчера в ${hm(d)}`;
  return `${new Date(d).toLocaleDateString('ru-RU')} ${hm(d)}`;
}
// Номера сообщений Discord длиннее, чем точно помещается в число
const older = (a, b) => a.length < b.length || (a.length === b.length && a < b);
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
const PLAIN = new Set([0, 19, 20, 23]);

// Уменьшенная копия с сервера картинок Discord: полный размер грузим только по клику
function thumb(f, max = 550) {
  if (f.gif || !f.proxy || !/^https:\/\/(media\.discordapp\.net|images-ext-\d+\.discordapp\.net)\//.test(f.proxy)) return f.proxy || f.url;
  const u = new URL(f.proxy), k = Math.min(1, (max * 1.6) / Math.max(f.w || max, f.h || max));
  if (f.w && f.h) { u.searchParams.set('width', Math.round(f.w * k)); u.searchParams.set('height', Math.round(f.h * k)); }
  u.searchParams.set('format', 'webp');
  return u.href;
}
const fit = (f, w = 550, h = 350) => { const k = Math.min(1, w / (f.w || w), h / (f.h || h)); return { w: Math.round((f.w || w) * k), h: Math.round((f.h || h) * k) }; };

/* ---------- Сообщение ---------- */
function Shots({ files }) {
  const [open, setOpen] = useState(null);
  if (!files.length) return null;
  const one = files.length === 1;
  return html`<div class=${one ? 'shot-one' : `pics pics-${Math.min(files.length, 4)}`}>${files.map((f, i) => {
    const s = fit(f);
    const pic = html`<button class="pic" aria-label=${`Открыть картинку ${f.name || ''}`} style=${one ? { width: `${s.w}px`, aspectRatio: `${s.w} / ${s.h}` } : null} onClick=${() => setOpen(i)}><img src=${thumb(f)} alt=${f.name || 'Картинка'} loading="lazy" /></button>`;
    return f.spoiler ? html`<${Spoiler} key=${f.id || i}>${pic}</${Spoiler}>` : html`<span class="pic-cell" key=${f.id || i}>${pic}</span>`;
  })}</div>${open != null && html`<${Lightbox} items=${files} start=${open} onClose=${() => setOpen(null)} />`}`;
}
function Files({ list, voice }) {
  return list.map((f) => {
    if (f.kind === 'video') { const s = fit(f); return html`<video key=${f.id} class="dc-video" controls preload="metadata" playsinline src=${f.url} style=${{ width: `${s.w}px`, aspectRatio: `${s.w} / ${s.h}` }}></video>`; }
    if (f.kind === 'audio') return html`<div key=${f.id} class="dc-file"><span>${voice ? 'Голосовое сообщение' : f.name}</span><audio controls preload="none" src=${f.url}></audio></div>`;
    return html`<a key=${f.id} class="dc-file" href=${web(f.url)} target="_blank" rel="noopener noreferrer"><${Ic} n="file" size=${28} /><span><strong>${f.name}</strong><small>${size(f.size)}</small></span></a>`;
  });
}
// Адреса приходят из чужих сообщений: открываем только обычные веб-ссылки
const web = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const toFile = (m, name) => ({ url: m.url, proxy: m.proxy, w: m.w, h: m.h, name });
function Embed({ e, ctx }) {
  // Голая картинка или гифка по ссылке
  if (e.type === 'image' && (e.thumb || e.image)) return html`<${Shots} files=${[toFile(e.thumb || e.image, '')]} />`;
  if (e.type === 'gifv' && e.video) { const s = fit(e.video, 400, 300); return html`<video class="dc-video" autoplay loop muted playsinline src=${e.video.proxy || e.video.url} style=${{ width: `${s.w}px`, aspectRatio: `${s.w} / ${s.h}` }}></video>`; }
  const isVideo = e.type === 'video' && e.thumb && web(e.url);
  const small = !isVideo && e.thumb && !e.image && e.type !== 'article';
  const wide = e.image || (e.type === 'article' && e.thumb);
  return html`<div class="dc-embed" style=${e.color != null ? { borderColor: `#${e.color.toString(16).padStart(6, '0')}` } : null}>
    <div class="dc-embed-in">${e.provider && html`<p class="dc-embed-from">${e.provider}</p>`}
      ${e.author && html`<p class="dc-embed-by">${e.author.icon && html`<img src=${e.author.icon} alt="" width="22" height="22" />`}${web(e.author.url) ? html`<a href=${e.author.url} target="_blank" rel="noopener noreferrer">${e.author.name}</a>` : e.author.name}</p>`}
      ${e.title && html`<p class="dc-embed-title">${web(e.url) ? html`<a href=${e.url} target="_blank" rel="noopener noreferrer">${flat(e.title, ctx)}</a>` : html`<${Rich} text=${e.title} ctx=${ctx} />`}</p>`}
      ${e.text && !isVideo && html`<${Rich} text=${e.text} ctx=${ctx} />`}
      ${e.fields.length > 0 && html`<dl class="dc-fields">${e.fields.map((f, i) => html`<div key=${i} class=${f.inline ? '' : 'full'}><dt>${flat(f.name, ctx)}</dt><dd><${Rich} text=${f.value} ctx=${ctx} /></dd></div>`)}</dl>`}
      ${isVideo && html`<a class="dc-play" href=${e.url} target="_blank" rel="noopener noreferrer" aria-label=${`Смотреть: ${e.title || 'видео'}`}><img src=${thumb(e.thumb, 420)} alt="" loading="lazy" /><i></i></a>`}
      ${wide && html`<${Shots} files=${[toFile(e.image || e.thumb, e.title)]} />`}
      ${e.footer && html`<p class="dc-embed-foot">${e.footer}</p>`}</div>
    ${small && html`<img class="dc-embed-thumb" src=${thumb(e.thumb, 90)} alt="" loading="lazy" />`}</div>`;
}
function Poll({ p }) {
  const sum = p.answers.reduce((n, a) => n + a.count, 0);
  return html`<div class="dc-poll"><strong>${p.question}</strong>${p.answers.map((a, i) => { const part = sum ? Math.round((a.count / sum) * 100) : 0; return html`<div key=${i} class="dc-answer"><i style=${{ width: `${part}%` }}></i><span>${a.emoji ? `${a.emoji} ` : ''}${a.text}</span><b>${part}%</b></div>`; })}
    <small class="muted">${sum} ${plural(sum, 'голос', 'голоса', 'голосов')}${p.done ? ', опрос завершён' : ''}</small></div>`;
}
const Sticker = ({ s }) => (s.format === 3 ? html`<span class="dc-file">Стикер «${s.name}»</span>`
  : html`<img class="dc-sticker" src=${`https://media.discordapp.net/stickers/${s.id}.${s.format === 4 ? 'gif' : 'png'}?size=160`} alt=${`Стикер «${s.name}»`} title=${s.name} width="160" height="160" loading="lazy" />`);

const LINK_ONLY = /^<?https?:\/\/\S+>?$/;
function Content({ m, ctx }) {
  // Ссылку, которая уже показана картинкой, не повторяем
  const hide = m.embeds.length === 1 && ['image', 'gifv'].includes(m.embeds[0].type) && LINK_ONLY.test(m.text.trim());
  return html`${!hide && html`<${Rich} text=${m.text} ctx=${ctx} />`}
    ${m.poll && html`<${Poll} p=${m.poll} />`}
    <${Shots} files=${m.files.filter((f) => f.kind === 'image')} /><${Files} list=${m.files.filter((f) => f.kind !== 'image')} voice=${m.voice} />
    ${(m.stickers || []).map((s) => html`<${Sticker} key=${s.id} s=${s} />`)}
    ${m.embeds.map((e, i) => html`<${Embed} key=${i} e=${e} ctx=${ctx} />`)}`;
}
const systemText = (m) => ({
  6: 'закрепляет сообщение в канале', 7: 'теперь на сервере', 18: `создаёт ветку «${m.text}»`, 46: 'завершает опрос',
}[m.type] || 'бустит сервер');

function Message({ m, joined, room, active, onTap }) {
  const { ctxOf, colorOf, person, can, link, onReply, onJump, onDelete, openMember } = room;
  const ctx = ctxOf(m);
  const known = m.author.id && person(m.author.id);
  const name = known?.name || m.author.name;
  if (!PLAIN.has(m.type)) return html`<article class="dc-system" id=${`m-${m.id}`}><${Ic} n=${m.type === 7 ? 'people' : 'reply'} size=${17} /><p><strong>${name}</strong> ${systemText(m)} <time datetime=${m.at}>${when(m.at)}</time></p></article>`;
  const profile = known ? () => openMember(m.author.id) : null;
  const pinged = !!room.myId && (m.text.includes(`<@${room.myId}>`) || m.reply?.who === room.myId);
  return html`<article class=${`dc-msg ${joined ? 'joined' : ''} ${pinged ? 'pinged' : ''} ${active ? 'active' : ''}`} id=${`m-${m.id}`}
      onClick=${(e) => { if (!e.target.closest('a, button, video, audio, img, .dt-spoiler') && !String(getSelection())) onTap(m.id); }}>
    ${m.reply && html`<p class="dc-ref">${m.reply.id ? html`<button type="button" onClick=${() => onJump(m.reply.id)}><strong style=${{ color: colorOf(m.reply.who) }}>${(m.reply.who && person(m.reply.who)?.name) || m.reply.name || 'участник'}</strong> ${flat(m.reply.text, ctx) || 'Вложение'}</button>` : html`<span>Исходное сообщение удалено</span>`}</p>`}
    ${joined ? html`<time class="dc-gutter" datetime=${m.at}>${hm(m.at)}</time>` : html`<button type="button" class="dc-face" tabindex="-1" aria-hidden="true" disabled=${!profile} onClick=${profile}><${Avatar} src=${m.author.avatar} name=${name} key=${m.author.avatar} /></button>`}
    <div class="dc-body">
      ${!joined && html`<p class="dc-head"><button type="button" class="dc-name" disabled=${!profile} style=${{ color: colorOf(m.author.id, m.author.color) }} onClick=${profile}>${name}</button>${m.author.bot && html`<span class="dc-bot">Бот</span>`}<time datetime=${m.at}>${when(m.at)}</time></p>`}
      ${m.forward && html`<div class="dc-forward"><small class="muted">Переслано</small><${Content} m=${{ ...m, ...m.forward, stickers: [], poll: null }} ctx=${ctx} /></div>`}
      <${Content} m=${m} ctx=${ctx} />
      ${m.edited && html`<small class="muted">изменено</small>`}
      ${m.thread && html`<p class="dc-thread">Ветка: ${m.thread}</p>`}
      ${m.reactions.length > 0 && html`<ul class="dc-reactions" aria-label="Реакции">${m.reactions.map((r) => html`<li key=${r.id || r.name}>${r.id ? html`<${ServerEmoji} ...${r} />` : r.name}<b>${r.count}</b></li>`)}</ul>`}
    </div>
    <div class="dc-tools">
      ${can.state === 'ok' && html`<button type="button" title="Ответить" aria-label="Ответить" onClick=${() => onReply(m, name)}><${Ic} n="reply" /></button>`}
      <a href=${`${link}/${m.id}`} target="_blank" rel="noopener noreferrer" title="Открыть в Discord" aria-label="Открыть в Discord"><${Ic} n="out" /></a>
      ${m.mine && html`<${Remove} onYes=${() => onDelete(m.id)} />`}</div></article>`;
}
function Remove({ onYes }) {
  const [ask, setAsk] = useState(false);
  return ask ? html`<${Busy} class="dc-sure" onClick=${onYes}>Удалить?</${Busy}>` : html`<button type="button" title="Удалить сообщение" aria-label="Удалить сообщение" onClick=${() => { setAsk(true); setTimeout(() => setAsk(false), 4000); }}><${Ic} n="bin" /></button>`;
}

/* ---------- Поле ввода ---------- */
const SMILES = [...'😀😁😂🤣😊😉😍😘😎🤔🤨😐😏😴😮😱😢😭😡🤬🤯🥳🤡💀👻👽🤖👍👎👌✌️🤝👏🙏💪👀🫡🤷🤦❤️💔🔥💯✅❌❓❗⚠️⭐🎉🏆🎮🎯💣🧨🔫🏹🛡️⚔️🚁🏠🔨🪓⛏️🧱🚪🔒🔑📦💰🍖🐻🐗🐺🐔☢️🌙☀️⏰📌'.match(/\p{Extended_Pictographic}\uFE0F?/gu)];
const touch = matchMedia('(pointer: coarse)');

function EmojiPicker({ emojis, onPick, onClose }) {
  const ref = useRef();
  useEffect(() => {
    const off = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    setTimeout(() => document.addEventListener('pointerdown', off));
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', esc); };
  }, []);
  return html`<div class="dc-emojis" ref=${ref} role="dialog" aria-label="Эмодзи">
    ${emojis?.length > 0 && html`<p>Эмодзи сервера</p><div>${emojis.map((e) => html`<button type="button" key=${e.id} title=${`:${e.name}:`} aria-label=${e.name} onClick=${() => onPick(`:${e.name}: `)}><img src=${emojiUrl(e.id, e.animated)} alt="" loading="lazy" /></button>`)}</div>`}
    <p>Обычные</p><div>${SMILES.map((e) => html`<button type="button" key=${e} onClick=${() => onPick(e)}>${e}</button>`)}</div></div>`;
}

function Composer({ chat, can, emojis, people, reply, clearReply, onSend, isAdmin }) {
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  const [tip, setTip] = useState(null);
  const pics = usePictures(can.files ? 10 : 0);
  const area = useRef();
  const picked = useRef(new Map());
  const grow = () => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = `${Math.min(a.scrollHeight, innerHeight * 0.4)}px`; } };
  useLayoutEffect(grow, [text]);
  useEffect(() => { if (reply) area.current?.focus(); }, [reply]);
  if (can.state !== 'ok') return html`<div class="dc-closed">${can.state === 'closed' ? 'В Discord у тебя нет права писать в этот канал.' : can.state === 'timeout' ? 'В Discord тебе временно запретили писать.'
    : isAdmin ? (can.state === 'channel' ? html`<${ChannelRights} can=${can} />` : html`<${HookRights} />`) : 'Писать отсюда пока нельзя: ждём, пока админ даст боту право.'}</div>`;

  const suggest = (value, at) => {
    const m = value.slice(0, at).match(/(?:^|\s)@([^\s@]{0,30})$/);
    if (!m) return setTip(null);
    const q = m[1].toLowerCase();
    const list = people.filter((p) => p.nick.toLowerCase().includes(q) || p.username.toLowerCase().includes(q)).sort((a, b) => b.nick.toLowerCase().startsWith(q) - a.nick.toLowerCase().startsWith(q)).slice(0, 7);
    setTip(list.length ? { list, i: 0, from: at - m[1].length - 1, to: at } : null);
  };
  const put = (value, from, to) => {
    const next = text.slice(0, from) + value + text.slice(to);
    setText(next);
    setTimeout(() => { area.current?.focus(); area.current?.setSelectionRange(from + value.length, from + value.length); });
  };
  const choose = (p) => { picked.current.set(p.nick, p.id); put(`@${p.nick} `, tip.from, tip.to); setTip(null); };
  const send = async () => {
    const raw = text.trim();
    if (!raw && !pics.list.length) return;
    if (raw.length > 1800) return toast('Сообщение длиннее 1800 знаков', { error: true });
    let out = raw;
    for (const [nick, id] of [...picked.current].sort((a, b) => b[0].length - a[0].length)) out = out.replaceAll(`@${nick}`, `<@${id}>`);
    const own = new Map((emojis || []).map((e) => [e.name, e]));
    out = out.replace(/(<a?)?:(\w{2,32}):/g, (all, made, n) => { const e = !made && own.get(n); return e ? `<${e.animated ? 'a' : ''}:${n}:${e.id}>` : all; });
    const images = pics.take(), to = reply;
    setText(''); setTip(null); clearReply();
    if (!await onSend({ text: out, images, reply: to })) { setText((t) => t || raw); pics.put(images); } else picked.current.clear();
  };
  const key = (e) => {
    if (e.isComposing) return;
    if (tip) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setTip({ ...tip, i: (tip.i + (e.key === 'ArrowDown' ? 1 : -1) + tip.list.length) % tip.list.length }); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(tip.list[tip.i]); }
      if (e.key === 'Escape') return setTip(null);
    }
    if (e.key === 'Escape' && reply) clearReply();
    if (e.key === 'Enter' && !e.shiftKey && !touch.matches) { e.preventDefault(); send(); }
  };
  // Кнопки не забирают фокус у поля: иначе на телефоне клавиатура прячется, кнопка уезжает из-под пальца и нажатие пропадает
  return html`<div class="dc-composer" onDrop=${pics.onDrop} onDragOver=${pics.onDragOver}>
    ${tip && html`<ul class="dc-tip" role="listbox" aria-label="Участники">${tip.list.map((p, i) => html`<li key=${p.id}><button type="button" role="option" aria-selected=${i === tip.i} class=${i === tip.i ? 'on' : ''} onMouseDown=${(e) => { e.preventDefault(); choose(p); }}><${Avatar} src=${p.avatar_url} name=${p.nick} /><span>${p.nick}</span><small class="muted">${p.username}</small></button></li>`)}</ul>`}
    ${reply && html`<p class="dc-replying"><span>Ответ для <strong>${reply.name}</strong></span><button type="button" class="icon-btn" aria-label="Не отвечать" onClick=${clearReply}><${Cross} /></button></p>`}
    <${Picked} pics=${pics} />
    <div class="dc-input" onMouseDown=${(e) => { if (e.target.closest('.dc-send, [aria-label="Эмодзи"]')) e.preventDefault(); }}>${can.files && html`<${PickButton} pics=${pics} />`}
      <textarea ref=${area} rows="1" maxlength="1900" value=${text} placeholder=${`Написать в #${chat.name}`} aria-label=${`Сообщение в канал ${chat.name}`} onPaste=${can.files ? pics.onPaste : null}
        onInput=${(e) => { setText(e.target.value); suggest(e.target.value, e.target.selectionStart); }} onKeyDown=${key} onBlur=${() => setTimeout(() => setTip(null), 150)}></textarea>
      <button type="button" class="icon-btn" title="Эмодзи" aria-label="Эмодзи" aria-expanded=${picker} onClick=${() => setPicker(!picker)}><${Ic} n="smile" size=${22} /></button>
      <button type="button" class="icon-btn dc-send" title="Отправить" aria-label="Отправить" disabled=${!text.trim() && !pics.list.length} onClick=${send}><${Ic} n="send" size=${22} /></button></div>
    ${picker && html`<${EmojiPicker} emojis=${emojis} onClose=${() => setPicker(false)} onPick=${(e) => { const a = area.current; put(e, a.selectionStart, a.selectionEnd); setPicker(false); }} />`}</div>`;
}

/* ---------- Канал ---------- */
// Заготовка той же формы, что и лента: сообщения проявляются на её месте, ничего не прыгает
const BONES = [[90, 62], [120, 38, 74], [70, 50], [105, 80, 44], [84, 30], [130, 66, 52], [76, 58]];
const Skeleton = () => html`<div class="dc-bones" role="status" aria-label="Загружаю сообщения"><div>${BONES.map(([name, ...rows], i) => html`<div class="dc-bone" key=${i}><i></i><div><b style=${{ width: `${name}px` }}></b>${rows.map((w) => html`<b key=${w} style=${{ width: `${w}%` }}></b>`)}</div></div>`)}</div><span class="dc-bone-input"></span></div>`;

// До какого сообщения человек дочитал каждый чат. Помнит этот браузер
const READ = 'spqr-read';
const reads = (me) => { try { const r = JSON.parse(localStorage.getItem(READ)); return r?.me === me ? r.at : {}; } catch { return {}; } };
const saveRead = (me, chat, id) => { try { localStorage.setItem(READ, JSON.stringify({ me, at: { ...reads(me), [chat]: id } })); } catch { /* запомним только на эту страницу */ } };
const watching = () => !document.hidden && document.hasFocus();

function Room({ st, chat, isOwner, isAdmin, openMember, pane, setPane }) {
  // Чат, который уже открывали или подготовили заранее, показываем сразу и тихо обновляем
  const saved = useMemo(() => store.rooms.get(chat.id), []);
  const [d, setD] = useState(saved?.d || null);
  const [error, setError] = useState('');
  const [reply, setReply] = useState(null);
  const [pending, setPending] = useState([]);
  const [active, setActive] = useState(null);
  const [below, setBelow] = useState(false);
  const [news, setNews] = useState(false);
  const box = useRef(), stick = useRef(true), hold = useRef(null), loadingOld = useRef(false);
  const mind = useRef({ tag: saved?.tag || null, full: saved?.full || 0, changed: Date.now(), last: saved?.d.messages.at(-1)?.id || null });
  const alive = useRef(true);
  // Красная линия стоит перед первым сообщением, которое человек ещё не видел
  const [line, setLine] = useState(null);
  const read = useRef({ mark: reads(st.me.id)[chat.id] || null, seen: false, live: false, loads: 0, at: 0, gap: 0, timer: 0 });
  const look = () => {
    const r = read.current, id = d?.messages.at(-1)?.id;
    if (!id || !stick.current || !watching()) return;
    if (r.mark !== id && (!r.mark || older(r.mark, id))) { r.mark = id; saveRead(st.me.id, chat.id, id); }
    if (!line || r.seen) return;
    r.seen = true;
    // Пришло прямо на глазах: линия сама уйдёт. Накопилось без тебя: останется, пока не выйдешь из чата
    if (r.live) r.timer = setTimeout(() => { if (alive.current) setLine((now) => (now === line ? null : now)); }, 15_000);
  };
  const lookNow = useRef();
  lookNow.current = look;
  useEffect(() => {
    const on = () => lookNow.current();
    addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => { clearTimeout(read.current.timer); removeEventListener('focus', on); document.removeEventListener('visibilitychange', on); };
  }, []);

  const accept = (r) => {
    mind.current.changed = Date.now();
    const last = r.messages.at(-1)?.id;
    if (mind.current.last && last !== mind.current.last && !stick.current) setNews(true);
    mind.current.last = last;
    setD((old) => {
      const first = r.messages[0]?.id;
      // Старую часть ленты бережём, только если между ней и свежей нет дыры
      const joint = old && first && old.messages.some((m) => !older(m.id, first));
      return { ...old, ...r, emojis: r.emojis || old?.emojis, messages: joint ? [...old.messages.filter((m) => older(m.id, first)), ...r.messages] : r.messages, more: joint && older(old.messages[0].id, first) ? old.more : r.more };
    });
  };
  const load = async () => {
    const k = mind.current;
    // Ссылки на картинки Discord живут около суток, поэтому полный набор берём заново раз в полдня
    const tag = Date.now() - k.full < 12 * 3600e3 ? k.tag : null;
    const r = await store.chat({ action: 'feed', chat: chat.id, tag });
    if (!alive.current) return;
    setError('');
    const seen = read.current, now = Date.now();
    seen.gap = now - seen.at; seen.at = now; seen.loads += 1;
    if (r.same) return;
    if (!tag) k.full = Date.now();
    k.tag = r.tag;
    accept(r);
  };
  useEffect(() => {
    let timer;
    const tick = async () => {
      clearTimeout(timer);
      if (!document.hidden) { try { await load(); } catch (e) { if (alive.current) setError(e.message); } }
      if (!alive.current) return;
      // Идёт разговор: проверяем часто. Тишина: реже, чтобы не жечь бесплатный лимит
      const quiet = Date.now() - mind.current.changed;
      clearTimeout(timer);
      timer = setTimeout(tick, document.hidden ? 60_000 : quiet < 120_000 ? 5_000 : quiet < 900_000 ? 15_000 : 30_000);
    };
    const back = () => { if (!document.hidden) tick(); };
    tick();
    document.addEventListener('visibilitychange', back);
    return () => { alive.current = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, []);

  // Запоминаем последние сообщения, длинную историю не копим
  useEffect(() => { if (d) store.rooms.set(chat.id, { d: { ...d, messages: d.messages.slice(-60), more: d.more || d.messages.length > 60 }, tag: mind.current.tag, full: mind.current.full }); }, [d]);

  const loadOld = async () => {
    if (loadingOld.current || !d?.more || !d.messages.length) return;
    loadingOld.current = true;
    try {
      const r = await store.chat({ action: 'feed', chat: chat.id, before: d.messages[0].id });
      if (!alive.current) return;
      hold.current = box.current.scrollHeight - box.current.scrollTop;
      setD((old) => ({ ...old, more: r.more, messages: [...r.messages.filter((m) => older(m.id, old.messages[0].id)), ...old.messages] }));
    } catch (e) { toast(e.message, { error: true }); }
    loadingOld.current = false;
  };
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const r = read.current, fresh = r.mark && d.messages.find((m) => older(r.mark, m.id) && m.author.id !== st.me.discord_id);
    if (fresh && fresh.id !== line && (!line || r.seen || older(fresh.id, line))) {
      clearTimeout(r.timer);
      r.seen = false;
      r.live = r.loads > 1 && r.gap < 45_000 && watching();
      return setLine(fresh.id);
    }
    if (hold.current != null) { b.scrollTop = b.scrollHeight - hold.current; hold.current = null; } else if (stick.current) {
      b.scrollTop = b.scrollHeight;
      // Непрочитанного больше экрана: останавливаемся на линии, а не проскакиваем в самый низ
      const el = line && !r.seen && b.querySelector('.dc-new'), up = el ? el.getBoundingClientRect().top - b.getBoundingClientRect().top - 40 : 0;
      if (up < 0) { b.scrollTop += up; stick.current = false; setBelow(true); setNews(true); }
    }
    look();
  }, [d, pending, line]);
  // Поле ввода растёт, окно меняется: низ ленты остаётся на месте
  useEffect(() => {
    if (!box.current) return undefined;
    const o = new ResizeObserver(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; });
    o.observe(box.current);
    return () => o.disconnect();
  }, [!!d]);
  const onScroll = (e) => {
    const b = e.currentTarget;
    stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
    if (below === stick.current) setBelow(!stick.current);
    if (stick.current && news) setNews(false);
    if (stick.current) look();
    if (b.scrollTop < 400) loadOld();
  };
  const toBottom = () => { stick.current = true; setNews(false); setBelow(false); box.current.scrollTop = box.current.scrollHeight; };

  const roles = useMemo(() => new Map(st.discord_roles.map((r) => [r.id, r])), [st.discord_roles]);
  const members = useMemo(() => new Map(st.discord_members.map((m) => [m.id, { ...m, name: m.nick }])), [st.discord_members]);
  const colors = useMemo(() => {
    const byRank = [...st.discord_roles].filter((r) => r.color).sort((a, b) => b.position - a.position);
    return new Map(st.discord_members.map((m) => [m.id, byRank.find((r) => m.roles.includes(r.id))?.color]));
  }, [st.discord_roles, st.discord_members]);
  const people = useMemo(() => st.discord_members.filter((m) => m.roles.some((r) => d?.roles?.includes(r))), [st.discord_members, d?.roles?.join()]);

  const person = (id) => members.get(id);
  const ctxOf = (m) => ({
    open: openMember, role: (id) => roles.get(id), channel: () => null,
    person: (id) => (members.has(id) ? { name: members.get(id).nick, known: true } : { name: m.mentions?.[id] || 'участник', known: false }),
  });
  const onJump = (id) => {
    const el = document.getElementById(`m-${id}`);
    if (!el) return toast('Это сообщение старше загруженных. Прокрути ленту вверх');
    stick.current = false;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.add('found');
    setTimeout(() => el.classList.remove('found'), 1600);
  };
  const onDelete = (id) => attempt(async () => {
    await store.chat({ action: 'delete', chat: chat.id, message: id });
    setD((old) => ({ ...old, messages: old.messages.filter((m) => m.id !== id) }));
    mind.current.tag = null;
  });
  const onSend = async ({ text, images, reply: to }) => {
    const wait = { id: crypto.randomUUID(), text, images };
    stick.current = true;
    setPending((p) => [...p, wait]);
    const form = new FormData();
    form.append('action', 'send');
    form.append('chat', chat.id);
    form.append('text', text);
    if (to) form.append('reply', to.id);
    images.forEach((p, i) => form.append('file', p.blob, `${i + 1}.${p.ext}`));
    let r = null;
    try { r = await store.chat(form); } catch (e) { toast(e.message, { error: true }); }
    if (!alive.current) return !!r;
    setPending((p) => p.filter((x) => x.id !== wait.id));
    if (!r) return false;
    images.forEach((p) => URL.revokeObjectURL(p.url));
    mind.current.changed = Date.now();
    mind.current.last = r.message.id;
    read.current.mark = r.message.id;
    saveRead(st.me.id, chat.id, r.message.id);
    setLine(null);
    setD((old) => (old.messages.some((m) => m.id === r.message.id) ? old : { ...old, messages: [...old.messages, r.message] }));
    return true;
  };

  const room = d && { ctxOf, colorOf: (id, given) => colors.get(id) || given || undefined, person, can: d.can, link: d.link, myId: st.me.discord_id, openMember, onReply: (m, name) => setReply({ id: m.id, name }), onJump, onDelete };
  let last = null;
  const blank = d && !d.messages.length;
  return html`<div class="dc-main">
    <header class="dc-bar">
      <button type="button" class="icon-btn dc-burger" aria-label="Каналы" aria-expanded=${pane === 'channels'} onClick=${() => setPane(pane === 'channels' ? null : 'channels')}><${Ic} n="menu" size=${22} /></button>
      <${Ic} n="hash" size=${22} /><h1>${chat.name}</h1>${d?.topic && html`<p class=${saved ? '' : 'dc-fresh'} title=${d.topic}>${flat(d.topic, ctxOf({}))}</p>`}
      ${st.discord_members.length > 0 && html`<button type="button" class="icon-btn dc-who" title="Участники" aria-label="Участники" aria-pressed=${pane === 'people'} onClick=${() => setPane('people')}><${Ic} n="people" size=${22} /></button>`}</header>
    <div class="dc-cols"><div class="dc-center">
      ${error && html`<p class="notice dc-error">${error}</p>`}
      ${!d ? !error && html`<${Skeleton} />`
        : d.no_content ? html`<p class="notice dc-error">${isOwner ? INTENT : 'Чат ещё настраивается. Загляни позже.'}</p>`
        : html`<div class=${`dc-roll ${saved ? '' : 'dc-fresh'}`}><div class="dc-feed" ref=${box} tabindex="0" aria-label="Сообщения" onScroll=${onScroll}>
          <div class="dc-list">
          ${d.more ? html`<p class="muted dc-old">Загружаю старые сообщения…</p>` : html`<div class="dc-start"><${Ic} n="hash" size=${40} /><h2>${blank ? 'Здесь пока тихо' : `Начало канала ${chat.name}`}</h2></div>`}
          ${d.messages.map((m) => {
            const day = !last || dayKey(last.at) !== dayKey(m.at);
            const joined = !day && !m.reply && PLAIN.has(m.type) && PLAIN.has(last.type) && (last.author.id || last.author.name) === (m.author.id || m.author.name) && new Date(m.at) - new Date(last.at) < 7 * 60_000;
            last = m;
            return html`${day && html`<p class="dc-day" key=${`d${m.id}`}><span>${dayName(m.at)}</span></p>`}${line === m.id && html`<p class="dc-new" key="new" role="separator"><span>Новые</span></p>`}<${Message} key=${m.id} m=${m} joined=${joined} room=${room} active=${active === m.id} onTap=${(id) => setActive(active === id ? null : id)} />`;
          })}
          ${pending.map((p) => html`<article class="dc-msg pending" key=${p.id}><span class="dc-face"><${Avatar} src=${st.me.avatar_url} name=${st.me.display_name} /></span>
            <div class="dc-body"><p class="dc-head"><span class="dc-name">${person(st.me.discord_id)?.name || st.me.display_name}</span><time>отправляю…</time></p><${Rich} text=${p.text} ctx=${ctxOf({})} />
              ${p.images.length > 0 && html`<div class=${`pics pics-${Math.min(p.images.length, 4)}`}>${p.images.map((x) => html`<span class="pic-cell" key=${x.id}><span class="pic"><img src=${x.url} alt="" /></span></span>`)}</div>`}</div></article>`)}
          </div></div>
          ${below && html`<button type="button" class=${`dc-down ${news ? 'btn-main' : ''} btn`} onClick=${toBottom}>${news ? 'Новые сообщения' : 'К последним'}<${Ic} n="down" size=${18} /></button>`}</div>
          <${Composer} chat=${chat} can=${d.can} emojis=${d.emojis} people=${people} reply=${reply} clearReply=${() => setReply(null)} onSend=${onSend} isAdmin=${isAdmin} />`}
    </div>
    ${st.tier !== 'recruit' && st.tier !== 'reserve' && html`<${People} fresh=${!saved} people=${people} roles=${roles} colors=${colors} openMember=${openMember} />`}</div></div>`;
}

const CROWD = 200;
function People({ fresh, people, roles, colors, openMember }) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const m of people) {
      const top = m.roles.map((r) => roles.get(r)).filter(Boolean).sort((a, b) => b.position - a.position)[0];
      map.set(top, [...(map.get(top) || []), m]);
    }
    return [...map].sort((a, b) => (b[0]?.position ?? -1) - (a[0]?.position ?? -1));
  }, [people, roles]);
  let room = CROWD;
  return html`<aside class="dc-people" aria-label="Участники канала"><div class=${fresh ? 'dc-fresh' : ''} key=${groups.length > 0}>${groups.map(([role, list]) => {
    const part = list.slice(0, Math.max(0, room));
    room -= part.length;
    return part.length > 0 && html`<h2 key=${role?.id || 'none'}>${role?.name || 'Без роли'}, ${list.length}</h2>
      <ul>${part.sort((a, b) => a.nick.localeCompare(b.nick, 'ru')).map((m) => html`<li key=${m.id}><button type="button" onClick=${() => openMember(m.id)}><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} /><span style=${{ color: colors.get(m.id) }}>${m.nick}</span></button></li>`)}</ul>`;
  })}${people.length > CROWD && html`<p class="muted">И ещё ${people.length - CROWD}</p>`}</div></aside>`;
}

/* ---------- Кто в голосовых ---------- */
export function useVoice(on) {
  const [v, setV] = useState({ channels: null, guild: null, failed: false });
  useEffect(() => {
    if (!on) return undefined;
    let timer, alive = true, woke = 0, fails = 0, good = 0;
    const tick = async () => {
      clearTimeout(timer);
      let wait = 5_000;
      if (!document.hidden) {
        try {
          const r = await store.voiceNow();
          if (!alive) return;
          if (r.live) { fails = 0; good = Date.now(); setV({ channels: r.channels, guild: r.guild, failed: false }); }
          else {
            // Бот подключается к Discord, только пока кто-то смотрит. Будим его и сразу спрашиваем снова
            if (Date.now() - good > 90_000) setV((o) => (o.channels ? { ...o, channels: null } : o));
            if (Date.now() - woke > 12_000) { woke = Date.now(); await store.voiceWake(); wait = 300; }
          }
        } catch {
          fails += 1;
          wait = Math.min(60_000, 5_000 * fails);
          if (alive && fails > 2) setV((o) => ({ ...o, channels: null, failed: true }));
        }
      }
      if (alive) { clearTimeout(timer); timer = setTimeout(tick, wait); }
    };
    const back = () => { if (!document.hidden) tick(); };
    tick();
    document.addEventListener('visibilitychange', back);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [on]);
  return v;
}

function Voice({ st, openMember }) {
  const { channels, guild, failed } = useVoice(true);
  const known = useMemo(() => new Map(st.discord_members.map((m) => [m.id, m])), [st.discord_members]);
  const busy = (channels || []).filter((c) => c.people.length), empty = (channels || []).filter((c) => !c.people.length);
  const name = (c) => html`<a class="dc-room" href=${`https://discord.com/channels/${guild}/${c.id}`} target="_blank" rel="noopener noreferrer" title="Открыть в Discord"><${Ic} n="voice" /><span>${c.name}</span>${c.people.length > 0 && html`<b>${c.people.length}</b>`}</a>`;
  const nick = (p) => known.get(p.id)?.nick || p.name || 'Участник';
  return html`<section class="dc-voice" aria-label="Голосовые каналы"><h2>Голосовые каналы</h2>
    ${!channels ? html`<p>${failed ? 'Не удалось узнать, кто в голосовых' : 'Узнаю, кто там…'}</p>` : !busy.length && html`<p>Сейчас никого</p>`}
    ${busy.map((c) => html`<div key=${c.id}>${name(c)}<ul>${[...c.people].sort((a, b) => nick(a).localeCompare(nick(b), 'ru')).map((p) => { const m = known.get(p.id); return html`<li key=${p.id}><button type="button" disabled=${!m} onClick=${() => openMember(p.id)}><${Avatar} src=${m?.avatar_url} name=${nick(p)} key=${m?.avatar_url} /><span>${nick(p)}</span>
      ${p.live && html`<em>Стрим</em>`}${p.cam && html`<em>Камера</em>`}${p.mute && html`<i title="Микрофон выключен"><${Ic} n="mute" size=${16} /></i>`}${p.deaf && html`<i title="Звук выключен"><${Ic} n="deaf" size=${16} /></i>`}</button></li>`; })}</ul></div>`)}
    ${empty.length > 0 && html`<details><summary>Пустые каналы, ${empty.length}</summary>${empty.map((c) => html`<div key=${c.id}>${name(c)}</div>`)}</details>`}
  </section>`;
}

/* ---------- Оболочка: каналы слева, лента, участники справа ---------- */
const SHOW = 'spqr-chat-people';
export function ChatApp({ st, id, isOwner, isAdmin, openMember }) {
  const guest = st.phase !== 'ready';
  const [pane, setPane] = useState(null);
  const [showPeople, setPeople] = useState(() => { try { return localStorage.getItem(SHOW) !== '0'; } catch { return true; } });
  const people = showPeople && !guest;
  const chats = st.myChats;
  const current = chats.find((c) => c.id === id) || chats.find((c) => !c.tab) || chats[0];
  useEffect(() => { setPane(null); }, [current?.id]);
  if (!current) return html`<section><${PageHead} title="Discord" nav=${guest ? null : [['discord/chat', 'Чат'], ['discord/members', 'Участники']]} current="discord/chat" /><div class="empty"><p>${isOwner ? 'Чаты ещё не выбраны, или у тебя нет ни одной из ролей, которым они открыты.' : 'Для твоих ролей в Discord открытых чатов нет.'}</p>
    ${isOwner && html`<a class="btn btn-main" href="#/settings/chats">Настроить чаты</a>`}</div></section>`;
  const setAny = (next) => {
    // На широком экране список участников просто прячется, на телефоне выезжает поверх
    if (next === 'people' && innerWidth > 1180) { setPeople(!people); try { localStorage.setItem(SHOW, people ? '0' : '1'); } catch { /* не запомним */ } } else setPane(next);
  };
  return html`<div class=${`dc ${people ? 'with-people' : ''}`} data-pane=${pane}>
    ${pane && html`<button type="button" class="dc-shade" aria-label="Закрыть" onClick=${() => setPane(null)}></button>`}
    <nav class="dc-side" aria-label="Каналы"><strong class="dc-guild">${st.settings?.discord_guild_name || st.guild || 'Discord'}</strong>
      <div class="dc-channels"><h2>Текстовые каналы</h2>${chats.map((c) => html`<a key=${c.id} href=${c.tab || guest ? `#/chat/${c.id}` : `#/discord/chat/${c.id}`} aria-current=${c.id === current.id ? 'page' : null} onClick=${() => setPane(null)}><${Ic} n="hash" />${c.name}</a>`)}
        ${!guest && html`<${Voice} st=${st} openMember=${openMember} />`}
        ${!guest && html`<h2>Сервер</h2><a href="#/discord/members"><${Ic} n="people" />Все участники</a>`}
        ${isAdmin && html`<a href="#/discord/recruits"><${Ic} n="people" />Список рекрутов</a><a href="#/discord/reserve"><${Ic} n="people" />Список резерва</a>`}
        ${guest && st.links?.tg_reserve && html`<h2>Telegram</h2><a href=${st.links.tg_reserve} target="_blank" rel="noopener noreferrer"><${Ic} n="send" />Чат резерва</a>`}
        ${st.links?.tg_clan && html`<a href=${st.links.tg_clan} target="_blank" rel="noopener noreferrer"><${Ic} n="send" />Чат в Telegram</a>`}
        ${st.links?.tg_senate && html`<a href=${st.links.tg_senate} target="_blank" rel="noopener noreferrer"><${Ic} n="send" />Сенат в Telegram</a>`}
        ${isOwner && html`<a href="#/settings/chats"><${Ic} n="gear" />Настроить каналы</a>`}</div>
      <a class="dc-me" href="#/me"><${Avatar} src=${st.me.avatar_url} name=${st.me.display_name} key=${st.me.avatar_url} /><span>${st.me.display_name}</span></a></nav>
    <${Room} key=${current.id} st=${st} chat=${current} isOwner=${isOwner} isAdmin=${isAdmin} openMember=${openMember} pane=${people && innerWidth > 1180 ? 'people' : pane} setPane=${setAny} />
  </div>`;
}

/* Настройка: какой канал и каким ролям показывать */
export function ChatSettings({ st }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { store.chat({ action: 'channels' }).then(setInfo, (e) => setError(e.message)); }, []);
  const roles = [...st.discord_roles].sort((a, b) => b.position - a.position);
  const roleOf = new Map(roles.map((r) => [r.id, r]));
  const ranked = new Set(st.ranks.map((r) => r.discord_role_id));
  const channelOf = new Map((info?.channels || []).map((c) => [c.id, c]));
  const used = new Set(st.chats.map((c) => c.channel_id));
  const groups = new Map();
  for (const c of info?.channels || []) if (!used.has(c.id)) groups.set(c.group || 'Без раздела', [...(groups.get(c.group || 'Без раздела') || []), c]);
  const save = (c, patch) => attempt(() => store.update('chats', { id: c.id }, patch), 'Сохранено');
  const add = (id) => attempt(() => store.insert('chats', { channel_id: id, name: channelOf.get(id).name.slice(0, 60), role_ids: [], sort: st.chats.length }), 'Чат добавлен. Теперь выбери, каким ролям он виден');
  return html`<div class="block">
    <p class="muted">Чат видит тот, у кого в Discord есть одна из выбранных ролей. Это относится и к тебе.</p>
    ${error && html`<p class="notice">${error}</p>`}
    ${info?.channels.some((c) => used.has(c.id) && c.writable === false) && html`<${ChannelRights} channel=${info.channels.find((c) => used.has(c.id) && c.writable === false).name} />`}
    ${info && !info.content_on && html`<p class="notice">${INTENT}</p>`}
    <ul class="cards">${st.chats.map((c) => {
      const ch = channelOf.get(c.channel_id);
      return html`<li class="chat-row panel" key=${c.id}>
        <label class="field"><span>Название на сайте</span><input maxlength="60" value=${c.name} onChange=${(e) => { const v = e.target.value.trim(); if (v && v !== c.name) save(c, { name: v }); else e.target.value = c.name; }} /></label>
        <p class="muted">${!info ? '' : ch ? `Канал в Discord: ${ch.name}` : 'Канала больше нет в Discord'}${ch && !ch.readable ? html`. <span class="gone">Боту закрыт этот канал: дай ему права «Просматривать канал» и «Читать историю сообщений»</span>` : ''}${ch && ch.readable && ch.writable === false ? html`. <span class="gone">Писать с сайта пока нельзя: в правах этого канала боту закрыто «Управлять вебхуками»</span>` : ''}</p>
        <div class="chips">${c.role_ids.map((r) => html`<span class="chip" key=${r} style=${{ '--rank': roleOf.get(r)?.color || '#ab9c8b' }}>${roleOf.get(r)?.name || 'Удалённая роль'}${ch?.sees && ranked.has(r) && !ch.sees.includes(r) ? ' (в Discord канал закрыт)' : ''}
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
