import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import {
  store, attempt, fail, toast, byName, PageHead, Dialog, Busy, Confirm, Avatar, Title, Status, Who, Where, Bans, Search, hours, CopyId, WriteTo, ic,
} from './ui.js';
import {
  parseSteamList, parseDiscord, parseBattlemetrics, playerName, playerAvatar, tgLine, matchPerson, roster, mainOf, accountsWord, plural, fmt, ago,
} from './logic.js';
import { SteamDesk } from './steam.js';
import { PlayHistory } from './sessions.js';
import { PlayerGames } from './games.js';
import { StatusPanel, Standing } from './status.js';
import { ChronicleSide } from './chronicle.js';

const nextPage = 100;

function Row({ p, rank, open, isAdmin }) {
  return html`<li class="row">
    <${Who} p=${p} rank=${rank} onOpen=${() => open(p.id)} tag=${p.more && accountsWord(p.more.length + 1)} sub=${p.side === 'guest' ? html`<span class="guest">Не в клане</span><${Status} p=${p} />` : undefined} />
    ${isAdmin && html`<${Where} p=${p} />`}
    <span class="cell-hours" title="Во всех играх Steam за последние 2 недели">${p.steam_hours_2w != null && html`${hours(p.steam_hours_2w)}<small> за 2 нед.</small>`}</span>
    <span class="cell-hours" title="Всего в Rust">${p.rust_hours != null && html`${hours(p.rust_hours)}<small> в Rust</small>`}</span>
    <${Bans} p=${p} />
    <${CopyId} id=${p.steam_id} />
  </li>`;
}

export function PlayersPage({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [rank, setRank] = useState('');
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(nextPage);
  useEffect(() => { if (isAdmin) store.syncBm().catch(() => {}); }, []);
  const ranks = new Map(st.ranks.map((r) => [r.id, r]));
  // Сюда входят и те, кто сам привязал Steam, но в клан ещё не принят
  const clan = roster(st.players);
  const inRank = (p, r) => (r === 'guest' ? p.side === 'guest' : r === 'none' ? !p.rank_id && p.side === 'clan' : p.rank_id === r);
  const fits = (p) => !rank || inRank(p, rank), num = (r) => clan.filter((p) => inRank(p, r)).length;
  const shown = clan.filter((p) => matchPerson(p, q) && fits(p)).sort((a, b) => (a.side === 'guest') - (b.side === 'guest') || byName(a, b));
  return html`<section>
    <${PageHead} title="Игроки" count=${clan.length} lead=${isAdmin ? 'Все, кто играет с кланом. Статус и сервер видят только админы.' : 'Все, кто играет с кланом. Часы обновляются из Steam.'}>
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setAdding(true)}>Добавить игроков</button>`}</${PageHead}>
    ${!st.steamKey && isAdmin && html`<p class="notice">Ключ Steam ещё не подключён, поэтому ники и аватары не загружаются. SteamID уже можно добавлять.</p>`}
    <div class="with-feed"><div class="feed-main">${clan.length > 0 && html`<div class="filters">
      <${Search} value=${q} onInput=${setQ} label="Ник, SteamID или ссылка на профиль" />
      <select aria-label="Ранг" value=${rank} onChange=${(e) => setRank(e.target.value)}>
        <option value="">Все ранги</option>
        ${st.ranks.map((r) => html`<option value=${r.id}>${r.name}: ${num(r.id)}</option>`)}
        <option value="none">Без ранга: ${num('none')}</option>${num('guest') > 0 && html`<option value="guest">Не в клане: ${num('guest')}</option>`}</select>
      <p class="muted filters-num" aria-live="polite">${shown.length === clan.length ? `Всего ${clan.length}` : `Показано ${shown.length} из ${clan.length}`}</p>
    </div>`}
    ${!clan.length ? html`<div class="empty"><p>${isAdmin ? 'Вставь SteamID или ссылки на профили, можно сразу списком. Другой путь: открой вкладку Discord и привяжи Steam к участнику сервера.' : 'Админ ещё не добавил игроков.'}</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск или ранг.</p>`
      : html`<div class=${`panel list-panel ${isAdmin ? '' : 'roster-plain'}`}><div class="list-head roster-head" aria-hidden="true"><span>Игрок</span>${isAdmin && html`<span>Сервер</span>`}<span>За 2 недели</span><span>В Rust</span><span>Баны</span><span>SteamID</span></div>
        <ul class="rows people roster">${shown.slice(0, limit).map((p) => html`<${Row} key=${p.id} p=${p} rank=${ranks.get(p.rank_id)} open=${open} isAdmin=${isAdmin} />`)}</ul></div>`}
    ${shown.length > limit && html`<button class="btn more" onClick=${() => setLimit(limit + nextPage)}>Показать ещё ${Math.min(nextPage, shown.length - limit)}</button>`}</div><${ChronicleSide} st=${st} isAdmin=${isAdmin} /></div>
    ${adding && html`<${AddPeople} st=${st} onClose=${() => setAdding(false)} />`}
  </section>`;
}

function AddPeople({ st, onClose }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(null);
  const parsed = useMemo(() => parseSteamList(text), [text]);
  const total = parsed.ids.length + parsed.names.length;
  const save = async () => {
    setProblem(null);
    const ids = new Set(parsed.ids);
    const lost = [...parsed.bad];
    if (parsed.names.length) {
      const found = await attempt(() => store.resolveNames(parsed.names));
      if (!found) return;
      for (const n of parsed.names) found[n] ? ids.add(found[n]) : lost.push(`steamcommunity.com/id/${n}`);
    }
    if (ids.size) {
      const other = [...ids].filter((x) => st.blacklist.some((e) => e.steam_id === x || e.accounts.some((a) => a.steam_id === x))).length;
      const added = await attempt(() => store.addPlayers([...ids]));
      if (!added) return;
      const same = ids.size - added.length - other;
      toast([`Добавлено: ${added.length}`, same && `уже были в списке: ${same}`, other && `не добавлены, это враги народа: ${other}`].filter(Boolean).join(', '));
      if (added.length) attempt(() => store.syncSteam(added.map((a) => a.steam_id))).then(() => Promise.allSettled([store.syncStats(true), store.syncGames()]));
    }
    if (lost.length) { setProblem(lost); setText(lost.join('\n')); } else onClose();
  };
  return html`<${Dialog} title="Добавить игроков" onClose=${onClose}>
    <label class="field"><span>SteamID или ссылки на профили</span>
      <textarea rows="6" autofocus spellcheck="false" value=${text} onInput=${(e) => setText(e.target.value)}
        placeholder=${'76561190000000000\nhttps://steamcommunity.com/id/nickname'}></textarea>
      <small>Можно сразу несколько: через пробел, запятую или с новой строки.</small></label>
    ${problem && html`<p class="notice">Не удалось распознать: ${problem.length}. Исправь эти строки или закрой окно. Остальные уже добавлены.</p>`}
    <div class="actions"><span class="muted">${total ? `Распознано: ${total}` : ''}${parsed.bad.length ? `${total ? ', н' : 'Н'}е распознано: ${parsed.bad.length}` : ''}</span>
      <${Busy} class="btn btn-main" disabled=${!total} onClick=${save}>Добавить игроков</${Busy}></div>
  </${Dialog}>`;
}

function Servers({ p, st, isAdmin }) {
  const [all, setAll] = useState(false);
  if (!p.bm_id) return null;
  const list = p.bm_servers || [];
  return html`<section class="servers"><h3>Серверы по BattleMetrics</h3>
    ${p.bm_error && html`<p class="notice">${p.bm_error}.</p>`}
    ${!list.length && !p.bm_error && html`<p class="muted">${!st.bmToken ? (isAdmin ? 'Данные появятся, когда подключим токен BattleMetrics.' : 'Данных пока нет.') : p.bm_synced_at ? 'BattleMetrics не видел этого человека на серверах Rust.' : 'Загружаю…'}</p>`}
    ${list.length > 0 && html`<table><thead><tr><th>Сервер</th><th>Наиграно</th><th>Последний раз</th></tr></thead>
      <tbody>${list.slice(0, all ? 25 : 5).map((s) => html`<tr key=${s.id}><td>${s.name}</td><td>${hours(s.hours)}</td>
        <td>${s.online ? html`<span class="status-rust">Сейчас играет</span>` : s.last ? ago(s.last) : ''}</td></tr>`)}</tbody></table>
      ${list.length > 5 && !all && html`<button class="act" onClick=${() => setAll(true)}>${ic('down')}Показать все серверы (${list.length})</button>`}`}
  </section>`;
}

/* Все Steam одного человека */
function Accounts({ group, p, open }) {
  const [sum] = roster(group);
  return html`<section class="accounts"><h3>Аккаунты Steam <span class="head-count">${group.length}</span></h3>
    <ul>${group.map((x) => html`<li key=${x.id}><button type="button" class=${`account ${x.id === p.id ? 'account-on' : ''}`} disabled=${x.id === p.id} onClick=${() => open(x.id)}>
      <${Avatar} src=${x.avatar_url} name=${x.nickname || x.steam_id} key=${x.avatar_url} /><span class="who-text"><span class="who-name">${x.nickname || x.steam_id}</span>
        <span class="who-sub">${x.main_id ? 'Дополнительный' : 'Основной'}<${Status} p=${x} /></span></span>
      <span class="account-hours">${x.rust_hours != null ? `${hours(x.rust_hours)} в Rust` : x.synced_at ? 'Часы не видны' : 'Загружается'}</span></button></li>`)}</ul>
    ${sum.rust_hours != null && html`<p class="muted">Вместе: ${hours(sum.rust_hours)} в Rust${sum.steam_hours != null ? `, ${hours(sum.steam_hours)} в Steam` : ''}.</p>`}
  </section>`;
}

export function PlayerCard({ st, id, isAdmin, isOwner, onClose, open: openPlayer, openMember, openBan, openStatus }) {
  const p = st.players.find((x) => x.id === id);
  const [form, setForm] = useState(() => p && ({ alias: p.alias || '', rank_id: p.rank_id || '', discord: p.discord_id || '', bm: p.bm_id ? `https://www.battlemetrics.com/players/${p.bm_id}` : '', note: p.note || '' }));
  const [picking, setPicking] = useState(false);
  useEffect(() => { if (!p) onClose(); }, [!p]);
  useEffect(() => { if (p?.bm_id && isAdmin) store.syncBm([p.id]).catch(() => {}); }, [p?.bm_id]);
  if (!p) return null;
  const rank = st.ranks.find((r) => r.id === p.rank_id);
  const member = st.discord_members.find((m) => m.id === p.discord_id);
  const main = mainOf(st.players, p), group = st.players.filter((x) => x.id === main.id || x.main_id === main.id);
  const names = new Map(st.buildings.map((b) => [b.id, b.name]));
  const homes = st.authorizations.filter((a) => a.player_id === p.id && names.has(a.building_id));
  const field = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.target.value }) });
  const save = async () => {
    const d = parseDiscord(form.discord);
    if (d.bad) return toast('Нужен числовой ID Discord или ссылка вида discord.com/users/…', { error: true });
    const bm = parseBattlemetrics(form.bm);
    if (bm.bad) return toast('Нужна ссылка вида battlemetrics.com/players/123456', { error: true });
    const patch = { alias: form.alias.trim() || null, discord_id: d.id, bm_id: bm.id, note: form.note.trim() || null };
    if (!d.id || !p.discord_id) patch.rank_id = form.rank_id || null;
    // Discord и ранг у дополнительного аккаунта общие с основным
    if (p.main_id) { delete patch.discord_id; delete patch.rank_id; }
    if (await attempt(() => store.update('players', { id: p.id }, patch), 'Карточка сохранена') && bm.id && bm.id !== p.bm_id) store.syncBm([p.id]).catch(fail);
  };
  return html`<${Dialog} title=${playerName(p)} onClose=${onClose} wide>
    ${p.side === 'guest' && html`<div class="notice guest-note"><p>Привязал свой Steam на сайте, но в клан не принят.${isAdmin ? ' Доступ к базе открывается отдельно, в настройках.' : ''}</p>
      ${isAdmin && html`<${Busy} class="btn" onClick=${() => attempt(() => store.update('players', { id: p.id }, { side: 'clan' }), 'Добавлен в клан')}>Добавить в клан</${Busy}>`}</div>`}
    ${p.main_id && html`<p class="notice">Дополнительный аккаунт. Основной: <button class="name" onClick=${() => openPlayer(main.id)}>${playerName(main)}</button></p>`}
    <div class="card-top">
      <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} />
      <dl class="facts">
        ${p.nickname && !p.main_id && p.discord_id && html`<div><dt>Ник в Steam</dt><dd>${p.nickname}</dd></div>`}
        ${member ? html`<div><dt>Статус в клане</dt><dd><${Standing} st=${st} m=${member} /></dd></div>` : html`<div><dt>Ранг</dt><dd>${rank ? html`<${Title} name=${rank.name} color=${rank.color} />` : 'Без ранга'}</dd></div>`}
        ${isAdmin && html`<div><dt>Сейчас</dt><dd><${Status} p=${p} /></dd></div>`}
        ${p.server_addr && html`<div><dt>Сервер сейчас</dt><dd>${p.server_name || p.server_addr}</dd></div>`}
        <div><dt>За 2 недели</dt><dd>${p.steam_hours_2w != null ? html`${hours(p.steam_hours_2w)} в Steam${p.rust_hours_2w != null && html`, из них ${hours(p.rust_hours_2w)} в Rust`}` : 'Скрыто настройками Steam'}</dd></div>
        <div><dt>Всего</dt><dd>${p.steam_hours != null || p.rust_hours != null ? [p.steam_hours != null && `${hours(p.steam_hours)} в Steam`, p.rust_hours != null && `${hours(p.rust_hours)} в Rust`].filter(Boolean).join(', ') : 'Скрыто настройками Steam'}</dd></div>
        ${p.vac_bans != null && html`<div><dt>Баны</dt><dd>${p.vac_bans || p.game_bans ? html`<${Bans} p=${p} />, последний ${p.days_since_ban} дн. назад` : 'Нет'}</dd></div>`}
        ${p.steam_created_at && html`<div><dt>Аккаунт создан</dt><dd>${new Date(p.steam_created_at).getFullYear()}</dd></div>`}
        ${st.tgNames?.[p.discord_id] && html`<div><dt>Telegram</dt><dd>${tgLine(st.tgNames[p.discord_id])}</dd></div>`}
        <div><dt>SteamID</dt><dd><${CopyId} id=${p.steam_id} /></dd></div>
        ${p.discord_id && html`<div><dt>Discord</dt><dd>${member ? html`<button class="name" onClick=${() => openMember(member.id)}>${member.nick}</button>` : p.discord_nick || p.discord_id}${p.in_discord === false && html`, <span class="gone">нет на сервере</span>`}</dd></div>`}
        ${homes.length > 0 && html`<div><dt>Авторизован</dt><dd class="homes">${homes.map((a) => html`<a class="act" key=${a.building_id} href=${`#/auth/${a.building_id}`}>${ic('auth')}${names.get(a.building_id)}</a>`)}</dd></div>`}
        ${!isAdmin && p.note && html`<div><dt>Заметка</dt><dd class="note">${p.note}</dd></div>`}
      </dl>
    </div>
    ${group.length > 1 && html`<${Accounts} group=${group} p=${p} open=${openPlayer} />`}
    ${p.discord_id && html`<${WriteTo} id=${p.discord_id} isAdmin=${isAdmin} />`}
    <p class="card-links">
      <a class="act" href=${`https://steamcommunity.com/profiles/${p.steam_id}`} target="_blank" rel="noopener noreferrer">${ic('ext')}Steam</a>
      ${p.bm_id ? html`<a class="act" href=${`https://www.battlemetrics.com/players/${p.bm_id}`} target="_blank" rel="noopener noreferrer">${ic('ext')}BattleMetrics</a>`
        : isAdmin && p.nickname && html`<a class="act" href=${`https://www.battlemetrics.com/players?${new URLSearchParams({ 'filter[search]': p.nickname })}`} target="_blank" rel="noopener noreferrer">${ic('ext')}Искать на BattleMetrics</a>`}
    </p>
    ${isAdmin && html`<${SteamDesk} st=${st} p=${p} isOwner=${isOwner} />`}
    <${PlayerGames} st=${st} p=${p} />
    ${isAdmin && html`<${PlayHistory} st=${st} p=${p} />`}
    ${isAdmin && html`<${Servers} p=${p} st=${st} isAdmin=${isAdmin} />`}
    ${isAdmin && html`<div class="card-form">
      ${!p.discord_id && html`<label class="field"><span>Имя на сайте</span><input maxlength="60" placeholder=${p.nickname || 'Как в Steam'} ...${field('alias')} /></label>`}
      ${p.main_id ? null : p.discord_id ? html`<div class="field"><span>Ранг</span><p class="muted">Берётся из ролей Discord. ${member && html`<button class="act" onClick=${() => openMember(member.id)}>${ic('discord')}Изменить роли</button>`}</p></div>`
        : html`<label class="field"><span>Ранг</span><select value=${form.rank_id} onChange=${(e) => setForm({ ...form, rank_id: e.target.value })}>
            <option value="">Без ранга</option>${st.ranks.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></label>`}
      <label class="field field-full"><span>Ссылка на BattleMetrics</span><input inputmode="url" placeholder="https://www.battlemetrics.com/players/123456" ...${field('bm')} /></label>
      ${!p.main_id && html`<div class="field field-full"><label class="field"><span>Discord: ID или ссылка на профиль</span><input inputmode="url" placeholder="123456789012345678" ...${field('discord')} /></label>
        ${picking ? html`<${MemberPicker} st=${st} self=${p.id} hint=${p.nickname} onPick=${(m) => { setForm({ ...form, discord: m.id }); setPicking(false); }} />`
          : st.discord_members.length > 0 && html`<button type="button" class="act" onClick=${() => setPicking(true)}>${ic('discord')}Выбрать с сервера Discord</button>`}</div>`}
      <label class="field field-full"><span>Заметка</span><textarea rows="3" maxlength="2000" ...${field('note')}></textarea></label>
    </div>
    <div class="actions">
      <div class="actions-left">${isOwner && html`<${Confirm} ask="Удалить из базы" sure="Удалить вместе со статистикой" onYes=${() => attempt(() => store.removePlayer(p.id), 'Удалён из базы, Steam отвязан. Вернуться можно, привязав Steam заново')} />`}</div>
      <${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div>`}
    ${isAdmin && !p.main_id && html`<${StatusPanel} st=${st} member=${member} isOwner=${isOwner} openStatus=${openStatus}
      onEnemy=${() => openBan({ steam_id: p.steam_id, discord_id: p.discord_id, name: playerName(p), avatar: playerAvatar(p) })} />`}
  </${Dialog}>`;
}

const low = (s) => (s || '').toLowerCase();

function MemberPicker({ st, self, hint, onPick }) {
  const [q, setQ] = useState('');
  const taken = new Set(st.players.filter((p) => p.id !== self && p.main_id !== self && p.discord_id).map((p) => p.discord_id));
  const has = (m, t) => low(m.nick).includes(t) || low(m.username).includes(t);
  const near = low(hint);
  const found = st.discord_members.filter((m) => !taken.has(m.id) && has(m, low(q.trim())))
    .sort((a, b) => (near ? has(b, near) - has(a, near) : 0) || a.nick.localeCompare(b.nick, 'ru'));
  return html`<div class="members">
    <${Search} value=${q} onInput=${setQ} label="Ник в Discord" autofocus />
    <ul class="picker-rows">${found.slice(0, 40).map((m) => html`<li key=${m.id}><button type="button" class="pick" onClick=${() => onPick(m)}>
      <${Avatar} src=${m.avatar_url} name=${m.nick} /><span class="who-text"><span class="who-name">${m.nick}</span><span class="who-sub">${m.username}</span></span>
      <span class="pick-action">Выбрать</span></button></li>`)}</ul>
    ${found.length > 40 && html`<p class="muted">Показаны первые 40 из ${found.length}. Уточни поиск.</p>`}
    ${!found.length && html`<p class="muted">Свободных участников с таким ником нет.</p>`}
  </div>`;
}
