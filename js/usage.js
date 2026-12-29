import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import { store } from './ui.js';
import { fmt, fmtDay } from './logic.js';

/* Статистика сайта. Имён здесь нет ни у админов, ни в базе: только сколько раз и сколько людей */

// Адрес страницы превращаем в отметку «раздел/вкладка». Номера карт, чатов и записей не берём
export function partOf(route) {
  const [a, b] = route;
  if (!a) return 'home/main';
  if (['rules', 'consent', 'notify'].includes(a)) return null;
  return `${a}/${a !== 'chat' && /^[a-z]{2,14}$/.test(b || '') ? b : 'main'}`;
}

const NAMES = {
  home: 'Главная', hq: 'Штаб', chronicle: 'Летопись', discord: 'Discord', chat: 'Отдельные чаты', wipe: 'Топ', players: 'Игроки', youtube: 'YouTube', meets: 'Сборы', telegram: 'Telegram', settings: 'Настройки',
  raid: 'Рейд', genes: 'Селекционер', recycle: 'Переработчик', cams: 'Камеры', enemies: 'Враги народа', auth: 'Авторизация', tickets: 'Тикеты', me: 'Мой профиль', apply: 'Заявка',
};
const TABS = {
  'hq/main': 'Указ', 'hq/plan': 'План', 'hq/old': 'Прошлые', 'hq/new': 'Новый указ', 'hq/edit': 'Правка указа',
  'discord/main': 'Чат', 'discord/chat': 'Чат', 'discord/members': 'Участники', 'discord/recruits': 'Рекруты', 'discord/reserve': 'Резерв',
  'wipe/main': 'Rust', 'wipe/cs': 'CS2', 'wipe/dota': 'Dota 2', 'wipe/all': 'Все игры', 'wipe/recap': 'Итоги вайпа',
  'meets/main': 'Ближайшие', 'meets/past': 'Прошедшие', 'meets/came': 'Явка', 'meets/send': 'Рассылка', 'meets/log': 'История', 'meets/new': 'Новый сбор', 'meets/edit': 'Правка сбора', 'meets/call': 'Позвать ещё',
  'telegram/main': 'Гражданство', 'telegram/gone': 'Исключённые', 'telegram/bot': 'Бот', 'raid/main': 'Взрывчатка', 'raid/eco': 'Экорейд', 'raid/stock': 'Склад', 'genes/main': 'Подбор', 'genes/check': 'Проверить посадку',
  'auth/main': 'Постройки', 'auth/wipe': 'За вайп', 'settings/main': 'Доступ', 'settings/applications': 'Заявки', 'settings/chats': 'Чаты', 'settings/status': 'Статусы', 'settings/ranks': 'Ранги и Discord', 'settings/home': 'Главная страница', 'settings/upkeep': 'Надбавка', 'settings/usage': 'Статистика',
};
const ACTS = {
  message: 'Написали в чат', meet: 'Создали или изменили сбор', answer: 'Ответили на сбор', notice: 'Отправили рассылку', order: 'Выпустили указ', mark: 'Отметили на плане', plan: 'Добавили карту', house: 'Выбрали место жительства',
  stock: 'Изменили склад', entry: 'Написали в летопись', comment: 'Прокомментировали летопись', ticket: 'Создали тикет', reply: 'Ответили в тикете', status: 'Сменили статус игроку', enemy: 'Внесли врага народа', steam: 'Обновили данные Steam', apply: 'Подали заявку',
};
const SPANS = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней'], [90, '90 дней']];
const dayOf = (s) => new Date(`${s}T12:00:00`);
const back = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const avg = (n) => fmt(n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
const many = (n, one, few, lots) => { const a = n % 100, b = n % 10; return b === 1 && a !== 11 ? one : b > 1 && b < 5 && (a < 12 || a > 14) ? few : lots; };

function Days({ days }) {
  const [on, setOn] = useState(null);
  const top = Math.max(1, ...days.map((d) => d.clicks)), cur = days.find((d) => d.day === on) || days[days.length - 1];
  return html`<section class="panel use-days"><header><h2>По дням</h2><p aria-live="polite"><strong>${fmtDay(dayOf(cur.day))}</strong> ${fmt(cur.clicks)} ${many(cur.clicks, 'открытие', 'открытия', 'открытий')}, ${cur.people} ${many(cur.people, 'человек', 'человека', 'человек')}</p></header>
    <div class="use-bars" onMouseLeave=${() => setOn(null)}>${days.map((d) => html`<button type="button" key=${d.day} class=${d.day === cur.day ? 'on' : ''} aria-label=${`${fmtDay(dayOf(d.day))}: ${d.clicks}`} onMouseEnter=${() => setOn(d.day)} onFocus=${() => setOn(d.day)} onClick=${() => setOn(d.day)}>
      <i style=${{ height: `${Math.max(d.clicks ? 3 : 0, (d.clicks / top) * 100)}%` }}></i></button>`)}</div>
    <p class="use-ends"><span>${fmtDay(dayOf(days[0].day))}</span><span>${days.length > 1 ? 'Сегодня' : ''}</span></p></section>`;
}

const Line = ({ name, r, top, sub }) => html`<span class=${sub ? 'use-name sub' : 'use-name'}>${name}</span><span class="use-line" aria-hidden="true"><i style=${{ width: `${(r.clicks / top) * 100}%` }}></i></span><span class="use-num">${fmt(r.clicks)}</span><span class="use-num">${avg(r.people)}</span>`;
const Head = ({ what }) => html`<div class="use-row use-head"><span class="use-name">${what}</span><span class="use-line"></span><span class="use-num">Раз</span><span class="use-num">Людей в день</span></div>`;

export function UsagePage() {
  const [d, setD] = useState(null);
  const [span, setSpan] = useState(7);
  useEffect(() => {
    const load = () => store.usageBoard().then(setD, (e) => setD((x) => x || { error: e.message }));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => clearInterval(t);
  }, []);
  const v = useMemo(() => {
    if (!d?.rows) return null;
    // Дни до начала сбора не считаем нулями: иначе среднее вышло бы заниженным
    const from = [back(d.today, span - 1), d.since || d.today].sort()[1], days = [];
    for (let i = 0; i < span; i++) { const day = back(d.today, i); if (day < from) break; days.unshift({ day, clicks: 0, people: 0 }); }
    const sum = {}, byDay = new Map(days.map((x) => [x.day, x]));
    for (const [day, part, clicks, people] of d.rows) {
      if (day < from) continue;
      const s = (sum[part] ||= { part, clicks: 0, people: 0 });
      s.clicks += clicks; s.people += people / days.length;
      const x = !part.includes('/') && part !== 'act' && part !== 'dev' && byDay.get(day);
      if (x) x.clicks += clicks;
      // Сколько людей заходило за день: отметка устройства есть у каждого
      if (part === 'dev') byDay.get(day).people = people;
    }
    const list = Object.values(sum).sort((a, b) => b.clicks - a.clicks);
    return { days, sum, list, sections: list.filter((r) => NAMES[r.part]), acts: list.filter((r) => r.part.startsWith('act/') && ACTS[r.part.slice(4)]) };
  }, [d, span]);
  if (d?.error) return html`<p class="notice">${d.error}</p>`;
  if (!v) return html`<p class="muted">Загрузка…</p>`;
  const total = v.days.reduce((n, x) => n + x.clicks, 0), folk = v.days.reduce((n, x) => n + x.people, 0) / v.days.length;
  const phone = v.sum['dev/phone']?.clicks || 0, desk = v.sum['dev/desk']?.clicks || 0;
  const top = Math.max(1, ...v.sections.map((r) => r.clicks)), actTop = Math.max(1, ...v.acts.map((r) => r.clicks));
  const idle = Object.keys(NAMES).filter((k) => !v.sum[k] && !['apply', 'chat', 'telegram', 'settings'].includes(k)).map((k) => NAMES[k]);
  return html`<div class="block usage">
    <div class="use-top"><div class="segments" role="group" aria-label="Период">${SPANS.map(([n, label]) => html`<button key=${n} aria-pressed=${span === n} onClick=${() => setSpan(n)}>${label}</button>`)}</div></div>
    ${!total ? html`<div class="empty"><p>${d.since ? 'За этот период на сайт никто не заходил.' : 'Сбор только начался. Первые числа появятся через минуту после того, как кто-нибудь походит по разделам.'}</p></div>` : html`
    <dl class="use-sum"><div><dt>Открытий разделов</dt><dd>${fmt(total)}</dd></div><div><dt>${span === 1 ? 'Людей сегодня' : 'Людей в день, в среднем'}</dt><dd>${avg(folk)}</dd></div>
      ${phone + desk > 0 && html`<div><dt>Заходов с телефона</dt><dd>${Math.round((phone / (phone + desk)) * 100)}%</dd></div>`}</dl>
    ${v.days.length > 1 && html`<${Days} key=${span} days=${v.days} />`}
    <section class="panel use-list"><h2>Разделы</h2><${Head} what="Раздел" />
      ${v.sections.map((r) => {
        const subs = v.list.filter((x) => x.part.startsWith(`${r.part}/`));
        return subs.length > 1 ? html`<details key=${r.part}><summary class="use-row"><${Line} name=${NAMES[r.part]} r=${r} top=${top} /></summary>${subs.map((x) => html`<div class="use-row" key=${x.part}><${Line} sub name=${TABS[x.part] || (x.part.endsWith('/main') ? 'Главная вкладка' : x.part.split('/')[1])} r=${x} top=${top} /></div>`)}</details>`
          : html`<div class="use-row" key=${r.part}><${Line} name=${NAMES[r.part]} r=${r} top=${top} /></div>`;
      })}
      ${idle.length > 0 && html`<p class="muted use-idle">Не открывали: ${idle.join(', ')}.</p>`}</section>
    <section class="panel use-list"><h2>Действия</h2>${v.acts.length ? html`<${Head} what="Что сделали" />${v.acts.map((r) => html`<div class="use-row" key=${r.part}><${Line} name=${ACTS[r.part.slice(4)]} r=${r} top=${actTop} /></div>`)}` : html`<p class="muted">За этот период действий не было.</p>`}</section>`}
    <p class="muted">Имён здесь нет: видно, сколько раз и сколько людей, но не кто именно. Клики админов и владельца не считаются. Клики за сегодня копятся в очереди, в 00:05 МСК итоги дня переезжают в базу, а очередь стирается.</p>
  </div>`;
}
