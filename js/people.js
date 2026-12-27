import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import {
  store, attempt, fail, toast, byName, Dialog, Busy, Confirm, Avatar, Rank, Status, Who, Where, Bans, Search, hours, copy,
} from './ui.js';
import {
  parseSteamList, parseDiscord, parseBattlemetrics, playerName, playerAvatar, matchPlayer, plural, fmt, ago,
} from './logic.js';

const nextPage = 100;

function Row({ p, rank, open, enemy }) {
  return html`<li class="row">
    <${Who} p=${p} rank=${rank} onOpen=${() => open(p.id)} />
    <${Where} p=${p} />
    <span class="cell-hours" title="Во всех играх Steam за последние 2 недели">${p.steam_hours_2w != null && html`${hours(p.steam_hours_2w)}<small> за 2 нед.</small>`}</span>
    <span class="cell-hours" title="Всего в Rust">${p.rust_hours != null && html`${hours(p.rust_hours)}<small> в Rust</small>`}</span>
    ${enemy ? html`<span class="cell-bm">${p.bm_id && html`<a href=${`https://www.battlemetrics.com/players/${p.bm_id}`} target="_blank" rel="noopener noreferrer">BattleMetrics</a>`}</span>` : null}
    <${Bans} p=${p} />
    <button class="steamid" title="Скопировать SteamID" onClick=${() => copy(p.steam_id)}>${p.steam_id}</button>
  </li>`;
}

export function PlayersPage({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [rank, setRank] = useState('');
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(nextPage);
  useEffect(() => { store.syncBm().catch(() => {}); }, []);
  const ranks = new Map(st.ranks.map((r) => [r.id, r]));
  const clan = st.players.filter((p) => p.side === 'clan');
  const shown = clan.filter((p) => matchPlayer(p, q) && (!rank || (rank === 'none' ? !p.rank_id : p.rank_id === rank))).sort(byName);
  return html`<section>
    <header class="page-head"><h1>Игроки</h1><span class="head-count">${clan.length}</span>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-main" onClick=${() => setAdding(true)}>Добавить игроков</button></div>`}</header>
    ${!st.steamKey && isAdmin && html`<p class="notice">Ключ Steam ещё не подключён, поэтому ники и аватары не загружаются. SteamID уже можно добавлять.</p>`}
    ${clan.length > 0 && html`<div class="filters">
      <${Search} value=${q} onInput=${setQ} label="Ник, SteamID или ссылка на профиль" />
      <select aria-label="Ранг" value=${rank} onChange=${(e) => setRank(e.target.value)}>
        <option value="">Все ранги</option>
        ${st.ranks.map((r) => html`<option value=${r.id}>${r.name}</option>`)}
        <option value="none">Без ранга</option></select>
    </div>`}
    ${!clan.length ? html`<div class="empty"><p>${isAdmin ? 'Вставь SteamID или ссылки на профили, можно сразу списком. Другой путь: открой вкладку Discord и привяжи Steam к участнику сервера.' : 'Админ ещё не добавил игроков.'}</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск или ранг.</p>`
      : html`<ul class="rows people">${shown.slice(0, limit).map((p) => html`<${Row} key=${p.id} p=${p} rank=${ranks.get(p.rank_id)} open=${open} />`)}</ul>`}
    ${shown.length > limit && html`<button class="btn more" onClick=${() => setLimit(limit + nextPage)}>Показать ещё ${Math.min(nextPage, shown.length - limit)}</button>`}
    ${adding && html`<${AddPeople} st=${st} side="clan" onClose=${() => setAdding(false)} />`}
  </section>`;
}

export function EnemiesPage({ st, isAdmin, open }) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => { store.syncBm().catch((e) => { if (isAdmin) fail(e); }); }, []);
  const all = st.players.filter((p) => p.side === 'enemy');
  const shown = all.filter((p) => matchPlayer(p, q)).sort(byName);
  const groups = new Map();
  for (const p of shown) {
    const k = p.enemy_clan || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const order = [...groups.keys()].sort((a, b) => !a - !b || a.localeCompare(b, 'ru'));
  return html`<section>
    <header class="page-head"><h1>Враги народа</h1><span class="head-count">${all.length}</span>
      ${isAdmin && html`<div class="head-actions"><button class="btn btn-main" onClick=${() => setAdding(true)}>Добавить врагов</button></div>`}</header>
    ${!st.bmToken && isAdmin && html`<p class="notice">Токен BattleMetrics ещё не подключён. Ссылки сохраняются, а серверы и время игры появятся после подключения.</p>`}
    ${all.length > 0 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник, SteamID или клан" /></div>`}
    ${!all.length ? html`<div class="empty"><p>${isAdmin ? 'Список пуст. Вставь SteamID или ссылки на профили и укажи клан.' : 'Список пуст.'}</p></div>`
      : !shown.length ? html`<p class="muted">Никого не нашлось. Измени поиск.</p>`
      : order.map((k) => html`<div class="enemy-clan" key=${k}><h2>${k || 'Без клана'} <span class="muted">${groups.get(k).length}</span></h2>
        <ul class="rows people">${groups.get(k).map((p) => html`<${Row} key=${p.id} p=${p} open=${open} enemy />`)}</ul></div>`)}
    ${adding && html`<${AddPeople} st=${st} side="enemy" onClose=${() => setAdding(false)} />`}
  </section>`;
}

function ClanInput({ st, value, onInput }) {
  const clans = [...new Set(st.players.map((p) => p.enemy_clan).filter(Boolean))];
  return html`<label class="field"><span>Клан</span><input maxlength="60" list="enemy-clans" value=${value} onInput=${onInput} />
    <datalist id="enemy-clans">${clans.map((c) => html`<option value=${c}></option>`)}</datalist></label>`;
}

function AddPeople({ st, side, onClose }) {
  const [text, setText] = useState('');
  const [clan, setClan] = useState('');
  const [problem, setProblem] = useState(null);
  const enemy = side === 'enemy';
  const label = enemy ? 'Добавить врагов' : 'Добавить игроков';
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
      const other = st.players.filter((p) => ids.has(p.steam_id) && p.side !== side).length;
      const added = await attempt(() => store.addPlayers([...ids], side, enemy ? clan.trim() || null : null));
      if (!added) return;
      const same = ids.size - added.length - other;
      toast([`Добавлено: ${added.length}`, same && `уже были в списке: ${same}`, other && `${enemy ? 'состоят в клане' : 'числятся врагами'}: ${other}`].filter(Boolean).join(', '));
      if (added.length) attempt(() => store.syncSteam(added.map((a) => a.steam_id)));
    }
    if (lost.length) { setProblem(lost); setText(lost.join('\n')); } else onClose();
  };
  return html`<${Dialog} title=${label} onClose=${onClose}>
    <label class="field"><span>SteamID или ссылки на профили</span>
      <textarea rows="6" autofocus spellcheck="false" value=${text} onInput=${(e) => setText(e.target.value)}
        placeholder=${'76561190000000000\nhttps://steamcommunity.com/id/nickname'}></textarea>
      <small>Можно сразу несколько: через пробел, запятую или с новой строки.</small></label>
    ${enemy && html`<${ClanInput} st=${st} value=${clan} onInput=${(e) => setClan(e.target.value)} />`}
    ${problem && html`<p class="notice">Не удалось распознать: ${problem.length}. Исправь эти строки или закрой окно. Остальные уже добавлены.</p>`}
    <div class="actions"><span class="muted">${total ? `Распознано: ${total}` : ''}${parsed.bad.length ? `${total ? ', н' : 'Н'}е распознано: ${parsed.bad.length}` : ''}</span>
      <${Busy} class="btn btn-main" disabled=${!total} onClick=${save}>${label}</${Busy}></div>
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
      ${list.length > 5 && !all && html`<button class="link" onClick=${() => setAll(true)}>Показать все серверы (${list.length})</button>`}`}
  </section>`;
}

export function PlayerCard({ st, id, isAdmin, isOwner, onClose, openMember }) {
  const p = st.players.find((x) => x.id === id);
  const [form, setForm] = useState(() => p && ({ alias: p.alias || '', rank_id: p.rank_id || '', enemy_clan: p.enemy_clan || '', discord: p.discord_id || '', bm: p.bm_id ? `https://www.battlemetrics.com/players/${p.bm_id}` : '', note: p.note || '' }));
  const [picking, setPicking] = useState(false);
  useEffect(() => { if (!p) onClose(); }, [!p]);
  useEffect(() => { if (p?.bm_id) store.syncBm([p.id]).catch(() => {}); }, [p?.bm_id]);
  if (!p) return null;
  const enemy = p.side === 'enemy';
  const rank = st.ranks.find((r) => r.id === p.rank_id);
  const member = st.discord_members.find((m) => m.id === p.discord_id);
  const names = new Map(st.buildings.map((b) => [b.id, b.name]));
  const homes = st.authorizations.filter((a) => a.player_id === p.id && names.has(a.building_id));
  const field = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.target.value }) });
  const save = async () => {
    const d = parseDiscord(form.discord);
    if (d.bad) return toast('Нужен числовой ID Discord или ссылка вида discord.com/users/…', { error: true });
    const bm = parseBattlemetrics(form.bm);
    if (bm.bad) return toast('Нужна ссылка вида battlemetrics.com/players/123456', { error: true });
    const patch = { alias: form.alias.trim() || null, discord_id: d.id, bm_id: bm.id, note: form.note.trim() || null };
    if (enemy) patch.enemy_clan = form.enemy_clan.trim() || null;
    else if (!d.id || !p.discord_id) patch.rank_id = form.rank_id || null;
    if (await attempt(() => store.update('players', { id: p.id }, patch), 'Карточка сохранена') && bm.id && bm.id !== p.bm_id) store.syncBm([p.id]).catch(fail);
  };
  const move = () => attempt(() => store.update('players', { id: p.id }, { side: enemy ? 'clan' : 'enemy' }), enemy ? 'Перенесён в игроки клана' : 'Объявлен врагом народа');
  return html`<${Dialog} title=${playerName(p)} onClose=${onClose} wide>
    <div class="card-top">
      <${Avatar} src=${playerAvatar(p)} name=${playerName(p)} />
      <dl class="facts">
        ${enemy && html`<div><dt>Клан</dt><dd>${p.enemy_clan || 'Не указан'}</dd></div>`}
        ${p.alias && p.nickname && html`<div><dt>Ник в Steam</dt><dd>${p.nickname}</dd></div>`}
        ${!enemy && html`<div><dt>Ранг</dt><dd>${rank ? html`<${Rank} rank=${rank} />` : 'Без ранга'}</dd></div>`}
        <div><dt>Статус</dt><dd><${Status} p=${p} /></dd></div>
        ${p.server_addr && html`<div><dt>Сервер сейчас</dt><dd>${p.server_name || p.server_addr}</dd></div>`}
        <div><dt>За 2 недели</dt><dd>${p.steam_hours_2w != null ? html`${hours(p.steam_hours_2w)} в Steam${p.rust_hours_2w != null && html`, из них ${hours(p.rust_hours_2w)} в Rust`}` : 'Скрыто настройками Steam'}</dd></div>
        <div><dt>Всего</dt><dd>${p.steam_hours != null || p.rust_hours != null ? [p.steam_hours != null && `${hours(p.steam_hours)} в Steam`, p.rust_hours != null && `${hours(p.rust_hours)} в Rust`].filter(Boolean).join(', ') : 'Скрыто настройками Steam'}</dd></div>
        ${p.vac_bans != null && html`<div><dt>Баны</dt><dd>${p.vac_bans || p.game_bans ? html`<${Bans} p=${p} />, последний ${p.days_since_ban} дн. назад` : 'Нет'}</dd></div>`}
        ${p.steam_created_at && html`<div><dt>Аккаунт создан</dt><dd>${new Date(p.steam_created_at).getFullYear()}</dd></div>`}
        <div><dt>SteamID</dt><dd><button class="steamid" title="Скопировать SteamID" onClick=${() => copy(p.steam_id)}>${p.steam_id}</button></dd></div>
        ${p.discord_id && html`<div><dt>Discord</dt><dd>${member ? html`<button class="link" onClick=${() => openMember(member.id)}>${member.nick}</button>` : p.discord_nick || p.discord_id}${enemy ? member && html`, <span class="gone">есть на нашем сервере</span>` : p.in_discord === false && html`, <span class="gone">нет на сервере</span>`}</dd></div>`}
        ${homes.length > 0 && html`<div><dt>Авторизован</dt><dd class="homes">${homes.map((a) => html`<a class="home-link" key=${a.building_id} href=${`#/auth/${a.building_id}`}>${names.get(a.building_id)}</a>`)}</dd></div>`}
        ${!isAdmin && p.note && html`<div><dt>Заметка</dt><dd class="note">${p.note}</dd></div>`}
      </dl>
    </div>
    <p class="card-links">
      <a href=${`https://steamcommunity.com/profiles/${p.steam_id}`} target="_blank" rel="noopener noreferrer">Steam</a>
      ${p.discord_id && html`<a href=${`https://discord.com/users/${p.discord_id}`} target="_blank" rel="noopener noreferrer">Discord</a>`}
      ${p.bm_id ? html`<a href=${`https://www.battlemetrics.com/players/${p.bm_id}`} target="_blank" rel="noopener noreferrer">BattleMetrics</a>`
        : isAdmin && p.nickname && html`<a href=${`https://www.battlemetrics.com/players?${new URLSearchParams({ 'filter[search]': p.nickname })}`} target="_blank" rel="noopener noreferrer">Искать на BattleMetrics</a>`}
    </p>
    <${Servers} p=${p} st=${st} isAdmin=${isAdmin} />
    ${isAdmin && html`<div class="card-form">
      <label class="field"><span>Имя на сайте</span><input maxlength="60" placeholder=${p.nickname || 'Как в Steam'} ...${field('alias')} /></label>
      ${enemy ? html`<${ClanInput} st=${st} value=${form.enemy_clan} onInput=${field('enemy_clan').onInput} />`
        : p.discord_id ? html`<div class="field"><span>Ранг</span><p class="muted">Берётся из ролей Discord. ${member && html`<button class="link" onClick=${() => openMember(member.id)}>Изменить роли</button>`}</p></div>`
        : html`<label class="field"><span>Ранг</span><select value=${form.rank_id} onChange=${(e) => setForm({ ...form, rank_id: e.target.value })}>
            <option value="">Без ранга</option>${st.ranks.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select></label>`}
      <label class="field field-full"><span>Ссылка на BattleMetrics</span><input inputmode="url" placeholder="https://www.battlemetrics.com/players/123456" ...${field('bm')} /></label>
      <div class="field field-full"><label class="field"><span>Discord: ID или ссылка на профиль</span><input inputmode="url" placeholder="123456789012345678" ...${field('discord')} /></label>
        ${picking ? html`<${MemberPicker} st=${st} self=${p.id} hint=${p.nickname} onPick=${(m) => { setForm({ ...form, discord: m.id }); setPicking(false); }} />`
          : st.discord_members.length > 0 && html`<button type="button" class="link" onClick=${() => setPicking(true)}>Выбрать с сервера Discord</button>`}</div>
      <label class="field field-full"><span>Заметка</span><textarea rows="3" maxlength="2000" ...${field('note')}></textarea></label>
    </div>
    <div class="actions">
      <div class="actions-left"><${Confirm} ask=${enemy ? 'Перенести в игроки' : 'Объявить врагом'} sure=${enemy ? 'Точно перенести в игроки' : 'Точно объявить врагом'} onYes=${move} />
        ${isOwner && html`<${Confirm} ask="Удалить из базы" sure="Точно удалить" onYes=${() => attempt(() => store.removePlayer(p.id), 'Удалён из базы')} />`}</div>
      <${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div>`}
  </${Dialog}>`;
}

const low = (s) => (s || '').toLowerCase();

function MemberPicker({ st, self, hint, onPick }) {
  const [q, setQ] = useState('');
  const taken = new Set(st.players.filter((p) => p.id !== self && p.discord_id).map((p) => p.discord_id));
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
