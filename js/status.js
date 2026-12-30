import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, Confirm, Avatar, Search, Title } from './ui.js';
import { fmtFull, topTitle } from './logic.js';

// Права: банить участников, управлять ролями и вебхуками, видеть каналы и их историю
export const BOT_INVITE = 'https://discord.com/oauth2/authorize?client_id=1586860462543470693&scope=bot&permissions=805372932';
const SITE = 'https://smithmaksss-cmyk.github.io/SPQR/';
const DONE = { recruit: 'Принят рекрутом', citizen: 'Дано гражданство', reserve: 'Переведён в резерв', out: 'Выгнан из клана', ban: 'Забанен в Discord', enemy: 'Враг народа, забанен в Discord' };
const ACT = { recruit: 'Сделать рекрутом', citizen: 'Дать гражданство', reserve: 'Перевести в резерв', out: 'Выгнать из клана', ban: 'Забанить' };

const roleOf = (st, id) => st.discord_roles.find((r) => r.id === id);
const inReserve = (st, m) => !!st.settings.reserve_role_id && m.roles.includes(st.settings.reserve_role_id);
const isRecruit = (st, m) => !!st.settings.recruit_role_id && m.roles.includes(st.settings.recruit_role_id);
const isCitizen = (st, m) => m.roles.some((r) => r === st.settings.citizen_role_id || st.ranks.some((k) => k.access && k.discord_role_id === r));
export const clanStatus = (st, m) => (isCitizen(st, m) ? 'Гражданин' : inReserve(st, m) ? 'Резерв' : isRecruit(st, m) ? 'Рекрут' : 'Не в клане');

// Что показать человеку: старшее звание, а без него резерв, рекрут или «не в клане». Цвет от роли Discord
export function standing(st, m) {
  const base = clanStatus(st, m), id = { Резерв: st.settings.reserve_role_id, Рекрут: st.settings.recruit_role_id, Гражданин: st.settings.citizen_role_id }[base];
  return topTitle(st.discord_roles.filter((r) => m.roles.includes(r.id))) || { name: base, color: roleOf(st, id)?.color };
}
export const Standing = ({ st, m }) => { const s = standing(st, m); return html`<${Title} name=${s.name} color=${s.color} />`; };

/* Кнопки статуса в карточке игрока и участника Discord */
export function StatusPanel({ st, member: m, isOwner, openStatus, onEnemy }) {
  const profile = st.profiles.find((p) => p.discord_id === m?.id);
  const enemy = html`<button class="btn btn-danger" onClick=${onEnemy}>Враг народа</button>`;
  if (!m) return html`<section class="status-panel"><h3>Статус в клане</h3><p class="muted">Чтобы менять статус, привяжи человека к участнику Discord.</p><div class="status-buttons">${enemy}</div></section>`;
  if (m.id === st.me.discord_id || profile?.access === 'owner') return null;
  const strong = profile?.access === 'admin' || m.roles.some((r) => roleOf(st, r)?.dangerous);
  const now = clanStatus(st, m);
  return html`<section class="status-panel"><h3 class="status-now">Статус в клане <${Standing} st=${st} m=${m} /></h3>
    ${strong && !isOwner ? html`<p class="muted">У этого человека права управления, его статус меняет только владелец сайта.</p>`
      : html`<div class="status-buttons">
        ${now === 'Не в клане' && html`<button class="btn btn-main" onClick=${() => openStatus({ kind: 'recruit', id: m.id })}>${ACT.recruit}</button>`}
        ${(now !== 'Гражданин' || inReserve(st, m) || isRecruit(st, m)) && html`<button class=${`btn ${now === 'Не в клане' ? '' : 'btn-main'}`} onClick=${() => openStatus({ kind: 'citizen', id: m.id })}>${ACT.citizen}</button>`}
        ${now !== 'Резерв' && html`<button class="btn" onClick=${() => openStatus({ kind: 'reserve', id: m.id })}>${ACT.reserve}</button>`}
        ${now !== 'Не в клане' && html`<button class="btn" onClick=${() => openStatus({ kind: 'out', id: m.id })}>${ACT.out}</button>`}
        <button class="btn btn-warn" onClick=${() => openStatus({ kind: 'ban', id: m.id })}>${ACT.ban}</button>${enemy}</div>`}
  </section>`;
}

const letter = (kind, links, site) => ({
  recruit: `Привет! Тебя приняли в клан SPQR рекрутом. Это испытательный срок: сыграем вместе пару дней и решим.\nЧат рекрутов есть на нашем сервере Discord${site ? ` и на сайте: ${SITE}` : '.'}`,
  citizen: `Привет! Тебе дали гражданство клана SPQR.${links?.tg_clan ? `\nЧат клана в Telegram: ${links.tg_clan}` : ''}${site ? `\nБаза клана: ${SITE}` : ''}`,
  reserve: `Привет! Тебя перевели в резерв клана SPQR. Когда появится время играть, напиши главам клана.${links?.tg_reserve ? `\nЧат резерва в Telegram: ${links.tg_reserve}` : ''}`,
  out: 'Привет! Тебя исключили из клана SPQR.',
}[kind] || '');

export const BanRights = () => html`<p class="notice">Боту пока нельзя банить. <a href=${BOT_INVITE} target="_blank" rel="noopener noreferrer">Добавь бота заново</a> на тот же сервер, нужные права уже отмечены в ссылке.</p>`;

export function StatusDialog({ st, target, onClose }) {
  const { kind, id } = target;
  const m = st.discord_members.find((x) => x.id === id);
  const [write, setWrite] = useState(['recruit', 'citizen', 'reserve'].includes(kind));
  const [text, setText] = useState(() => letter(kind, st.links, st.settings.site_links));
  const [reason, setReason] = useState('');
  useEffect(() => { if (!m) onClose(); }, [!m]);
  if (!m) return null;
  const s = st.settings;
  const give = roleOf(st, kind === 'citizen' ? s.citizen_role_id : kind === 'reserve' ? s.reserve_role_id : kind === 'recruit' ? s.recruit_role_id : null);
  const off = [...(kind === 'citizen' ? [] : [s.citizen_role_id, ...st.ranks.map((r) => r.discord_role_id)]), s.reserve_role_id, s.recruit_role_id].filter((r) => r && r !== give?.id);
  const drop = kind === 'ban' ? [] : st.discord_roles.filter((r) => m.roles.includes(r.id) && off.includes(r.id));
  const names = (list) => list.map((r) => `«${r.name}»`).join(', ');
  const free = drop.filter((r) => r.editable), stuck = drop.filter((r) => !r.editable);
  const missing = (kind === 'citizen' && !st.links?.tg_clan) || (kind === 'reserve' && !st.links?.tg_reserve);
  const steps = {
    recruit: [give && `Выдадим роль «${give.name}»`, 'На сайте откроется только чат рекрутов'],
    citizen: [give && `Выдадим роль «${give.name}»`, free.length && `Снимем ${names(free)}`, 'База клана на сайте откроется', 'Из чата резерва в Telegram убери человека вручную'],
    reserve: [give && `Выдадим роль «${give.name}»`, free.length && `Снимем ${names(free)}`, 'На сайте останутся чат резерва и летопись', 'Из чата клана в Telegram убери человека вручную'],
    out: [free.length ? `Снимем ${names(free)}` : 'Снимать нечего: ролей клана нет', 'База клана на сайте закроется', 'На сервере Discord человек останется', 'Из чата клана в Telegram убери его вручную'],
    ban: ['Бан на сервере Discord: вернуться нельзя, пока бан не снят', 'База клана на сайте закроется', 'Старые сообщения человека останутся', 'Из чата клана в Telegram убери его вручную'],
  }[kind].filter(Boolean);
  const save = async () => {
    const r = await attempt(() => store.setStatus({ kind, member: id, text: write ? text.trim() : '', reason: reason.trim() }));
    if (!r) return;
    const late = r.left?.length ? ` Роль ${r.left.join(', ')} сними в Discord вручную.` : '';
    if (r.delivery === 'closed') toast(`${m.nick}: ${DONE[kind].toLowerCase()}, но личка закрыта и сообщение не дошло.${late}`, { error: true });
    else if (r.delivery === 'error') toast(`${m.nick}: ${DONE[kind].toLowerCase()}, но сообщение сейчас не ушло.${late}`, { error: true });
    else toast(`${m.nick}: ${DONE[kind].toLowerCase()}${r.delivery === 'sent' ? ', сообщение отправлено' : ''}.${late}`, { error: !!late });
    onClose(kind === 'ban');
  };
  const blocked = (kind === 'ban' && !s.discord_can_ban) || (['recruit', 'citizen', 'reserve'].includes(kind) && !give?.editable);
  return html`<${Dialog} title=${`${ACT[kind]}: ${m.nick}`} onClose=${() => onClose()}>
    ${kind === 'ban' && !s.discord_can_ban && html`<${BanRights} />`}
    ${['recruit', 'citizen', 'reserve'].includes(kind) && (!give ? html`<p class="notice">Не выбрана роль для этого статуса. <a href="#/settings/status">Выбрать</a></p>`
      : !give.editable && html`<p class="notice">Бот не может выдать роль «${give.name}»: подними роль бота выше неё в настройках сервера Discord.</p>`)}
    <ul class="plain">${steps.map((x) => html`<li key=${x}>${x}</li>`)}</ul>
    ${stuck.length > 0 && html`<p class="notice">${names(stuck)} бот снять не может: эта роль выше его собственной. Сними её в Discord вручную, иначе база останется открытой.</p>`}
    ${kind === 'ban' ? html`<label class="field"><span>Причина</span><textarea rows="3" maxlength="2000" autofocus value=${reason} onInput=${(e) => setReason(e.target.value)}></textarea><small>Попадёт в журнал на сайте и в журнал сервера.</small></label>`
      : html`<label class="check"><input type="checkbox" checked=${write} onChange=${(e) => setWrite(e.target.checked)} /><span>Написать в личные сообщения Discord</span></label>
        ${write && html`<label class="field"><span>Сообщение</span><textarea rows="5" maxlength="1800" value=${text} onInput=${(e) => setText(e.target.value)}></textarea></label>
          ${missing && html`<p class="notice">Ссылка на чат в Telegram не задана, поэтому её нет в сообщении. <a href="#/settings/status">Добавить ссылку</a></p>`}`}`}
    <div class="actions"><button class="btn" onClick=${() => onClose()}>Отмена</button>
      <${Busy} class=${`btn ${kind === 'ban' || kind === 'out' ? 'btn-danger' : 'btn-main'}`} disabled=${blocked || (write && !text.trim() && kind !== 'ban')} onClick=${save}>${ACT[kind]}</${Busy}></div>
  </${Dialog}>`;
}

/* Списки рекрутов и резерва: решение в одно нажатие */
export function TierList({ st, kind, isOwner, openMember }) {
  const role = st.settings[`${kind}_role_id`];
  const label = kind === 'reserve' ? 'Резерв' : 'Рекрут';
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const all = st.discord_members.filter((m) => clanStatus(st, m) === label);
  const list = all.filter((m) => !t || m.nick.toLowerCase().includes(t) || m.username.toLowerCase().includes(t)).sort((a, b) => a.nick.localeCompare(b.nick, 'ru'));
  const give = roleOf(st, st.settings.citizen_role_id);
  const act = (m, to) => attempt(async () => {
    const r = await store.setStatus({ kind: to, member: m.id, text: to === 'out' ? '' : letter(to, st.links, st.settings.site_links), reason: '' });
    const note = r.delivery === 'closed' ? ', но личка закрыта' : r.delivery === 'error' ? ', но сообщение не ушло' : r.delivery === 'sent' ? ', сообщение отправлено' : '';
    toast(`${m.nick}: ${DONE[to].toLowerCase()}${note}`, { undoText: 'Отменить', undo: () => attempt(() => store.setStatus({ kind, member: m.id, text: '', reason: 'Отмена' }), `${m.nick}: ${label.toLowerCase()}, как было`) });
  });
  if (!role) return html`<p class="notice">Не выбрана роль Discord для этого статуса. <a href="#/settings/status">Выбрать</a></p>`;
  return html`<div>
    ${give && !give.editable && html`<p class="notice">Бот не может выдать роль «${give.name}»: подними роль бота выше неё в настройках сервера Discord.</p>`}
    ${all.length > 8 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник в Discord" /></div>`}
    ${!all.length ? html`<div class="empty"><p>${kind === 'reserve' ? 'В резерве никого нет.' : 'Рекрутов сейчас нет. Роль появится у человека сама, когда ты одобришь его заявку и он зайдёт на сервер Discord.'}</p></div>`
      : !list.length ? html`<p class="muted">Никого не нашлось.</p>`
      : html`<div class="panel list-panel"><ul class="rows">${list.map((m) => {
        const strong = m.roles.some((r) => roleOf(st, r)?.dangerous) && !isOwner;
        return html`<li class="row tier-row" key=${m.id}><button class="who" title="Открыть профиль" onClick=${() => openMember(m.id)}><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} />
            <span class="who-text"><span class="who-name">${m.nick}</span><span class="who-sub">${m.username}</span></span></button>
          ${!strong && html`<div class="tier-act">${kind === 'recruit' && html`<${Confirm} ask="Выгнать" sure="Точно выгнать" onYes=${() => act(m, 'out')} />`}
            <${Busy} class="btn btn-main" disabled=${!give?.editable} onClick=${() => act(m, 'citizen')}>${kind === 'reserve' ? 'Вернуть в клан' : 'Дать гражданство'}</${Busy}></div>`}</li>`;
      })}</ul></div>`}</div>`;
}

/* Настройки: ссылки, роли и журнал */
const SENT = { sent: 'сообщение дошло', closed: 'личка закрыта, сообщение не дошло', error: 'сообщение не ушло' };

export function StatusSettings({ st, isOwner }) {
  const [links, setLinks] = useState({ tg_clan: st.links?.tg_clan || '', tg_reserve: st.links?.tg_reserve || '', tg_senate: st.links?.tg_senate || '' });
  const [roles, setRoles] = useState({ citizen: st.settings.citizen_role_id || '', reserve: st.settings.reserve_role_id || '', recruit: st.settings.recruit_role_id || '', senate: st.settings.senate_role_id || '' });
  useEffect(() => { store.loadActions().catch(fail); }, []);
  const field = (k) => ({ value: links[k], onInput: (e) => setLinks({ ...links, [k]: e.target.value }) });
  const save = (e) => {
    e.preventDefault();
    const clean = (v) => { const t = v.trim(); return t ? t.replace(/^(https?:\/\/)?/, 'https://') : null; };
    const next = { tg_clan: clean(links.tg_clan), tg_reserve: clean(links.tg_reserve), tg_senate: clean(links.tg_senate) };
    if (Object.values(next).some((v) => v && !/^https:\/\/(t\.me|telegram\.me)\/\S{2,}$/.test(v))) return fail(new Error('Нужна ссылка вида https://t.me/…'));
    return attempt(() => store.saveLinks(next), 'Ссылки сохранены');
  };
  const options = [...st.discord_roles].filter((r) => !r.dangerous).sort((a, b) => b.position - a.position);
  const pick = (k, label) => html`<label class="field"><span>${label}</span><select value=${roles[k]} onChange=${(e) => setRoles({ ...roles, [k]: e.target.value })}>
    <option value="">Не выбрана</option>${options.map((r) => html`<option value=${r.id}>${r.name}${r.editable ? '' : ' (бот не может выдать)'}</option>`)}</select></label>`;
  const log = st.actions;
  return html`<div class="home-editor">
    ${!st.settings.discord_can_ban && html`<${BanRights} />`}
    <form class="block panel" onSubmit=${save}><h2>Чаты в Telegram</h2>
      <label class="field"><span>Основной чат SPQR</span><input inputmode="url" placeholder="https://t.me/+…" ...${field('tg_clan')} /><small>Видят участники клана в профиле и на вкладке «Штаб». Уходит в сообщении при выдаче гражданства.</small></label>
      <label class="field"><span>Чат резерва</span><input inputmode="url" placeholder="https://t.me/+…" ...${field('tg_reserve')} /><small>Видят только те, у кого роль резерва. Уходит в сообщении при переводе в резерв.</small></label>
      <label class="field"><span>Чат сената</span><input inputmode="url" placeholder="https://t.me/+…" ...${field('tg_senate')} /><small>Видят только сенаторы и админы.</small></label>
      <button class="btn btn-main">Сохранить</button></form>
    ${isOwner && html`<form class="block panel" onSubmit=${(e) => { e.preventDefault(); attempt(() => store.setStatusRoles(roles), 'Роли сохранены'); }}><h2>Роли в Discord</h2>
      <dl class="facts tiers"><div><dt>Рекрут</dt><dd>Только чат рекрутов</dd></div><div><dt>Резерв</dt><dd>Чат резерва и летопись</dd></div><div><dt>Гражданин</dt><dd>Вся база клана</dd></div><div><dt>Сенатор</dt><dd>То же и чат сената</dd></div></dl>
      ${pick('recruit', 'Рекрут')}${pick('reserve', 'Резерв')}${pick('citizen', 'Гражданство')}${pick('senate', 'Сенат')}<button class="btn btn-main">Сохранить</button></form>`}
    <div class="block panel"><h2>Журнал</h2>
      ${!log ? html`<p class="muted">Загрузка…</p>` : !log.length ? html`<p class="muted">Здесь появится, кто, кого и куда перевёл.</p>`
        : html`<ul class="rows log">${log.map((a) => html`<li class="row" key=${a.id}><span class="who-text"><span class="who-name">${a.name}</span>
            <span class="muted">${DONE[a.kind]}${a.reason ? `: ${a.reason}` : ''}${a.delivery ? `, ${SENT[a.delivery]}` : ''}</span></span>
          <span class="muted log-when">${fmtFull(a.created_at)}${a.by_name ? html`<br />${a.by_name}` : ''}</span>
          ${['ban', 'enemy'].includes(a.kind) && (a.undone_at ? html`<span class="muted">Бан снят</span>`
            : html`<${Confirm} ask="Разбанить" sure="Точно разбанить" onYes=${() => attempt(() => store.unban(a.id), `${a.name}: бан в Discord снят`)} />`)}</li>`)}</ul>`}</div>
  </div>`;
}
