import { html, useState } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Confirm, Avatar } from './ui.js';
import { NeedRights } from './discord.js';
import { Applications } from './apply.js';
import { ChatSettings } from './chat.js';
import { StatusSettings, clanStatus } from './status.js';
import { NewLogin, useMissing } from './links.js';
import { UsagePage } from './usage.js';
import { people, fmtDate, fmtDay, parseChannel } from './logic.js';

const PAGES = [['settings', 'Доступ'], ['settings/status', 'Статусы'], ['settings/ranks', 'Ранги и Discord'], ['settings/home', 'Главная страница'], ['settings/upkeep', 'Надбавка'], ['settings/usage', 'Статистика']];
// Личные данные кандидатов и доступ к чатам: только владелец
const OWNER = [['settings/applications', 'Заявки'], ['settings/chats', 'Чаты']];

export function SettingsPage({ st, area, isOwner, sub }) {
  const pages = isOwner ? [PAGES[0], ...OWNER, ...PAGES.slice(1)] : PAGES;
  const current = pages.some(([h]) => h === `settings/${sub}`) ? `settings/${sub}` : 'settings';
  return html`<section class="settings">
    <${PageHead} title="Настройки" area=${area} nav=${pages} current=${current} />
    ${current === 'settings' && html`<${AccessList} st=${st} isOwner=${isOwner} />`}
    ${current === 'settings/applications' && html`<${Applications} st=${st} />`}
    ${current === 'settings/chats' && html`<${ChatSettings} st=${st} />`}
    ${current === 'settings/ranks' && html`<${Ranks} st=${st} isOwner=${isOwner} />`}
    ${current === 'settings/status' && html`<${StatusSettings} key=${st.links ? 'ready' : 'wait'} st=${st} isOwner=${isOwner} />`}
    ${current === 'settings/usage' && html`<${UsagePage} />`}
    ${current === 'settings/home' && st.pub?.site && html`<${HomeEditor} st=${st} />`}
    ${current === 'settings/upkeep' && html`<${Upkeep} key=${UPKEEP.map(([k]) => st.settings[k]).join()} s=${st.settings} />`}
  </section>`;
}

/* Доступ */
const ACCESS = { owner: 'Владелец', admin: 'Админ', viewer: 'Участник', pending: 'Нет доступа' };
// Рекруты и резерв решения не ждут: у них свой, урезанный доступ
const limited = (st, p) => {
  const m = p.access === 'pending' && !p.manual && st.discord_members.find((x) => x.id === p.discord_id);
  const s = m && clanStatus(st, m);
  return s === 'Рекрут' || s === 'Резерв' ? s : null;
};
// Решения ждёт тот, кто уже всё привязал. Остальным сначала нужно закончить привязку
export const isWaiting = (st, p) => p.access === 'pending' && !p.manual && !p.held && !limited(st, p) && !(st.logins?.on && !(p.discord_id && p.steam_id));

function AccessList({ st, isOwner }) {
  const order = (p) => (isWaiting(st, p) ? 0 : { owner: 1, admin: 2, viewer: 3, pending: 4 }[p.access]);
  const missing = useMissing(st);
  const list = [...st.profiles].sort((a, b) => order(a) - order(b) || a.display_name.localeCompare(b.display_name, 'ru'));
  const change = (p, v) => attempt(() => store.setAccess(p.id, v), v === 'auto' ? `${p.display_name}: доступ по роли Discord` : `${p.display_name}: ${ACCESS[v].toLowerCase()}`);
  const without = (p, on) => attempt(async () => { await store.setNoTelegram(p.id, on); await missing.load(); }, on ? `${p.display_name}: Telegram больше не нужен` : `${p.display_name}: Telegram снова нужен`);
  return html`<div class="block">
    ${isOwner && html`<${NewLogin} st=${st} />`}
    <p class="muted">Здесь все, кто входил на сайт. Участник смотрит, админ редактирует. Доступ по роли меняется вместе с Discord, выставленный вручную остаётся как есть.</p>
    <ul class="rows panel list-panel">${list.map((p) => {
      const fixed = p.access === 'owner' || p.id === st.me.id || (!isOwner && p.access === 'admin');
      return html`<li key=${p.id} class="row access-row">
        <span class="who who-static"><${Avatar} src=${p.avatar_url} name=${p.display_name || '?'} /><span class="who-text"><span class="who-name">${p.display_name}</span><span class="who-sub">${p.held ? `${ACCESS[p.held]}, ждёт привязок` : isWaiting(st, p) ? 'Ждёт одобрения' : { Рекрут: 'Рекрут: только свой чат', Резерв: 'Резерв: свой чат и летопись' }[limited(st, p)] || ACCESS[p.access]}${p.access !== 'owner' && !p.held && !isWaiting(st, p) ? (p.manual ? ', вручную' : ', по роли Discord') : ''}</span>${missing.names(p.id) && html`<span class="who-miss">Нет: ${missing.names(p.id)}</span>`}${missing.of(p.id).includes('no_telegram') && html`<span class="who-sub">Пускаем без Telegram</span>`}</span></span>
        ${isOwner && st.logins?.on && missing.of(p.id).includes('telegram') && html`<${Confirm} cls="" ask=${missing.of(p.id).length > 1 ? 'Не требовать Telegram' : 'Пустить без Telegram'} sure="Да, без Telegram" onYes=${() => without(p, true)} />`}
        ${isOwner && st.logins?.on && missing.of(p.id).includes('no_telegram') && html`<${Confirm} ask="Требовать Telegram" sure="Точно требовать" onYes=${() => without(p, false)} />`}
        ${!fixed && isWaiting(st, p) && html`<${Busy} class="btn btn-main" onClick=${() => change(p, 'viewer')}>Одобрить</${Busy}>`}
        ${!fixed && html`<select aria-label=${`Доступ: ${p.display_name}`} value=${p.manual ? p.held || p.access : 'auto'} onChange=${async (e) => {
            const el = e.target;
            if (!await change(p, el.value)) el.value = p.manual ? p.held || p.access : 'auto';
          }}>
            <option value="auto">По роли Discord</option><option value="viewer">Участник</option>
            ${isOwner && html`<option value="admin">Админ</option>`}
            <option value="pending">Закрыть доступ</option></select>`}
      </li>`;
    })}</ul>
  </div>`;
}

/* Ранги */
function Ranks({ st, isOwner }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#c96a3a');
  const s = st.settings;
  const roles = [...st.discord_roles].sort((a, b) => b.position - a.position);
  const roleOf = new Map(roles.map((r) => [r.id, r]));
  const used = new Set(st.ranks.map((r) => r.discord_role_id).filter(Boolean));
  const count = (r) => st.players.filter((p) => p.rank_id === r.id && !p.main_id).length;
  const holders = (r) => st.discord_members.filter((m) => m.roles.includes(r.discord_role_id)).length;
  const edit = (r, patch) => attempt(() => store.update('ranks', { id: r.id }, patch), 'Ранг сохранён');
  const refresh = () => Promise.all([store.load?.('players'), store.load?.('profiles')]).catch(fail);
  const reorder = async (ids) => {
    for (const [i, id] of ids.entries()) if (st.ranks.find((r) => r.id === id)?.sort !== i) await store.update('ranks', { id }, { sort: i });
    await refresh();
  };
  const lift = (i) => attempt(() => {
    const ids = st.ranks.map((r) => r.id);
    [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
    return reorder(ids);
  });
  const add = async (e) => {
    e.preventDefault();
    if (name.trim() && await attempt(() => store.insert('ranks', { name: name.trim(), color, sort: st.ranks.length }), 'Ранг добавлен')) setName('');
  };
  // Новый ранг встаёт на то же место, что и роль в Discord
  const addRole = (role) => attempt(async () => {
    const [made] = await store.insert('ranks', { name: role.name.slice(0, 40), color: role.color || '#b9a58c', sort: st.ranks.length, discord_role_id: role.id });
    const ids = st.ranks.map((r) => r.id);
    const at = st.ranks.findIndex((r) => (roleOf.get(r.discord_role_id)?.position ?? Infinity) < role.position);
    ids.splice(at < 0 ? ids.length : at, 0, made.id);
    await reorder(ids);
  }, 'Ранг добавлен. Доступ к сайту он пока не даёт');
  return html`<div class="block">
    <p class="muted">Ранг показывает роль в клане и может открывать сайт. Если ролей несколько, человек получит ранг, который стоит выше, и самый широкий доступ.</p>
    ${s.discord_error ? html`<p class="notice">${s.discord_error}.</p>` : s.discord_synced_at && html`<p class="muted">Сервер ${s.discord_guild_name}, данные на ${fmtDate(s.discord_synced_at)}.</p>`}
    ${!s.discord_can_edit && !s.discord_error && html`<${NeedRights} />`}
    <ul class="cards">${st.ranks.map((r, i) => {
      const locked = r.access === 'admin' && !isOwner;
      return html`<li key=${r.id} class="panel rank-row">
        <input type="color" aria-label=${`Цвет: ${r.name}`} value=${r.color} disabled=${locked} onChange=${(e) => edit(r, { color: e.target.value })} />
        <input class="rank-input" aria-label="Название ранга" maxlength="40" value=${r.name} disabled=${locked} onChange=${(e) => {
          const v = e.target.value.trim();
          if (v && v !== r.name) edit(r, { name: v }); else e.target.value = r.name;
        }} />
        <button class="icon-btn" disabled=${!i || locked} title="Поднять выше" aria-label=${`Поднять выше: ${r.name}`} onClick=${() => lift(i)}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 10l5-5 5 5" stroke="currentColor" stroke-width="1.8" fill="none" /></svg></button>
        <div class="rank-line">
          <label class="mini"><span>Роль Discord</span><select disabled=${locked} value=${r.discord_role_id || ''} onChange=${async (e) => { if (await edit(r, { discord_role_id: e.target.value || null })) refresh(); }}>
            <option value="">Без роли</option>
            ${roles.filter((d) => d.id === r.discord_role_id || !used.has(d.id)).map((d) => html`<option value=${d.id}>${d.name}</option>`)}</select></label>
          <label class="mini"><span>Доступ к сайту</span><select disabled=${locked || !r.discord_role_id} value=${r.access || ''} onChange=${async (e) => { const el = e.target; if (await edit(r, { access: el.value || null })) refresh(); else el.value = r.access || ''; }}>
            <option value="">Не даёт</option><option value="viewer">Просмотр</option>${(isOwner || r.access === 'admin') && html`<option value="admin">Админ</option>`}</select></label>
          <span class="muted rank-count">${r.discord_role_id ? `${people(holders(r))} в Discord` : people(count(r))}</span>
          ${!locked && html`<${Confirm} ask="Удалить" sure="Точно удалить" onYes=${() => attempt(() => store.remove('ranks', { id: r.id }), 'Ранг удалён').then(refresh)} />`}
        </div></li>`;
    })}</ul>
    ${roles.length > 0 && html`<label class="field rank-from"><span>Добавить ранг из роли Discord</span>
      <select value="" onChange=${(e) => { const role = roleOf.get(e.target.value); e.target.value = ''; if (role) addRole(role); }}>
        <option value="">Выбери роль</option>
        ${roles.filter((d) => !used.has(d.id)).map((d) => html`<option value=${d.id}>${d.name}</option>`)}</select></label>`}
    <form class="rank-add" onSubmit=${add}>
      <input type="color" aria-label="Цвет нового ранга" value=${color} onInput=${(e) => setColor(e.target.value)} />
      <input aria-label="Название нового ранга" placeholder="Ранг без Discord" maxlength="40" value=${name} onInput=${(e) => setName(e.target.value)} />
      <button class="btn">Добавить ранг</button></form>
  </div>`;
}

/* Главная страница */
// Черновик на главную не попадает, пока его не сохранят
const DRAFT = `Мы SPQR, Сенат и народ Рима на картах Rust.

Мы играем вместе. База, лут и рейды общие: один рубит дерево, другой держит крышу, и оба нужны.

Мы держим слово. Обещал прийти на вайп, приходи. Нет времени, скажи честно и уйди в резерв, а потом возвращайся.

Мы уважаем своих. Спорим в штабе, в бою слушаем ведущего.

Мы не прощаем предательства. Кто вынес лут или открыл дверь чужим, остаётся врагом народа навсегда.`;

function HomeEditor({ st }) {
  const { site, news, channels } = st.pub;
  const [form, setForm] = useState({ tagline: site.tagline, about: site.about, manifest: site.manifest || '', banner_url: site.banner_url || '', join_url: site.join_url || '', wipe_time: site.wipe_time || '' });
  const [url, setUrl] = useState('');
  const [post, setPost] = useState(null);
  const field = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.target.value }) });
  const save = (e) => {
    e.preventDefault();
    let join = form.join_url.trim();
    if (join && !/^https?:\/\//.test(join)) join = `https://${join}`;
    join = join.replace(/^http:/, 'https:');
    return attempt(() => store.update('site', { id: true }, { tagline: form.tagline.trim(), about: form.about.trim(), manifest: form.manifest.trim(), banner_url: form.banner_url.trim() || null, join_url: join || null, wipe_time: form.wipe_time || null }), 'Главная сохранена');
  };
  const addChannel = (e) => {
    e.preventDefault();
    const clean = parseChannel(url);
    if (!clean) return fail(new Error('Нужна ссылка вида youtube.com/@имя'));
    return attempt(async () => {
      await store.insert('channels', { url: clean, sort: channels.length });
      setUrl('');
      store.syncYoutube().catch(fail);
    }, 'Канал добавлен');
  };
  return html`<div class="home-editor">
    <p class="muted">Эту страницу видят все. <a href="#/">Посмотреть</a></p>
    <form class="block panel" onSubmit=${save}><h2>О клане</h2>
      <label class="field"><span>Строка под названием</span><input maxlength="120" required ...${field('tagline')} /></label>
      <label class="field"><span>Рассказ о клане</span><textarea rows="6" maxlength="3000" ...${field('about')}></textarea></label>
      <label class="field"><span>Манифест</span><textarea rows="9" maxlength="6000" ...${field('manifest')}></textarea><small>Встанет рядом со штандартом. Пустая строка начинает новый абзац.</small>
        ${!form.manifest.trim() && html`<button type="button" class="link" onClick=${() => setForm({ ...form, manifest: DRAFT })}>Вставить черновик</button>`}</label>
      <label class="field"><span>Свой штандарт: ссылка на картинку</span><input inputmode="url" placeholder="https://…" ...${field('banner_url')} /><small>Если пусто, показываем нарисованный штандарт SPQR.</small></label>
      <label class="field"><span>Приглашение в Discord клана</span><input inputmode="url" placeholder="https://discord.gg/…" ...${field('join_url')} />
        <small>На главной появится кнопка «Наш Discord». Если пусто, кнопки не будет.</small></label>
      <label class="field"><span>Время глобального вайпа по Москве</span><input type="time" ...${field('wipe_time')} />
        <small>Если пусто, берётся расписание Facepunch: 19:00 по Лондону. Это 22:00 МСК зимой и 21:00 МСК летом.</small></label>
      <button class="btn btn-main">Сохранить</button></form>
    <div class="block panel"><h2>YouTube</h2>
      <ul class="rows">${channels.map((c) => html`<li class="row" key=${c.id}><span class="who who-static"><${Avatar} src=${c.avatar_url} name=${c.title || 'Y'} /><span class="who-text"><span class="who-name">${c.title || c.url.split('/').pop()}</span>
        <span class=${`who-sub ${c.error ? 'gone' : ''}`}>${c.error || c.url.replace('https://www.', '')}</span></span></span>
        <${Confirm} ask="Убрать" sure="Точно убрать" onYes=${() => attempt(() => store.remove('channels', { id: c.id }), 'Канал убран')} /></li>`)}</ul>
      <form class="inline-form" onSubmit=${addChannel}><input aria-label="Ссылка на канал" placeholder="https://www.youtube.com/@канал" value=${url} onInput=${(e) => setUrl(e.target.value)} /><button class="btn">Добавить канал</button></form></div>
    <div class="block panel"><div class="page-head"><h2>Новости</h2><div class="head-actions"><button class="btn" onClick=${() => setPost({ title: '', body: '' })}>Написать новость</button></div></div>
      ${!news.length && html`<p class="muted">Новостей пока нет.</p>`}
      <ul class="rows">${news.map((n) => html`<li class="row" key=${n.id}><span class="who-text news-line"><span class="who-name">${n.title}</span><span class="who-sub">${fmtDay(n.published_at)}</span></span>
        <button class="btn btn-quiet" onClick=${() => setPost(n)}>Изменить</button>
        <${Confirm} ask="Удалить" sure="Точно удалить" onYes=${() => attempt(() => store.remove('news', { id: n.id }), 'Новость удалена')} /></li>`)}</ul></div>
    ${post && html`<${PostDialog} post=${post} onClose=${() => setPost(null)} />`}
  </div>`;
}

function PostDialog({ post, onClose }) {
  const [title, setTitle] = useState(post.title);
  const [body, setBody] = useState(post.body);
  const save = async (e) => {
    e.preventDefault();
    const row = { title: title.trim(), body: body.trim() };
    if (!row.title) return;
    if (await attempt(() => (post.id ? store.update('news', { id: post.id }, row) : store.insert('news', row)), post.id ? 'Новость сохранена' : 'Новость опубликована')) onClose();
  };
  return html`<${Dialog} title=${post.id ? 'Изменить новость' : 'Новая новость'} onClose=${onClose} wide><form onSubmit=${save}>
    <label class="field"><span>Заголовок</span><input maxlength="140" required autofocus value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
    <label class="field"><span>Текст</span><textarea rows="9" maxlength="8000" value=${body} onInput=${(e) => setBody(e.target.value)}></textarea><small>Пустая строка начинает новый абзац. Ссылки https:// станут кликабельными.</small></label>
    <div class="actions"><button class="btn btn-main">${post.id ? 'Сохранить' : 'Опубликовать'}</button></div></form></${Dialog}>`;
}

/* Надбавка */
const UPKEEP = [['free_players', 'Игроков без надбавки', 1], ['mid_players', 'Следующих игроков по первой ставке', 1],
  ['mid_rate', 'Первая ставка, % за каждого', 0.5], ['high_rate', 'Вторая ставка, % за каждого', 0.5], ['max_percent', 'Максимум, %', 1]];

function Upkeep({ s }) {
  const [form, setForm] = useState(() => Object.fromEntries(UPKEEP.map(([k]) => [k, s[k]])));
  const changed = UPKEEP.some(([k]) => Number(form[k]) !== Number(s[k]));
  const save = (e) => {
    e.preventDefault();
    return attempt(() => store.update('settings', { id: true }, Object.fromEntries(UPKEEP.map(([k]) => [k, Number(form[k])]))), 'Расчёт сохранён');
  };
  return html`<div class="block narrow">
    <p class="muted">Правила обычного сервера: 4 бесплатно, 6 по 2%, дальше по 4%, максимум 300%. Меняй, если на вашем сервере другие.</p>
    <form class="upkeep-form panel" onSubmit=${save}>
      ${UPKEEP.map(([k, label, step]) => html`<label class="field" key=${k}><span>${label}</span>
        <input type="number" min="0" step=${step} required value=${form[k]} onInput=${(e) => setForm({ ...form, [k]: e.target.value })} /></label>`)}
      <button class="btn btn-main" disabled=${!changed}>Сохранить расчёт</button></form>
  </div>`;
}
