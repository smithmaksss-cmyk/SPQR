import { html, useState, useMemo } from '../vendor/preact-htm.js';
import { store, attempt, byName, PageHead, Dialog, Busy, Avatar, Search, Cross, WriteTo, ic } from './ui.js';
import { parseSteam, playerName, steamName, otherNames, playerAvatar, matchPlayer, fmtDay } from './logic.js';
import { ChatApp } from './chat.js';
import { MemberTelegram } from './notify.js';
import { BOT_INVITE, StatusPanel, TierList, clanStatus } from './status.js';

const page = 100;
const low = (s) => (s || '').toLowerCase();

const Chip = ({ role, onRemove }) => html`<span class="chip" style=${{ '--rank': role.color || '#ab9c8b' }}>${role.name}
  ${onRemove && html`<${Busy} class="chip-x" title="Снять роль" aria-label=${`Снять роль: ${role.name}`} onClick=${onRemove}><${Cross} /></${Busy}>`}</span>`;

const LEAD = {
  members: (st) => `Копия сервера ${st.settings.discord_guild_name || 'Discord'}, обновляется каждую минуту.`,
  recruits: () => 'Испытательный срок. На сайте им открыт только чат рекрутов.',
  reserve: () => 'Проверенные люди, у которых сейчас нет времени. Вернуть можно одной кнопкой.',
};
export function DiscordPage(props) {
  const { st, sub, isAdmin } = props;
  const page = isAdmin && ['recruits', 'reserve'].includes(sub) ? sub : 'members';
  // Раздел открывается сразу чатом. У кого открытых чатов нет, видит участников
  if (sub === 'chat' || (sub !== 'members' && page === 'members' && st.myChats.length)) return html`<${ChatApp} ...${props} id=${sub === 'chat' ? props.third : null} />`;
  const count = (label) => st.discord_members.filter((m) => clanStatus(st, m) === label).length;
  const nav = [['discord/chat', 'Чат'], ['discord/members', 'Участники', st.discord_members.length], ...(isAdmin ? [['discord/recruits', 'Рекруты', count('Рекрут')], ['discord/reserve', 'Резерв', count('Резерв')]] : [])];
  return html`<section><${PageHead} title=${{ members: 'Discord', recruits: 'Рекруты', reserve: 'Резерв' }[page]} count=${page === 'members' ? st.discord_members.length : count(page === 'reserve' ? 'Резерв' : 'Рекрут')} nav=${nav} current=${`discord/${page}`} lead=${LEAD[page](st)}>
      ${isAdmin && html`<${Busy} class="btn" onClick=${() => attempt(() => store.syncDiscord(true), 'Список обновлён')}>Обновить сейчас</${Busy}>`}</${PageHead}>
    ${page === 'members' ? html`<${Members} ...${props} />` : html`<${TierList} key=${page} ...${props} kind=${page === 'reserve' ? 'reserve' : 'recruit'} />`}</section>`;
}

function Members({ st, isAdmin, open, openMember }) {
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [link, setLink] = useState('');
  const [limit, setLimit] = useState(page);
  const roles = useMemo(() => [...st.discord_roles].sort((a, b) => b.position - a.position), [st.discord_roles]);
  const roleOf = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const count = useMemo(() => {
    const n = new Map();
    for (const m of st.discord_members) for (const r of m.roles) n.set(r, (n.get(r) || 0) + 1);
    return n;
  }, [st.discord_members]);
  const linked = new Map();
  for (const p of st.players) if (p.discord_id) linked.set(p.discord_id, [...(linked.get(p.discord_id) || []), p]);
  const rankRoles = new Set(st.ranks.filter((r) => r.access).map((r) => r.discord_role_id).filter(Boolean));
  const top = (m) => Math.max(0, ...m.roles.map((r) => roleOf.get(r)?.position ?? 0));
  const t = low(q.trim());
  const shown = st.discord_members.filter((m) => (!t || low(m.nick).includes(t) || low(m.username).includes(t) || m.id === t)
    && (!role || (role === 'ranked' ? m.roles.some((r) => rankRoles.has(r)) : m.roles.includes(role)))
    && (!link || (link === 'yes') === linked.has(m.id)))
    .sort((a, b) => top(b) - top(a) || a.nick.localeCompare(b.nick, 'ru'));
  const s = st.settings;
  return html`<div>
    ${s.discord_error && html`<p class="notice">${s.discord_error}.</p>`}
    ${isAdmin && !s.discord_can_edit && !s.discord_error && html`<${NeedRights} />`}
    <div class="filters">
      <${Search} value=${q} onInput=${(v) => { setQ(v); setLimit(page); }} label="Ник в Discord" />
      <select aria-label="Роль" value=${role} onChange=${(e) => { setRole(e.target.value); setLimit(page); }}>
        <option value="">Все роли</option><option value="ranked">С рангом клана</option>
        ${roles.filter((r) => count.get(r.id)).map((r) => html`<option value=${r.id}>${r.name} (${count.get(r.id)})</option>`)}</select>
      <select aria-label="Связь со Steam" value=${link} onChange=${(e) => { setLink(e.target.value); setLimit(page); }}>
        <option value="">Все</option><option value="yes">Со Steam</option><option value="no">Без Steam</option></select>
    </div>
    ${!st.discord_members.length ? html`<div class="empty"><p>Участники ещё не загрузились. Обычно это занимает до минуты.</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск или фильтры.</p>`
      : html`<div class="panel list-panel"><ul class="rows people members-list">${shown.slice(0, limit).map((m) => {
        const mine = m.roles.map((r) => roleOf.get(r)).filter(Boolean).sort((a, b) => b.position - a.position);
        const steam = linked.get(m.id);
        return html`<li class="row member" key=${m.id}>
          <button class="who" title="Открыть профиль" onClick=${() => openMember(m.id)}><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} />
            <span class="who-text"><span class="who-name">${m.nick}</span><span class="who-sub">${[m.username, otherNames({ tg: st.tgNames?.[m.id] })].filter(Boolean).join('; ')}</span></span></button>
          <span class="chips">${mine.slice(0, 4).map((r) => html`<${Chip} key=${r.id} role=${r} />`)}${mine.length > 4 && html`<span class="muted">ещё ${mine.length - 4}</span>`}</span>
          <span class="member-steam">${steam ? steam.map((p) => html`<button key=${p.id} class="name" onClick=${() => open(p.id)}>${steamName(p)}</button>`)
            : isAdmin ? html`<button class="btn btn-quiet" onClick=${() => openMember(m.id)}>Привязать Steam</button>` : html`<span class="muted">Без Steam</span>`}</span>
        </li>`;
      })}</ul></div>`}
    ${shown.length > limit && html`<button class="btn more" onClick=${() => setLimit(limit + page)}>Показать ещё ${Math.min(page, shown.length - limit)}</button>`}
  </div>`;
}

export const NeedRights = () => html`<div class="notice"><p>Бот пока только читает роли. Чтобы менять их с сайта:</p>
  <ol><li><a href=${BOT_INVITE} target="_blank" rel="noopener noreferrer">Добавь бота заново</a> с правом «Управлять ролями».</li>
    <li>В настройках сервера Discord, раздел «Роли», перетащи роль бота выше тех ролей, которые он должен выдавать.</li></ol></div>`;

export function MemberCard({ st, id, isAdmin, isOwner, onClose, open, openBan, openStatus }) {
  const m = st.discord_members.find((x) => x.id === id);
  const [q, setQ] = useState('');
  if (!m) return html`<${Dialog} title="Участник не найден" onClose=${onClose}><p>Этого человека больше нет на сервере Discord.</p></${Dialog}>`;
  const roles = [...st.discord_roles].sort((a, b) => b.position - a.position);
  const adminRoles = new Set(st.ranks.filter((r) => r.access === 'admin').map((r) => r.discord_role_id));
  const can = (r) => isAdmin && st.settings.discord_can_edit && r.editable && (isOwner || (!r.dangerous && !adminRoles.has(r.id)));
  const mine = roles.filter((r) => m.roles.includes(r.id));
  const free = roles.filter((r) => !m.roles.includes(r.id) && can(r));
  const steam = st.players.filter((p) => p.discord_id === m.id).sort((a, b) => !!a.main_id - !!b.main_id);
  const profile = st.profiles.find((p) => p.discord_id === m.id);
  const setRole = (r, on) => attempt(() => store.setRole(m.id, r.id, on), on ? `Роль «${r.name}» выдана` : `Роль «${r.name}» снята`);
  const parsed = parseSteam(q);
  const direct = q.trim() && (parsed?.id || parsed?.name);
  const link = (p) => attempt(() => store.update('players', { id: p.id }, { discord_id: m.id }), 'Steam привязан').then((ok) => ok && setQ(''));
  const linkNew = () => attempt(async () => {
    const sid = parsed.id || (await store.resolveNames([parsed.name]))[parsed.name];
    if (!sid) throw new Error('Steam не знает такого профиля');
    if (!st.players.some((p) => p.steam_id === sid)) {
      await store.addPlayers([sid]);
      store.syncSteam([sid]).catch(() => {});
    }
    await store.update('players', { steam_id: sid }, { discord_id: m.id });
    setQ('');
  }, 'Steam привязан');
  const near = low(m.nick);
  const options = st.players.filter((p) => p.side === 'clan' && !p.discord_id && matchPlayer(p, q))
    .sort((a, b) => low(playerName(b)).includes(near) - low(playerName(a)).includes(near) || byName(a, b));
  return html`<${Dialog} title=${m.nick} onClose=${onClose} wide>
    <div class="card-top"><${Avatar} src=${m.avatar_url} name=${m.nick} />
      <dl class="facts">
        <div><dt>Имя в Discord</dt><dd>${m.username}</dd></div>
        ${st.tgNames?.[m.id] && html`<div><dt>Telegram</dt><dd>${otherNames({ tg: st.tgNames[m.id] }).replace('Telegram: ', '')}</dd></div>`}
        ${m.joined_at && html`<div><dt>На сервере с</dt><dd>${fmtDay(m.joined_at)}</dd></div>`}
        ${isAdmin && html`<div><dt>Доступ к сайту</dt><dd>${!profile ? 'Ещё не входил' : { owner: 'Владелец', admin: 'Админ', viewer: 'Участник', pending: { Рекрут: 'Чат рекрутов', Резерв: 'Чат резерва и летопись' }[!profile.manual && clanStatus(st, m)] || 'Закрыт' }[profile.access]}</dd></div>`}
        <div><dt>Steam</dt><dd>${steam.length ? steam.map((p) => html`<span class="linked" key=${p.id}><button class="name" onClick=${() => open(p.id)}>${steamName(p)}</button>
          ${isAdmin && !p.main_id && html`<${Busy} class="act act-dim" onClick=${() => attempt(() => store.update('players', { id: p.id }, { discord_id: null }), 'Связь убрана')}>${ic('x')}Отвязать</${Busy}>`}</span>`) : 'Не привязан'}</dd></div>
      </dl></div>
    ${isAdmin && html`<${StatusPanel} st=${st} member=${m} isOwner=${isOwner} openStatus=${openStatus}
      onEnemy=${() => openBan({ steam_id: steam[0]?.steam_id, discord_id: m.id, name: m.nick, avatar: m.avatar_url })} />`}
    <${WriteTo} id=${m.id} isAdmin=${isAdmin} />
    <section class="roles"><h3>Роли</h3>
      <div class="chips">${mine.length ? mine.map((r) => html`<${Chip} key=${r.id} role=${r} onRemove=${can(r) && (() => setRole(r, false))} />`) : html`<span class="muted">Ролей нет</span>`}</div>
      ${free.length > 0 && html`<label class="field"><span>Выдать роль</span><select value="" onChange=${async (e) => { const el = e.target, r = free.find((x) => x.id === el.value); el.value = ''; if (r) { el.disabled = true; await setRole(r, true); el.disabled = false; } }}>
        <option value="">Выбери роль</option>${free.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></label>`}
      ${isAdmin && !st.settings.discord_can_edit && html`<${NeedRights} />`}
    </section>
    ${isAdmin && html`<section class="link-steam"><h3>${steam.length ? 'Привязать ещё один Steam' : 'Привязать Steam'}</h3>
      <${Search} value=${q} onInput=${setQ} label="Ник из списка игроков, SteamID или ссылка на профиль" />
      ${direct ? html`<${Busy} class="btn btn-main" onClick=${linkNew}>Привязать этот профиль Steam</${Busy}>`
        : html`<ul class="picker-rows">${options.slice(0, 20).map((p) => html`<li key=${p.id}><${Busy} class="pick" onClick=${() => link(p)}>
            <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} /><span class="who-text"><span class="who-name">${playerName(p)}</span><span class="who-sub">${p.steam_id}</span></span>
            <span class="pick-action">Привязать</span></${Busy}></li>`)}</ul>
          ${!options.length && html`<p class="muted">Свободных игроков нет. Вставь SteamID или ссылку, и человек добавится в базу.</p>`}`}
    </section>
    <${MemberTelegram} key=${m.id} st=${st} member=${m} />`}
  </${Dialog}>`;
}
