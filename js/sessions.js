import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, fail, hours } from './ui.js';
import { fmtDate, fmtDay, ago, plural } from './logic.js';

const DAY = 864e5, SHOWN = 14;
const h1 = (ms) => hours(Math.round(ms / 36e4) / 10);
const clock = (t) => new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const nameOf = (s) => s.server || s.addr || 'Сервер неизвестен';
const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const nextDay = (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return d.getTime(); };

// Делит сеансы по суткам: игра через полночь попадает в оба дня
export function byDays(sessions, now = Date.now()) {
  const days = new Map();
  for (const s of sessions) {
    let a = Date.parse(s.from); const end = Date.parse(s.to);
    while (a < end) {
      const day = midnight(a), next = nextDay(day), b = Math.min(end, next);
      if (!days.has(day)) days.set(day, []);
      days.get(day).push({ s, a, b, left: ((a - day) / (next - day)) * 100, width: ((b - a) / (next - day)) * 100, till: b === next ? '24:00' : clock(b), live: s.live && b === end });
      a = b;
    }
  }
  if (!days.size) return [];
  // Дни без игры тоже показываем, иначе кажется, что человек играет каждый день
  const out = [];
  for (let d = midnight(now), first = Math.min(...days.keys()); d >= first; d = midnight(d - DAY / 2)) out.push({ day: d, parts: (days.get(d) || []).sort((x, y) => x.a - y.a) });
  return out;
}
const sum = (parts) => parts.reduce((n, p) => n + p.b - p.a, 0);

export function PlayHistory({ st, p }) {
  const [d, setD] = useState(null);
  const [limit, setLimit] = useState(SHOWN);
  useEffect(() => {
    let on = true;
    const load = () => store.loadPlay(p.id).then((x) => on && setD(x)).catch((e) => on && fail(e));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { on = false; clearInterval(t); };
  }, [p.id]);
  const box = (x) => html`<section class="play"><h3>История игры на серверах</h3>${x}</section>`;
  if (!d) return box(html`<p class="muted">Загрузка…</p>`);
  if (!d.linked) return box(html`<p class="muted">Игрок ещё не привязал Steam на сайте сам, поэтому история не ведётся.</p>`);
  if (!d.since && !d.sessions.length) return box(html`<p class="muted">Игрок ещё не дал согласие. Запись начнётся, когда он зайдёт на сайт и отметит оба пункта.</p>`);
  if (!d.sessions.length && !d.servers.length) return box(html`<p class="muted">Запись идёт с ${fmtDate(d.since)}, сеансов пока нет. Если игрок сидит в Steam «невидимкой» или Rust у него отмечен как приватная игра, серверы не запишутся.</p>`);
  const names = new Map(st.players.map((x) => [x.id, x.nickname || x.steam_id])), many = new Set(d.sessions.map((s) => s.player_id)).size > 1;
  const days = byDays(d.sessions), now = Date.now();
  const last = (n) => d.sessions.reduce((t, s) => t + Math.max(0, Date.parse(s.to) - Math.max(Date.parse(s.from), now - n * DAY)), 0);
  const tip = (x) => `${clock(x.a)}–${x.live ? 'сейчас' : x.till}, ${h1(x.b - x.a)}\n${nameOf(x.s)}${many ? `\nАккаунт ${names.get(x.s.player_id) || ''}` : ''}`;
  return box(html`
    <dl class="figures">${[['За 7 дней', last(7)], ['За 30 дней', last(30)]].map(([t, v]) => html`<div key=${t}><dd>${h1(v)}</dd><dt>${t}</dt></div>`)}</dl>
    ${days.length > 0 && html`<div class="play-days">
      <div class="play-row play-axis" aria-hidden="true"><span></span><span class="play-ticks">${[0, 6, 12, 18, 24].map((n) => html`<i key=${n} class=${`tick-${n}`}>${n}:00</i>`)}</span><span></span></div>
      ${days.slice(0, limit).map(({ day, parts }) => html`<div class="play-row" key=${day}>
        <span class="play-date">${new Date(day).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', weekday: 'short' })}</span>
        <span class="play-track">${parts.map((x) => html`<i key=${x.a} class=${`play-bar ${x.live ? 'play-live' : ''}`} style=${{ left: `${x.left}%`, width: `${x.width}%` }} title=${tip(x)}></i>`)}</span>
        <b class="play-sum">${parts.length ? h1(sum(parts)) : '–'}</b>
        ${parts.length > 0 && html`<ul class="play-list">${parts.map((x) => html`<li key=${x.a}><span class="play-time">${clock(x.a)}–${x.live ? 'сейчас' : x.till}</span><span>${nameOf(x.s)}${many ? html` <span class="muted">${names.get(x.s.player_id)}</span>` : ''}</span><span class="play-len">${h1(x.b - x.a)}</span></li>`)}</ul>`}</div>`)}
      ${days.length > limit && html`<button class="btn" onClick=${() => setLimit(limit + SHOWN)}>Показать раньше</button>`}</div>`}
    <div class="servers play-servers"><h4>Серверы за всё время записи</h4><table><thead><tr><th>Сервер</th><th>Наиграно</th><th>Сеансов</th><th>Последний раз</th></tr></thead>
      <tbody>${d.servers.slice(0, 25).map((s) => html`<tr key=${s.addr || 'none'}><td>${nameOf(s)}</td><td>${hours(Math.round(s.minutes / 6) / 10)}</td><td>${s.times}</td><td>${ago(s.last)}</td></tr>`)}</tbody></table></div>
    <p class="muted">${d.since ? `Запись идёт с ${fmtDay(d.since)}.` : 'Игрок отозвал согласие, запись остановлена.'} Время твоё местное, точность одна-две минуты. Игра «невидимкой» в Steam сюда не попадает.</p>`);
}
