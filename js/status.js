import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, Confirm } from './ui.js';
import { fmtFull } from './logic.js';

// Права: банить участников, управлять ролями и вебхуками, видеть каналы и их историю
export const BOT_INVITE = 'https://discord.com/oauth2/authorize?client_id=1586860462543470693&scope=bot&permissions=805372932';
const SITE = 'https://smithmaksss-cmyk.github.io/SPQR/';
const DONE = { citizen: 'Дано гражданство', reserve: 'Переведён в резерв', out: 'Выгнан из клана', ban: 'Забанен в Discord', enemy: 'Враг народа, забанен в Discord' };
const ACT = { citizen: 'Дать гражданство', reserve: 'Перевести в резерв', out: 'Выгнать из клана', ban: 'Забанить' };

const roleOf = (st, id) => st.discord_roles.find((r) => r.id === id);
const inReserve = (st, m) => !!st.settings.reserve_role_id && m.roles.includes(st.settings.reserve_role_id);
const isCitizen = (st, m) => m.roles.some((r) => r === st.settings.citizen_role_id || st.ranks.some((k) => k.discord_role_id === r));
export const clanStatus = (st, m) => (isCitizen(st, m) ? 'Гражданин' : inReserve(st, m) ? 'Резерв' : 'Не в клане');

/* Кнопки статуса в карточке игрока и участника Discord */
export function StatusPanel({ st, member: m, isOwner, openStatus, onEnemy }) {
  const profile = st.profiles.find((p) => p.discord_id === m?.id);
  const enemy = html`<button class="btn btn-danger" onClick=${onEnemy}>Враг народа</button>`;
  if (!m) return html`<section class="status-panel"><h3>Статус в клане</h3><p class="muted">Чтобы менять статус, привяжи человека к участнику Discord.</p><div class="status-buttons">${enemy}</div></section>`;
  if (m.id === st.me.discord_id || profile?.access === 'owner') return null;
  const strong = profile?.access === 'admin' || m.roles.some((r) => roleOf(st, r)?.dangerous);
  const now = clanStatus(st, m);
  return html`<section class="status-panel"><h3>Статус в клане: <span class=${now === 'Гражданин' ? 'head-count' : ''}>${now}</span></h3>
    ${strong && !isOwner ? html`<p class="muted">У этого человека права управления, его статус меняет только владелец сайта.</p>`
      : html`<div class="status-buttons">
        ${(now !== 'Гражданин' || inReserve(st, m)) && html`<button class="btn btn-main" onClick=${() => openStatus({ kind: 'citizen', id: m.id })}>${ACT.citizen}</button>`}
        ${now !== 'Резерв' && html`<button class="btn" onClick=${() => openStatus({ kind: 'reserve', id: m.id })}>${ACT.reserve}</button>`}
        ${now !== 'Не в клане' && html`<button class="btn" onClick=${() => openStatus({ kind: 'out', id: m.id })}>${ACT.out}</button>`}
        <button class="btn btn-warn" onClick=${() => openStatus({ kind: 'ban', id: m.id })}>${ACT.ban}</button>${enemy}</div>`}
  </section>`;
}

const letter = (kind, links) => ({
  citizen: `Привет! Тебе дали гражданство клана SPQR.${links?.tg_clan ? `\nЧат клана в Telegram: ${links.tg_clan}` : ''}\nБаза клана: ${SITE}`,
  reserve: `Привет! Тебя перевели в резерв клана SPQR. Когда появится время играть, напиши главам клана.${links?.tg_reserve ? `\nЧат резерва в Telegram: ${links.tg_reserve}` : ''}`,
  out: 'Привет! Тебя исключили из клана SPQR.',
}[kind] || '');

export const BanRights = () => html`<p class="notice">Боту пока нельзя банить. <a href=${BOT_INVITE} target="_blank" rel="noopener noreferrer">Добавь бота заново</a> на тот же сервер, нужные права уже отмечены в ссылке.</p>`;

export function StatusDialog({ st, target, onClose }) {
  const { kind, id } = target;
  const m = st.discord_members.find((x) => x.id === id);
  const [write, setWrite] = useState(kind === 'citizen' || kind === 'reserve');
  const [text, setText] = useState(() => letter(kind, st.links));
  const [reason, setReason] = useState('');
  useEffect(() => { if (!m) onClose(); }, [!m]);
  if (!m) return null;
  const s = st.settings;
  const give = roleOf(st, kind === 'citizen' ? s.citizen_role_id : kind === 'reserve' ? s.reserve_role_id : null);
  const off = kind === 'citizen' ? [s.reserve_role_id] : [s.citizen_role_id, ...st.ranks.map((r) => r.discord_role_id), ...(kind === 'out' ? [s.reserve_role_id] : [])].filter((r) => r !== give?.id);
  const drop = kind === 'ban' ? [] : st.discord_roles.filter((r) => m.roles.includes(r.id) && off.includes(r.id));
  const names = (list) => list.map((r) => `«${r.name}»`).join(', ');
  const free = drop.filter((r) => r.editable), stuck = drop.filter((r) => !r.editable);
  const missing = (kind === 'citizen' && !st.links?.tg_clan) || (kind === 'reserve' && !st.links?.tg_reserve);
  const steps = {
    citizen: [give && `Выдадим роль «${give.name}»`, free.length && `Снимем ${names(free)}`, 'База клана на сайте откроется', 'Из чата резерва в Telegram убери человека вручную'],
    reserve: [give && `Выдадим роль «${give.name}»`, free.length && `Снимем ${names(free)}`, 'База клана на сайте закроется', 'Из чата клана в Telegram убери человека вручную'],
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
  const blocked = (kind === 'ban' && !s.discord_can_ban) || (['citizen', 'reserve'].includes(kind) && !give?.editable);
  return html`<${Dialog} title=${`${ACT[kind]}: ${m.nick}`} onClose=${() => onClose()}>
    ${kind === 'ban' && !s.discord_can_ban && html`<${BanRights} />`}
    ${['citizen', 'reserve'].includes(kind) && (!give ? html`<p class="notice">Не выбрана роль для этого статуса. <a href="#/settings/status">Выбрать</a></p>`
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

/* Настройки: ссылки, роли и журнал */
const SENT = { sent: 'сообщение дошло', closed: 'личка закрыта, сообщение не дошло', error: 'сообщение не ушло' };

export function StatusSettings({ st, isOwner }) {
  const [links, setLinks] = useState({ tg_clan: st.links?.tg_clan || '', tg_reserve: st.links?.tg_reserve || '' });
  const [roles, setRoles] = useState({ citizen: st.settings.citizen_role_id || '', reserve: st.settings.reserve_role_id || '' });
  useEffect(() => { store.loadActions().catch(fail); }, []);
  const field = (k) => ({ value: links[k], onInput: (e) => setLinks({ ...links, [k]: e.target.value }) });
  const save = (e) => {
    e.preventDefault();
    const clean = (v) => { const t = v.trim(); return t ? t.replace(/^(https?:\/\/)?/, 'https://') : null; };
    const next = { tg_clan: clean(links.tg_clan), tg_reserve: clean(links.tg_reserve) };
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
      <button class="btn btn-main">Сохранить</button></form>
    ${isOwner && html`<form class="block panel" onSubmit=${(e) => { e.preventDefault(); attempt(() => store.setStatusRoles(roles.citizen, roles.reserve), 'Роли сохранены'); }}><h2>Роли в Discord</h2>
      ${pick('citizen', 'Гражданство')}${pick('reserve', 'Резерв')}<button class="btn btn-main">Сохранить</button></form>`}
    <div class="block panel"><h2>Журнал</h2>
      ${!log ? html`<p class="muted">Загрузка…</p>` : !log.length ? html`<p class="muted">Здесь появится, кто, кого и куда перевёл.</p>`
        : html`<ul class="rows log">${log.map((a) => html`<li class="row" key=${a.id}><span class="who-text"><span class="who-name">${a.name}</span>
            <span class="muted">${DONE[a.kind]}${a.reason ? `: ${a.reason}` : ''}${a.delivery ? `, ${SENT[a.delivery]}` : ''}</span></span>
          <span class="muted log-when">${fmtFull(a.created_at)}${a.by_name ? html`<br />${a.by_name}` : ''}</span>
          ${['ban', 'enemy'].includes(a.kind) && (a.undone_at ? html`<span class="muted">Бан снят</span>`
            : html`<${Confirm} ask="Разбанить" sure="Точно разбанить" onYes=${() => attempt(() => store.unban(a.id), `${a.name}: бан в Discord снят`)} />`)}</li>`)}</ul>`}</div>
  </div>`;
}
