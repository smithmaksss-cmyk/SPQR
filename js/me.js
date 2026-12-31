import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Busy, Avatar, Title, Status, hours, CopyId, ic } from './ui.js';
import { PlayerGames } from './games.js';
import { MyTelegram } from './notify.js';
import { SupportPanel } from './support.js';
import { LinksPanel, MyLogins, needLinks, isOurs } from './links.js';
import { playerName, playerAvatar, topTitle, fmtDay, ago, OPEN_STATS, noRust, NO_RUST } from './logic.js';

const LinkSteam = ({ children }) => html`<p><button class="btn btn-main" onClick=${() => attempt(async () => store.linkSteam())}>${children}</button></p>`;

// Ещё один Steam того же человека. Убирает его только админ
function MyAccounts({ list }) {
  return html`<div class="my-accounts"><h3>Другие мои аккаунты</h3>
    ${list.length > 0 && html`<ul>${list.map((a) => html`<li key=${a.id}><${Avatar} src=${a.avatar_url} name=${a.nickname || a.steam_id} key=${a.avatar_url} /><span class="who-text"><a class="who-name" href=${`https://steamcommunity.com/profiles/${a.steam_id}`} target="_blank" rel="noopener noreferrer">${a.nickname || a.steam_id}</a>
      <${CopyId} id=${a.steam_id} /><span class="who-sub">${a.rust_hours != null ? `${hours(a.rust_hours)} в Rust` : a.steam_hours != null ? 'Steam не показывает Rust' : 'Часы появятся в течение получаса, если они открыты'}</span></span></li>`)}</ul>`}
    ${list.length < 5 && html`<p class="muted">Часы и статистика сложатся. Убрать аккаунт потом сможет только админ.</p>
      <p><button class="btn" onClick=${() => attempt(async () => store.linkSteam(true))}>Добавить ещё аккаунт</button></p>`}</div>`;
}

async function refresh() {
  try {
    const stats = await store.refreshMe();
    if (stats === 'hidden' && noRust(store.state.mine?.player || {})) toast('Данные обновлены, но Rust в списке игр Steam не виден. Что проверить, написано на этой странице.', { error: true });
    else if (stats === 'hidden') toast('Часы и статус обновлены, но статистика Rust закрыта в настройках Steam.', { error: true });
    else if (stats === 'error') toast('Часы и статус обновлены, а статистику Steam сейчас не отдал. Попробуй позже.', { error: true });
    else toast('Данные Steam обновлены');
  } catch (e) { fail(e); }
}

export function MePage({ st, waiting }) {
  const [asked, setAsked] = useState(!!st.mine);
  useEffect(() => { store.loadMine().catch(() => {}).then(() => setAsked(true)); }, []);
  const me = st.me;
  const mine = st.mine || {};
  const p = mine.player, m = mine.member;
  // synced_at меняется, только если в профиле Steam что-то стало другим. Время самой проверки лежит в hours_synced_at
  const checked = p && [p.synced_at, p.hours_synced_at].filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0];
  const name = m?.nick || (p ? playerName(p) : me?.display_name) || 'Профиль';
  // Пока карточка не пришла, не показываем «Steam не привязан» тому, у кого он привязан
  if (!asked && !st.mine) return html`<section class="me-page"><header class="band"><div class="band-in me-head"><${Avatar} src=${me?.avatar_url} name=${name} /><div><h1>${name}</h1></div></div></header><p class="muted">Загрузка…</p></section>`;
  // Роли приходят от старшей к младшей
  const title = topTitle(m?.roles || []) || mine.rank;
  return html`<section class="me-page">
    <header class="band"><div class="band-in me-head"><${Avatar} key=${m ? m.avatar_url : me?.avatar_url} src=${m ? m.avatar_url : me?.avatar_url || (p && playerAvatar(p))} name=${name} />
      <div><h1>${name}</h1>${title && html`<p class="me-rank"><${Title} name=${title.name} color=${title.color} /></p>`}</div>
      ${p && me?.steam_id && html`<div class="me-refresh"><${Busy} class="btn btn-main" onClick=${refresh}>Обновить данные Steam</${Busy}>
        ${checked && html`<span class="muted">Обновлено ${ago(checked)}</span>`}</div>`}</div></header>
    ${st.tier === 'reserve' && html`<p class="notice">Ты в резерве клана: открыты чат резерва и летопись. Появится время играть, напиши в чат, и тебя вернут.</p>`}
    ${st.tier === 'recruit' && html`<p class="notice">Ты рекрут, идёт испытательный срок. Пока открыт чат рекрутов, вся база откроется вместе с гражданством.</p>`}
    ${needLinks(st) && html`<${LinksPanel} st=${st} />`}
    ${waiting && !st.tier && !needLinks(st) && html`<p class="notice">${isOurs(st) ? 'Ты в списке клана, но доступ к базе пока закрыт. Напиши админу, он откроет.' : html`База пока закрыта. Она откроется сама, когда ты получишь роль клана в Discord или админ даст доступ. Ещё не в клане? <a href="#/apply">Заявка на вступление</a>`}</p>`}
    ${p?.steam_free && html`<div class="notice"><p>Админ отвязал этот Steam. Привяжи аккаунт, на котором играешь в Rust.</p><${LinkSteam}>Привязать Steam</${LinkSteam}></div>`}
    ${!waiting && !p?.steam_free && p?.stats_hidden && html`<p class="notice">${noRust(p) ? `${NO_RUST} Приватность снимается в библиотеке: правая кнопка на Rust → «Управление». Если Rust на другом аккаунте, напиши админу, он отвяжет этот Steam.` : `Статистика Rust закрыта. ${OPEN_STATS} Потом нажми «Обновить данные Steam».`}</p>`}
    ${!needLinks(st) && html`<div class="me-cols">
      <section class="panel"><h2>Steam</h2>
        ${p ? html`<dl class="facts">
            ${p.nickname && html`<div><dt>Ник</dt><dd>${p.nickname}</dd></div>`}
            <div><dt>SteamID</dt><dd><${CopyId} id=${p.steam_id} /></dd></div>
            ${['admin', 'owner'].includes(me?.access) && html`<div><dt>Сейчас</dt><dd><${Status} p=${p} /></dd></div>`}
            <div><dt>За 2 недели</dt><dd>${p.steam_hours_2w != null ? `${hours(p.steam_hours_2w)} в Steam${p.rust_hours_2w != null ? `, из них ${hours(p.rust_hours_2w)} в Rust` : ''}` : 'Скрыто настройками Steam'}</dd></div>
            <div><dt>Всего в Rust</dt><dd>${p.rust_hours != null ? hours(p.rust_hours) : noRust(p) ? 'Steam не показывает Rust' : 'Скрыто настройками Steam'}</dd></div>
          </dl><p class="card-links"><a class="act" href=${`https://steamcommunity.com/profiles/${p.steam_id}`} target="_blank" rel="noopener noreferrer">${ic('ext')}Профиль Steam</a></p>
            ${me?.steam_id && html`<${MyAccounts} list=${mine.accounts || []} />`}
            ${me && !me.steam_id && !p.steam_free && html`<p class="muted">Этот Steam привязал админ. Подтверди, что он твой.</p><${LinkSteam}>Подтвердить Steam</${LinkSteam}>`}`
          : me?.steam_id ? html`<p class="muted">Steam привязан, но в списке игроков тебя нет. Подтверди Steam ещё раз, и карточка вернётся.</p><${LinkSteam}>Подтвердить Steam</${LinkSteam}>`
          : html`<p class="muted">Привяжи Steam, и здесь появятся ник, часы и статус. Пароль вводится на странице Steam, сайт его не видит.</p><${LinkSteam}>Привязать Steam</${LinkSteam}>`}
      </section>
      <section class="panel"><h2>Discord</h2>
        ${m ? html`<dl class="facts"><div><dt>Ник на сервере</dt><dd>${m.nick}</dd></div><div><dt>Имя</dt><dd>${m.username}</dd></div>
            ${m.joined_at && html`<div><dt>На сервере с</dt><dd>${fmtDay(m.joined_at)}</dd></div>`}</dl>
            <h3>Роли</h3><div class="chips">${m.roles.length ? m.roles.map((r) => html`<span class="chip" key=${r.id} style=${{ '--rank': r.color || '#ab9c8b' }}>${r.name}</span>`) : html`<span class="muted">Ролей нет</span>`}</div>`
          : html`<p class="muted">Тебя нет на сервере клана в Discord.</p>
            ${st.pub?.site?.join_url && html`<p><a class="btn btn-main" href=${st.pub.site.join_url} target="_blank" rel="noopener noreferrer">Зайти на сервер</a></p>`}`}
      </section>
      ${(!waiting || st.tier) && html`<section class="panel"><h2>Telegram</h2>
        <${MyTelegram} />
        ${st.links?.tg_clan && html`<p><a class="btn" href=${st.links.tg_clan} target="_blank" rel="noopener noreferrer">Чат клана SPQR</a></p>`}
        ${st.links?.tg_senate && html`<p><a class="btn" href=${st.links.tg_senate} target="_blank" rel="noopener noreferrer">Чат сената</a></p>`}
        ${st.links?.tg_reserve && html`<p><a class="btn" href=${st.links.tg_reserve} target="_blank" rel="noopener noreferrer">Чат резерва</a></p>`}</section>`}
      ${(mine.homes?.length > 0 || mine.wipe?.length > 0) && html`<section class="panel"><h2>Этот вайп</h2><dl class="facts">
        <div><dt>Авторизован</dt><dd>${mine.homes.join(', ') || 'Нигде'}</dd></div>
        <div><dt>Был авторизован</dt><dd>${mine.wipe.join(', ') || 'Нигде'}</dd></div></dl></section>`}
      ${st.phase === 'ready' && html`<${SupportPanel} st=${st} />`}
      <${MyLogins} st=${st} />
    </div>`}
    ${!waiting && p && html`<div class="panel"><${PlayerGames} st=${st} p=${p} /></div>`}
  </section>`;
}
