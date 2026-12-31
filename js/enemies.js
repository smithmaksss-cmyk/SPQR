import { html, useState } from '../vendor/preact-htm.js';
import { store, attempt, toast, PageHead, Dialog, Busy, Confirm, Avatar, Search, CopyId, Hit, ic } from './ui.js';
import { BanRights } from './status.js';
import { parseSteam, parseBattlemetrics, playerName, playerAvatar, matchPerson, roster, fmtFull, seek, snippet, people } from './logic.js';

const low = (s) => (s || '').toLowerCase();
const steamUrl = (id) => `https://steamcommunity.com/profiles/${id}`;
const discordUrl = (id) => `https://discord.com/users/${id}`;
const bmUrl = (id) => `https://www.battlemetrics.com/players/${id}`;
const Out = ({ href, children }) => html`<a href=${href} target="_blank" rel="noopener noreferrer">${children}</a>`;

export const Links = ({ e }) => html`<span class="enemy-links">
  ${e.steam_id && html`<${Out} href=${steamUrl(e.steam_id)}>Steam</${Out}>`}
  ${e.bm_id && html`<${Out} href=${bmUrl(e.bm_id)}>BattleMetrics</${Out}>`}
  ${e.discord_id && html`<${Out} href=${discordUrl(e.discord_id)}>Discord</${Out}>`}</span>`;

export const KINDS = [['enemy', 'Враги', 'Враг народа'], ['cheat', 'Читеры', 'Читер'], ['doubt', 'Подозрения', 'Подозрение']];
const kindTag = (e) => e.kind && e.kind !== 'enemy' && html`<span class=${`tag ${e.kind === 'cheat' ? 'tag-red' : 'tag-doubt'}`}>${KINDS.find(([k]) => k === e.kind)?.[2]}</span>`;
export const also = (e) => [...new Set([e.steam_name, e.discord_name, ...(e.nicks || [])].filter((n) => n && n !== e.name))];
export const idsOf = (e) => [e, ...e.accounts].flatMap((a) => [a.steam_id, a.bm_id]).filter(Boolean);
const parts = (e) => [e.name, ...also(e), KINDS.find(([k]) => k === e.kind)?.[2], e.reason, e.discord_id, ...idsOf(e), e.banned_by, fmtFull(e.banned_at)];

/* Под именем: совпавшие ники и номера вперёд, иначе первые несколько */
export function Nicks({ e, words, by, extra }) {
  const all = also(e), hit = words.on ? [...all, e.discord_id, ...idsOf(e), by && `внёс ${by}`].filter((x) => x && words.touches(x)) : [];
  const show = [...new Set([...hit, ...all])].slice(0, Math.max(3, hit.length)), left = all.filter((x) => !show.includes(x)).length;
  return html`<${Hit} text=${[`${show.join(', ')}${left > 0 ? ` и ещё ${left}` : ''}`, extra].filter(Boolean).join(', ')} words=${words} />`;
}
export const NickList = ({ e, words }) => also(e).length > 0 && html`<section class="alts"><h3>Другие ники</h3><p class="chips">${also(e).map((n) => html`<span class="chip known-nick" key=${n}><${Hit} text=${n} words=${words} /></span>`)}</p></section>`;

export function EnemiesPage({ st, isAdmin, isOwner, openBan }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [card, setCard] = useState(null);
  const [fresh, setFresh] = useState(0);
  // На телефоне форма длиннее списка, поэтому открываем её по кнопке
  const [adding, setAdding] = useState(() => !matchMedia('(max-width: 1180px)').matches);
  const words = seek(q), shown = [...st.blacklist].sort((a, b) => b.banned_at.localeCompare(a.banned_at)).filter((e) => (!kind || e.kind === kind) && words.fits(parts(e)));
  const kinds = KINDS.map(([k, label]) => [k, label, st.blacklist.filter((e) => e.kind === k).length]).filter((x) => x[2]);
  const current = st.blacklist.find((e) => e.id === card);
  return html`<section>
    <${PageHead} title="Враги народа" count=${st.blacklist.length} lead="Кидалы, воры паролей, читеры и те, кого подозреваем. Доступ на сайт для них закрыт. Этот список видят только админы сайта." />
    <div class=${isAdmin ? 'with-side' : ''}>
    ${isAdmin && !adding && html`<button type="button" class="btn btn-main enemy-add" onClick=${() => setAdding(true)}>Новая карточка</button>`}
    ${isAdmin && adding && html`<div class="panel enemy-new"><h2>Новая карточка</h2>
      <${EnemyForm} key=${fresh} label="Добавить врага" onSave=${async (e) => { if (await attempt(() => store.saveEnemy(e), `${e.name}: объявлен врагом народа`)) setFresh(fresh + 1); }}
        aside=${html`<button type="button" class="act" onClick=${() => openBan({})}>${ic('players')}Выбрать из игроков или Discord</button>`} /></div>`}
    <div class="side-main">${st.blacklist.length > 0 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник, слово из заметки, номер, дата" />
      ${kinds.length > 1 && html`<div class="segments" role="group" aria-label="Какие записи">${[['', 'Все', st.blacklist.length], ...kinds].map(([k, label, n]) => html`<button type="button" key=${k} aria-pressed=${kind === k} onClick=${() => setKind(k)}>${label} ${n}</button>`)}</div>`}${words.on && shown.length > 0 && html`<p class="muted" role="status">Нашлось: ${people(shown.length)}</p>`}</div>`}
    ${!st.blacklist.length ? html`<div class="empty"><p>Список пуст.</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Попробуй часть слова или номера.</p>`
      : html`<div class="panel list-panel"><ul class="rows people enemies">${shown.map((e) => html`<li class="row enemy" key=${e.id}>
          <button class="who" title="Открыть карточку" onClick=${() => setCard(e.id)}><${Avatar} src=${e.avatar_url} name=${e.name} key=${e.avatar_url} />
            <span class="who-text"><span class="who-name"><${Hit} text=${e.name} words=${words} />${kindTag(e)}</span><span class="who-sub"><${Nicks} e=${e} words=${words} by=${e.banned_by} extra=${e.accounts.length > 0 && `ещё аккаунтов:\u00a0${e.accounts.length}`} /></span></span></button>
          <span class="enemy-reason">${e.reason ? html`<${Hit} text=${snippet(e.reason, words)} words=${words} links />` : html`<span class="muted">Без заметок</span>`}</span>
          <${Links} e=${e} /><span class="muted enemy-date"><${Hit} text=${fmtFull(e.banned_at)} words=${words} /></span></li>`)}</ul></div>`}</div></div>
    ${current && html`<${EnemyCard} key=${current.id} e=${current} words=${words} isAdmin=${isAdmin} isOwner=${isOwner} onClose=${() => setCard(null)} />`}
  </section>`;
}

const blank = () => ({ key: crypto.randomUUID(), steam: '', bm: '' });

// Одна форма для новой карточки и для правки. Обязателен только ник
export function EnemyForm({ e, label, onSave, onCancel, aside, kinds = true }) {
  const [name, setName] = useState(e?.name || '');
  const [notes, setNotes] = useState(e?.reason || '');
  const [others, setOthers] = useState((e?.nicks || []).join('\n'));
  const [kind, setKind] = useState(e?.kind || 'enemy');
  const [list, setList] = useState(() => [e, ...(e?.accounts || [])].map((a) => ({ ...blank(), steam: a?.steam_id ? steamUrl(a.steam_id) : '', bm: a?.bm_id ? bmUrl(a.bm_id) : '' })));
  const edit = (key, patch) => setList(list.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  const save = () => attempt(async () => {
    if (!name.trim()) throw new Error('Впиши ник');
    const parsed = list.map((a) => ({ s: parseSteam(a.steam), b: parseBattlemetrics(a.bm) }));
    if (parsed.some((a) => a.s?.bad)) throw new Error('Ссылка на Steam: steamcommunity.com/id/… или steamcommunity.com/profiles/…');
    if (parsed.some((a) => a.b.bad)) throw new Error('Ссылка на BattleMetrics: battlemetrics.com/players/123456');
    // Короткие ссылки Steam превращаем в постоянный номер: имя в ссылке человек может сменить
    const short = [...new Set(parsed.map((a) => a.s?.name).filter(Boolean))];
    const found = short.length ? await store.resolveNames(short) : {};
    const lost = short.find((n) => !found[n]);
    if (lost) throw new Error(`Steam не знает профиля ${lost}`);
    const [main, ...rest] = parsed.map((a) => ({ steam_id: a.s?.id || found[a.s?.name] || null, bm_id: a.b.id }));
    const accounts = rest.filter((a) => a.steam_id || a.bm_id).map((a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v)));
    await onSave({ id: e?.id, name: name.trim(), reason: notes.trim(), ...main, accounts, nicks: others.split('\n').map((x) => x.trim()).filter(Boolean), ...(kinds && { kind }) });
  });
  return html`<div class="enemy-form">
    <label class="field field-full"><span>Ник</span><input maxlength="80" value=${name} onInput=${(x) => setName(x.target.value)} /></label>
    <label class="field field-full"><span>Другие ники, каждый с новой строки</span><textarea rows="3" value=${others} onInput=${(x) => setOthers(x.target.value)}></textarea></label>
    ${kinds && html`<div class="field field-full"><span id="kind-label">Кто это</span><div class="segments" role="group" aria-labelledby="kind-label">${KINDS.map(([k,, label]) => html`<button type="button" key=${k} aria-pressed=${kind === k} onClick=${() => setKind(k)}>${label}</button>`)}</div></div>`}
    ${list.map((a, i) => html`<fieldset class="enemy-account" key=${a.key}><legend>${i ? `Дополнительный аккаунт ${i}` : 'Основной аккаунт'}</legend>
      <label class="field"><span>Ссылка на Steam</span><input inputmode="url" placeholder="https://steamcommunity.com/id/…" value=${a.steam} onInput=${(x) => edit(a.key, { steam: x.target.value })} /></label>
      <label class="field"><span>Ссылка на BattleMetrics</span><input inputmode="url" placeholder="https://www.battlemetrics.com/players/…" value=${a.bm} onInput=${(x) => edit(a.key, { bm: x.target.value })} /></label>
      ${i > 0 && html`<button type="button" class="act act-dim" onClick=${() => setList(list.filter((y) => y.key !== a.key))}>${ic('x')}Убрать аккаунт</button>`}</fieldset>`)}
    ${list.length <= 20 && html`<button type="button" class="btn" onClick=${() => setList([...list, blank()])}>Добавить ещё аккаунт</button>`}
    <label class="field field-full"><span>Заметки</span><textarea rows="4" maxlength="10000" value=${notes} onInput=${(x) => setNotes(x.target.value)}></textarea>
      <small>Ссылки в заметках будут нажиматься.</small></label>
    <div class="actions field-full">${aside || html`<button type="button" class="btn" onClick=${onCancel}>Отмена</button>`}<${Busy} class="btn btn-main" onClick=${save}>${label}</${Busy}></div>
  </div>`;
}

function EnemyCard({ e, words, isAdmin, isOwner, onClose }) {
  const [editing, setEditing] = useState(false);
  if (editing) return html`<${Dialog} title=${`Изменить: ${e.name}`} onClose=${() => setEditing(false)} wide>
    <${EnemyForm} e=${e} label="Сохранить" onCancel=${() => setEditing(false)} onSave=${async (x) => { await store.saveEnemy(x); toast('Карточка сохранена'); setEditing(false); }} /></${Dialog}>`;
  return html`<${Dialog} title=${e.name} onClose=${onClose} wide>
    <div class="card-top"><${Avatar} src=${e.avatar_url} name=${e.name} />
      <dl class="facts">
        <div><dt>Кто это</dt><dd>${kindTag(e) || 'Враг народа'}</dd></div>
        ${e.steam_name && html`<div><dt>Ник в Steam</dt><dd>${e.steam_name}</dd></div>`}
        ${e.discord_name && html`<div><dt>Ник в Discord</dt><dd>${e.discord_name}</dd></div>`}
        ${e.steam_id && html`<div><dt>SteamID</dt><dd><${CopyId} id=${e.steam_id} /></dd></div>`}
        ${e.discord_id && html`<div><dt>ID в Discord</dt><dd><${CopyId} id=${e.discord_id} what="ID" /></dd></div>`}
        <div><dt>Добавлен</dt><dd>${fmtFull(e.banned_at)}${e.banned_by ? `, внёс ${e.banned_by}` : ''}</dd></div>
      </dl></div>
    ${(e.steam_id || e.bm_id || e.discord_id) && html`<p class="card-links"><${Links} e=${e} /></p>`}
    <${NickList} e=${e} words=${words} />
    ${e.accounts.length > 0 && html`<section class="alts"><h3>Дополнительные аккаунты</h3><ul>${e.accounts.map((a, i) => html`<li key=${i}><span>${i + 1}</span><${Links} e=${a} />
      ${a.steam_id && html`<${CopyId} id=${a.steam_id} />`}</li>`)}</ul></section>`}
    <section class="alts"><h3>Заметки</h3><p class="note">${e.reason ? html`<${Hit} text=${e.reason} words=${words} links />` : html`<span class="muted">Пусто</span>`}</p></section>
    ${isAdmin && html`<div class="actions"><div class="actions-left">${isOwner && html`<${Confirm} ask="Убрать из врагов" sure="Точно убрать из врагов" onYes=${async () => { if (await attempt(() => store.remove('blacklist', { id: e.id }), 'Убран из врагов. Бан в Discord снимается отдельно: Управление → Статусы')) onClose(); }} />`}</div>
      <button class="btn btn-main" onClick=${() => setEditing(true)}>Изменить</button></div>`}
  </${Dialog}>`;
}

// target: кого объявляем. Пустой объект значит, что человека ещё нужно выбрать
export function BanDialog({ st, target, onClose }) {
  const [who, setWho] = useState(target.name ? target : null);
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const canBan = st.settings.discord_can_ban;
  const [inDiscord, setInDiscord] = useState(canBan);
  const parsed = parseSteam(q);
  const direct = parsed?.id || parsed?.name;
  const t = low(q.trim());
  const linked = new Set(st.players.map((p) => p.discord_id).filter(Boolean));
  const found = !t ? [] : [
    ...roster(st.players).filter((p) => p.side === 'clan' && matchPerson(p, q)).map((p) => ({ steam_id: p.steam_id, discord_id: p.discord_id, name: playerName(p), avatar: playerAvatar(p), sub: 'Игрок' })),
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
    if (!await attempt(() => store.ban(who, reason.trim()), `${who.name}: объявлен врагом народа`)) return;
    // Список на сайте уже изменён. Если Discord откажет, скажем об этом отдельно
    if (who.discord_id && inDiscord) {
      try { await store.setStatus({ kind: 'enemy', member: who.discord_id, name: who.name, reason: reason.trim() }); toast(`${who.name}: враг народа, забанен в Discord`); }
      catch (e) { toast(`${who.name}: в списке врагов, но бан в Discord не прошёл. ${e.message}`, { error: true }); }
    }
    onClose(true);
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
      <label class="field"><span>Причина</span><textarea rows="5" maxlength="2000" autofocus=${!who.typed} value=${reason} onInput=${(e) => setReason(e.target.value)}></textarea></label>
      ${who.discord_id && (canBan ? html`<label class="check"><input type="checkbox" checked=${inDiscord} onChange=${(e) => setInDiscord(e.target.checked)} /><span>Забанить на сервере Discord</span></label>` : html`<${BanRights} />`)}
      <p class="muted">Доступ к сайту закроется, карточка игрока и его авторизации удалятся. Из чата в Telegram убери человека вручную.</p>
      <div class="actions"><button class="btn" onClick=${() => onClose()}>Отмена</button><${Busy} class="btn btn-danger" onClick=${save}>Объявить врагом</${Busy}></div>`}
  </${Dialog}>`;
}
