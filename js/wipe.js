import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, smooth, Avatar, ic } from './ui.js';
import {
  OPEN_STATS, noRust, NO_RUST, roster, sumStats, accountsWord, STAT_GROUPS, TOP, gain, statOf, otherStats, isTime, forceWipes, fmtMsk, playerName, playerAvatar, plural, people, fmt, fmtDate, fmtDay, fmtFull,
} from './logic.js';
import { Board } from './board.js';
import { GamesTop, TOPS } from './games.js';
import { RecapPage, recapDue } from './recap.js';

export const currentWipe = (st) => st.wipes.find((w) => !w.ended_at);
const whole = (n) => Math.round(n).toLocaleString('ru-RU');
const show = (key, n) => (n == null ? '–' : key === 'kd' ? fmt(n) : key === 'hours' ? (n < 100 ? Math.round(n * 10) / 10 : Math.round(n)).toLocaleString('ru-RU') : whole(n));
// Секунды в понятное время
const span = (s) => (s < 60 ? `${Math.round(s)} сек` : s < 3600 ? `${Math.round(s / 60)} мин` : `${whole(s / 3600)} ч`);

/* Отсчёт до глобального вайпа */
export function Countdown({ time }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const { next } = forceWipes(time, now);
  const s = Math.floor((next - now) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  const parts = [d && [d, plural(d, 'день', 'дня', 'дней')], [h, plural(h, 'час', 'часа', 'часов')], [m, plural(m, 'минута', 'минуты', 'минут')], !d && [s % 60, plural(s % 60, 'секунда', 'секунды', 'секунд')]].filter(Boolean);
  return html`<div class="countdown panel"><h2>Глобальный вайп Rust</h2>
    <p class="count-in">Через</p>
    <p class="count-parts" role="timer">${parts.map(([n, w]) => html`<span key=${w[0]}><b>${n}</b> ${w}</span>`)}</p>
    <p class="count-date">${fmtMsk(next)}</p></div>`;
}

export function StartWipe({ st, onClose }) {
  return html`<${Dialog} title="Начать новый вайп?" onClose=${onClose}>
    <p>Удалятся без возможности вернуть: постройки (${st.buildings.length}), авторизации (${st.authorizations.length}) и список авторизованных за вайп. Склад клана обнулится.</p>
    <p class="muted">Игроки, враги, ранги и доступы останутся. Топ этого вайпа сохранится в истории, новый начнётся с нуля.</p>
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.startWipe(), 'Новый вайп начат')) onClose(); }}>Начать вайп</${Busy}></div>
  </${Dialog}>`;
}

function DeleteWipe({ wipe, onClose, onDone }) {
  const cur = !wipe.ended_at;
  return html`<${Dialog} title="Удалить вайп?" onClose=${onClose}>
    <p>${cur ? `Текущий вайп, начат ${fmtFull(wipe.started_at)}` : `${fmtFull(wipe.started_at)} – ${fmtFull(wipe.ended_at)}`}</p>
    ${cur ? html`<p>Прошлый вайп снова станет текущим, и счёт в нём продолжится. Постройки и авторизации, удалённые при старте, не вернутся.</p>`
      : html`<p>Вайп и его топ исчезнут из истории без возможности вернуть. Остальные вайпы не изменятся.</p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.deleteWipe(wipe.id), 'Вайп удалён')) onDone(); }}>Удалить вайп</${Busy}></div>
  </${Dialog}>`;
}

export function WipePage(props) {
  if (props.sub === 'recap') return html`<${RecapPage} ...${props} />`;
  return ['cs', 'dota', 'all'].includes(props.sub) ? html`<${GamesTop} key=${props.sub} ...${props} kind=${props.sub} />` : html`<${RustTop} ...${props} />`;
}

function RustTop({ st, isAdmin, isOwner, open }) {
  const cur = currentWipe(st);
  const [id, setId] = useState(null);
  const [ever, setEver] = useState(true);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(null);
  const wipe = (!ever && st.wipes.find((w) => w.id === id)) || cur;
  useEffect(() => { store.syncStats().catch(() => {}); }, []);
  useEffect(() => { if (wipe && !st.stats[wipe.id]) store.loadStats(wipe.id).catch(fail); }, [wipe?.id]);
  if (!wipe) return html`<section><${PageHead} title="Топ" /><p class="muted">Вайп ещё не начат.</p></section>`;
  const isNow = wipe.id === cur?.id;
  const byId = new Map((st.stats[wipe.id] || []).map((r) => [r.player_id, r]));
  // Несколько аккаунтов одного человека складываем в одну строку
  const all = roster(st.players).map((p) => {
    const rows = [p, ...(p.more || [])].map((x) => byId.get(x.id)).filter(Boolean);
    if (!rows.length) return null;
    const late = rows.length === 1 && !ever && new Date(rows[0].since) - new Date(wipe.started_at) > 36e5;
    return { p, g: sumStats(rows.map((r) => (ever ? r.last : gain(r)))), sub: rows.length > 1 ? accountsWord(rows.length) : late && `с ${fmtDate(rows[0].since)}` };
  }).filter(Boolean);
  // Счётчик серы у Rust заявлен, но на проверенном профиле Steam его не отдаёт. Столбец появится сам, если придут данные
  const cols = TOP.filter(([, k]) => k !== 'harvest.sulfur_ore' || all.some((x) => statOf(x.g, k) > 0));
  const have = new Set(all.map((x) => x.p.id));
  const hidden = roster(st.players).filter((p) => p.stats_hidden && !have.has(p.id) && !noRust(p));
  const absent = roster(st.players).filter((p) => p.stats_hidden && !have.has(p.id) && noRust(p));
  const { last } = forceWipes(st.pub?.site?.wipe_time);
  const missed = last > new Date(cur.started_at).getTime();
  const due = isAdmin && recapDue(st);
  return html`<section>
    <${PageHead} title="Топ" lead="Кто сколько убил, добыл и наиграл в Rust." nav=${TOPS} current="wipe">
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setAsking(true)}>Начать новый вайп</button>`}</${PageHead}>
    ${missed && isAdmin && html`<p class="notice">Глобальный вайп прошёл ${fmtMsk(last)}, а на сайте идёт прошлый. Начни новый, чтобы топ считался заново.</p>`}
    ${due && html`<p class="notice">Итоги прошлого вайпа готовы. <a class="act" href=${`#/wipe/recap/${due.id}`}>${ic('chronicle')}Посмотреть и опубликовать</a></p>`}
    <div class="wipe-line"><div>
        <h2>Топ игроков</h2>
        <p class="muted">${ever ? 'За всё время в Rust' : isNow ? `Вайп идёт с ${fmtDate(wipe.started_at)}` : `Вайп ${fmtDay(wipe.started_at)} – ${fmtDay(wipe.ended_at)}`}</p></div>
      ${!ever && st.wipes.length > 1 && html`<select aria-label="Какой вайп показать" value=${wipe.id} onChange=${(e) => setId(e.target.value === cur?.id ? null : e.target.value)}>
        ${[...st.wipes].reverse().map((w) => html`<option key=${w.id} value=${w.id}>${w.ended_at ? `${fmtDay(w.started_at)} – ${fmtDay(w.ended_at)}` : 'Текущий вайп'}</option>`)}</select>
        ${isOwner && html`<button class="btn btn-quiet" onClick=${() => setRemoving(wipe)}>Удалить этот вайп</button>`}`}
      <${Period} ever=${ever} onPick=${setEver} /></div>
    <${Board} all=${all} cols=${cols} valueOf=${statOf} show=${show} start="kill_player" open=${open} unknown="Часы скрыты в Steam" side=${html`<${Countdown} time=${st.pub?.site?.wipe_time} />`}
      empty=${st.stats[wipe.id] ? 'Пока никого. Сюда попадают игроки, у которых в Steam открыта игровая информация.' : 'Загрузка…'} />
    <div class="stats-foot">
      <p class="muted">Данные Steam, обновляются раз в полчаса. Считается игра на всех серверах Rust, поэтому цифры примерные. ${isAdmin && isNow && html`<${Busy} class="act" onClick=${() => attempt(() => store.syncStats(true), 'Статистика обновлена')}>${ic('redo')}Обновить сейчас</${Busy}>`}</p>
      ${isNow && hidden.length > 0 && html`<p><strong>Нет в топе, статистика скрыта: ${people(hidden.length)}.</strong> ${hidden.slice(0, 30).map(playerName).join(', ')}${hidden.length > 30 ? ' и другие' : ''}. ${OPEN_STATS}</p>`}
      ${isNow && absent.length > 0 && html`<p><strong>Нет в топе, Steam не показывает Rust: ${people(absent.length)}.</strong> ${absent.slice(0, 30).map(playerName).join(', ')}. Причину покажет «Проверить Steam» в карточке игрока, её видят админы.</p>`}
    </div>
    ${asking && html`<${StartWipe} st=${st} onClose=${() => { setAsking(false); setId(null); }} />`}
    ${removing && html`<${DeleteWipe} wipe=${removing} onClose=${() => setRemoving(null)} onDone=${() => { setRemoving(null); setId(null); }} />`}
  </section>`;
}

/* Блок на главной для своих: пятеро лучших этого вайпа, пока вайп пустой, за всё время */
export function TopBlock({ st, open }) {
  const cur = currentWipe(st), rows = cur && st.stats[cur.id];
  useEffect(() => { if (cur && !rows) store.loadStats(cur.id).catch(() => {}); }, [cur?.id]);
  const byId = new Map((rows || []).map((r) => [r.player_id, r]));
  const make = (f) => roster(st.players).map((p) => { const l = [p, ...(p.more || [])].map((x) => byId.get(x.id)).filter(Boolean); return l.length ? { p, n: statOf(sumStats(l.map(f)), 'kill_player') || 0 } : null; }).filter((x) => x?.n > 0).sort((a, b) => b.n - a.n).slice(0, 5);
  const now = make(gain), list = now.length ? now : make((r) => r.last), max = list[0]?.n;
  return html`<section class="panel"><header class="home-block-head"><h2>${now.length || !list.length ? 'Топ вайпа' : 'Топ за всё время'}</h2><a class="act" href="#/wipe">${ic('wipe')}Весь топ</a></header>
    ${!rows ? html`<p class="muted">Загрузка…</p>` : !list.length ? html`<p class="muted">Пока никто не отличился.</p>` : html`<ol class="home-top5">${list.map(({ p, n }, i) => html`<li key=${p.id}><span class="place-n">${i + 1}</span><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} /><button type="button" class="name" onClick=${() => open(p.id)}>${playerName(p)}</button><b>${whole(n)}</b><i style=${{ width: `${(n / max) * 100}%` }}></i></li>`)}</ol><p class="muted">Убийства игроков по данным Steam.</p>`}</section>`;
}

function Period({ ever, onPick }) {
  return html`<div class="segments" role="group" aria-label="Период"><button type="button" aria-pressed=${ever} onClick=${() => smooth(() => onPick(true))}>За всё время</button><button type="button" aria-pressed=${!ever} onClick=${() => smooth(() => onPick(false))}>За вайп</button></div>`;
}


/* Полная статистика одного игрока: за вайп и за всё время */
export function PlayerStats({ st, p }) {
  const [ever, setEver] = useState(true);
  const cur = currentWipe(st);
  const loaded = cur && st.stats[cur.id];
  useEffect(() => { if (cur && !loaded) store.loadStats(cur.id).catch(fail); }, [cur?.id]);
  const row = cur && (st.stats[cur.id] || []).find((r) => r.player_id === p.id);
  if (cur && !loaded) return html`<div class="player-stats"><h3>Статистика Rust</h3><p class="muted">Загрузка…</p></div>`;
  if (!row) return html`<div class="player-stats"><h3>Статистика Rust</h3><p class="muted">${p.stats_hidden && noRust(p) ? NO_RUST : p.stats_hidden ? `Steam не отдаёт статистику. ${OPEN_STATS}` : 'Статистика ещё не загружена. Обычно это занимает до получаса.'}</p></div>`;
  const g = ever ? row.last : gain(row);
  const groups = STAT_GROUPS.map(([k, label, list]) => [k, label, list.filter(([, key]) => statOf(g, key) > 0)]).filter(([, , l]) => l.length);
  const other = otherStats(g);
  return html`<div class="player-stats"><div class="stats-head"><h3>Статистика Rust</h3>
      <${Period} ever=${ever} onPick=${setEver} /></div>
    ${!groups.length && !other.length && html`<p class="muted">Счёт начат ${fmtDate(row.since)}, с тех пор изменений нет.</p>`}
    <div class="stat-cols">${groups.map(([k, label, list]) => html`<section key=${k}><h4>${label}</h4><dl>${list.map(([name, key]) => html`<div key=${key}><dt>${name}</dt><dd>${show(key, statOf(g, key))}</dd></div>`)}</dl></section>`)}</div>
    ${other.length > 0 && html`<details><summary>Остальное (${other.length})</summary><dl class="stat-other">${other.map(([label, v, k]) => html`<div key=${k}><dt>${label}</dt><dd>${isTime(k) ? span(v) : whole(v)}</dd></div>`)}</dl></details>`}
  </div>`;
}
