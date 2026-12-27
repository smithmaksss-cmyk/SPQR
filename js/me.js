import { html, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, Avatar, Rank, Status, hours, copy } from './ui.js';
import { PlayerStats } from './wipe.js';
import { playerName, playerAvatar, fmtDay } from './logic.js';

const LinkSteam = ({ children }) => html`<p><button class="btn btn-main" onClick=${() => attempt(async () => store.linkSteam())}>${children}</button></p>`;

export function MePage({ st, waiting }) {
  useEffect(() => { store.loadMine().catch(() => {}); }, []);
  const me = st.me;
  const mine = st.mine || {};
  const p = mine.player, m = mine.member;
  const name = p ? playerName(p) : m?.nick || me?.display_name || 'Профиль';
  return html`<section class="me-page">
    ${waiting && html`<p class="notice">Заявка в клан отправлена. База откроется сама, когда админ её одобрит или ты получишь роль клана в Discord.</p>`}
    <header class="me-head"><${Avatar} src=${(p && playerAvatar(p)) || m?.avatar_url || me?.avatar_url} name=${name} />
      <div><h1>${name}</h1>${mine.rank && html`<p class="me-rank"><${Rank} rank=${mine.rank} /></p>`}</div></header>
    <div class="me-cols">
      <section><h2>Steam</h2>
        ${p ? html`<dl class="facts">
            ${p.nickname && html`<div><dt>Ник</dt><dd>${p.nickname}</dd></div>`}
            <div><dt>SteamID</dt><dd><button class="steamid" title="Скопировать SteamID" onClick=${() => copy(p.steam_id)}>${p.steam_id}</button></dd></div>
            <div><dt>Статус</dt><dd><${Status} p=${p} /></dd></div>
            <div><dt>За 2 недели</dt><dd>${p.steam_hours_2w != null ? `${hours(p.steam_hours_2w)} в Steam${p.rust_hours_2w != null ? `, из них ${hours(p.rust_hours_2w)} в Rust` : ''}` : 'Скрыто настройками Steam'}</dd></div>
            <div><dt>Всего в Rust</dt><dd>${p.rust_hours != null ? hours(p.rust_hours) : 'Скрыто настройками Steam'}</dd></div>
          </dl><p class="card-links"><a href=${`https://steamcommunity.com/profiles/${p.steam_id}`} target="_blank" rel="noopener noreferrer">Профиль Steam</a></p>
            ${me && !me.steam_id && html`<p class="muted">Этот Steam привязал админ. Подтверди, что он твой.</p><${LinkSteam}>Подтвердить Steam</${LinkSteam}>`}`
          : me?.steam_id ? html`<p class="muted">Steam привязан, данные скоро появятся.</p>`
          : html`<p class="muted">Привяжи Steam, и здесь появятся ник, часы и статус. Пароль вводится на странице Steam, сайт его не видит.</p><${LinkSteam}>Привязать Steam</${LinkSteam}>`}
      </section>
      <section><h2>Discord</h2>
        ${m ? html`<dl class="facts"><div><dt>Ник на сервере</dt><dd>${m.nick}</dd></div><div><dt>Имя</dt><dd>${m.username}</dd></div>
            ${m.joined_at && html`<div><dt>На сервере с</dt><dd>${fmtDay(m.joined_at)}</dd></div>`}</dl>
            <h3>Роли</h3><div class="chips">${m.roles.length ? m.roles.map((r) => html`<span class="chip" key=${r.id} style=${{ '--rank': r.color || '#ab9c8b' }}>${r.name}</span>`) : html`<span class="muted">Ролей нет</span>`}</div>`
          : html`<p class="muted">Тебя нет на сервере клана в Discord.</p>
            ${st.pub?.site?.join_url && html`<p><a class="btn btn-main" href=${st.pub.site.join_url} target="_blank" rel="noopener noreferrer">Зайти на сервер</a></p>`}`}
      </section>
      ${(mine.homes?.length > 0 || mine.wipe?.length > 0) && html`<section><h2>Этот вайп</h2><dl class="facts">
        <div><dt>Авторизован</dt><dd>${mine.homes.join(', ') || 'Нигде'}</dd></div>
        <div><dt>Был авторизован</dt><dd>${mine.wipe.join(', ') || 'Нигде'}</dd></div></dl></section>`}
    </div>
    ${!waiting && p && html`<${PlayerStats} st=${st} p=${p} />`}
  </section>`;
}
