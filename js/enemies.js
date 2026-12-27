import { html, useState } from '../vendor/preact-htm.js';
import { store, attempt, toast, Dialog, Busy, Confirm, Avatar, Search, copy } from './ui.js';
import { parseSteam, playerName, playerAvatar, matchPlayer, fmtDay } from './logic.js';

const low = (s) => (s || '').toLowerCase();
const steamUrl = (id) => `https://steamcommunity.com/profiles/${id}`;
const discordUrl = (id) => `https://discord.com/users/${id}`;

const Links = ({ e }) => html`<span class="enemy-links">
  ${e.steam_id && html`<a href=${steamUrl(e.steam_id)} target="_blank" rel="noopener noreferrer">Steam</a>`}
  ${e.discord_id && html`<a href=${discordUrl(e.discord_id)} target="_blank" rel="noopener noreferrer">Discord</a>`}</span>`;

const nicks = (e) => [...new Set([e.steam_name, e.discord_name].filter((n) => n && n !== e.name))].join(', ');

export function EnemiesPage({ st, isAdmin, isOwner, openBan }) {
  const [q, setQ] = useState('');
  const [card, setCard] = useState(null);
  const t = low(q.trim());
  const id = parseSteam(q)?.id;
  const shown = [...st.blacklist].sort((a, b) => b.banned_at.localeCompare(a.banned_at))
    .filter((e) => !t || (id ? e.steam_id === id : [e.name, e.steam_name, e.discord_name, e.reason, e.steam_id, e.discord_id].some((x) => low(x).includes(t))));
  const current = st.blacklist.find((e) => e.id === card);
  return html`<section>
    <header class="page-head"><h1>Враги народа</h1><span class="head-count">${st.blacklist.length}</span>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-main" onClick=${() => openBan({})}>Объявить врагом</button></div>`}</header>
    <p class="lead">Исключены навсегда. База клана для них закрыта, записи остаются и после вайпа.</p>
    ${st.blacklist.length > 0 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник, SteamID или причина" /></div>`}
    ${!st.blacklist.length ? html`<div class="empty"><p>${isAdmin ? 'Список пуст. Врагом можно объявить игрока, участника Discord или любой профиль Steam.' : 'Список пуст.'}</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск.</p>`
      : html`<ul class="rows people">${shown.map((e) => html`<li class="row enemy" key=${e.id}>
          <button class="who" title="Открыть запись" onClick=${() => setCard(e.id)}><${Avatar} src=${e.avatar_url} name=${e.name} key=${e.avatar_url} />
            <span class="who-text"><span class="who-name">${e.name}</span><span class="who-sub">${nicks(e)}</span></span></button>
          <span class="enemy-reason">${e.reason || html`<span class="muted">Причина не указана</span>`}</span>
          <${Links} e=${e} /><span class="muted enemy-date">${fmtDay(e.banned_at)}</span></li>`)}</ul>`}
    ${current && html`<${EnemyCard} key=${current.id} e=${current} isAdmin=${isAdmin} isOwner=${isOwner} onClose=${() => setCard(null)} />`}
  </section>`;
}

function EnemyCard({ e, isAdmin, isOwner, onClose }) {
  const [name, setName] = useState(e.name);
  const [reason, setReason] = useState(e.reason);
  const save = async () => {
    if (!name.trim()) return toast('Впиши имя', { error: true });
    if (await attempt(() => store.update('blacklist', { id: e.id }, { name: name.trim(), reason: reason.trim() }), 'Запись сохранена')) onClose();
  };
  return html`<${Dialog} title=${e.name} onClose=${onClose} wide>
    <div class="card-top"><${Avatar} src=${e.avatar_url} name=${e.name} />
      <dl class="facts">
        ${e.steam_name && html`<div><dt>Ник в Steam</dt><dd>${e.steam_name}</dd></div>`}
        ${e.discord_name && html`<div><dt>Ник в Discord</dt><dd>${e.discord_name}</dd></div>`}
        ${e.steam_id && html`<div><dt>SteamID</dt><dd><button class="steamid" title="Скопировать" onClick=${() => copy(e.steam_id)}>${e.steam_id}</button></dd></div>`}
        ${e.discord_id && html`<div><dt>ID в Discord</dt><dd><button class="steamid" title="Скопировать" onClick=${() => copy(e.discord_id, 'ID скопирован')}>${e.discord_id}</button></dd></div>`}
        <div><dt>Исключён</dt><dd>${fmtDay(e.banned_at)}${e.banned_by ? `, внёс ${e.banned_by}` : ''}</dd></div>
        ${!isAdmin && html`<div><dt>Причина</dt><dd class="note">${e.reason || 'Не указана'}</dd></div>`}
      </dl></div>
    <p class="card-links"><${Links} e=${e} /></p>
    ${isAdmin && html`<div class="card-form">
      <label class="field field-full"><span>Имя в списке</span><input maxlength="80" value=${name} onInput=${(x) => setName(x.target.value)} /></label>
      <label class="field field-full"><span>За что исключён</span><textarea rows="5" maxlength="2000" value=${reason} onInput=${(x) => setReason(x.target.value)}></textarea></label></div>
      <div class="actions"><div class="actions-left">${isOwner && html`<${Confirm} ask="Убрать из врагов" sure="Точно убрать из врагов" onYes=${async () => { if (await attempt(() => store.remove('blacklist', { id: e.id }), 'Убран из врагов. Карточку игрока можно добавить заново')) onClose(); }} />`}</div>
        <${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div>`}
  </${Dialog}>`;
}

// target: кого объявляем. Пустой объект значит, что человека ещё нужно выбрать
export function BanDialog({ st, target, onClose }) {
  const [who, setWho] = useState(target.name ? target : null);
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const parsed = parseSteam(q);
  const direct = parsed?.id || parsed?.name;
  const t = low(q.trim());
  const linked = new Set(st.players.map((p) => p.discord_id).filter(Boolean));
  const found = !t ? [] : [
    ...st.players.filter((p) => p.side === 'clan' && matchPlayer(p, q)).map((p) => ({ steam_id: p.steam_id, discord_id: p.discord_id, name: playerName(p), avatar: playerAvatar(p), sub: 'Игрок' })),
    ...st.discord_members.filter((m) => !linked.has(m.id) && (low(m.nick).includes(t) || low(m.username).includes(t))).map((m) => ({ discord_id: m.id, name: m.nick, avatar: m.avatar_url, sub: `Discord, ${m.username}` })),
  ];
  const pickSteam = () => attempt(async () => {
    const id = parsed.id || (await store.resolveNames([parsed.name]))[parsed.name];
    if (!id) throw new Error('Steam не знает такого профиля');
    const p = st.players.find((x) => x.steam_id === id);
    setWho({ steam_id: id, discord_id: p?.discord_id, name: p ? playerName(p) : parsed.name || '', avatar: p && playerAvatar(p), typed: !p });
  });
  const save = async () => {
    if (!who.name.trim()) return toast('Впиши имя', { error: true });
    if (await attempt(() => store.ban(who, reason.trim()), `${who.name}: объявлен врагом народа`)) onClose(true);
  };
  return html`<${Dialog} title="Объявить врагом народа" onClose=${() => onClose()}>
    ${!who ? html`<label class="field"><span>Кого</span><${Search} value=${q} onInput=${setQ} label="Ник, SteamID или ссылка на Steam" autofocus /></label>
      ${direct ? html`<${Busy} class="btn btn-main" onClick=${pickSteam}>Выбрать этот профиль Steam</${Busy}>`
        : html`<ul class="picker-rows ban-list">${found.slice(0, 30).map((x) => html`<li key=${x.steam_id || x.discord_id}><button class="pick" onClick=${() => setWho(x)}>
            <${Avatar} src=${x.avatar} name=${x.name} /><span class="who-text"><span class="who-name">${x.name}</span><span class="who-sub">${x.sub}</span></span><span class="pick-action">Выбрать</span></button></li>`)}</ul>
          ${t && !found.length && html`<p class="muted">Никого не нашлось. Можно вставить ссылку на профиль Steam.</p>`}`}`
    : html`
      ${who.typed ? html`<label class="field"><span>Имя в списке</span><input maxlength="80" autofocus value=${who.name} onInput=${(e) => setWho({ ...who, name: e.target.value })} /></label>`
        : html`<div class="who who-static"><${Avatar} src=${who.avatar} name=${who.name} /><span class="who-text"><span class="who-name">${who.name}</span><span class="who-sub">${who.steam_id || who.discord_id}</span></span></div>`}
      <label class="field"><span>За что</span><textarea rows="5" maxlength="2000" autofocus=${!who.typed} value=${reason} onInput=${(e) => setReason(e.target.value)}></textarea></label>
      <p class="muted">Доступ к сайту закроется, карточка игрока и его авторизации удалятся. На сервере Discord ничего не изменится.</p>
      <div class="actions"><button class="btn" onClick=${() => onClose()}>Отмена</button><${Busy} class="btn btn-danger" onClick=${save}>Объявить врагом</${Busy}></div>`}
  </${Dialog}>`;
}
