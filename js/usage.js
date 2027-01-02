import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import { store, Avatar, Search } from './ui.js';
import { fmt, fmtDay, ago } from './logic.js';

/* Статистика сайта и трекера: общие числа и кто какие разделы открывал. Видят владелец и админы, их самих здесь нет */

// Адрес страницы превращаем в отметку «раздел/вкладка». Номера карт, чатов и записей не берём
export function partOf(route) {
  const [a, b] = route;
  if (!a) return 'home/main';
  if (a === 'home') return 'home/inside';
  if (['rules', 'consent', 'notify', 'manage', 'board', 'dev'].includes(a)) return null;
  return `${a}/${a !== 'chat' && /^[a-z]{2,14}$/.test(b || '') ? b : 'main'}`;
}

// Имя dev занято: dev/phone и dev/desk это устройство, с которого зашли, а не страница
const NAMES = {
  home: 'Главная', hq: 'Штаб', chronicle: 'Летопись', discord: 'Discord', chat: 'Отдельные чаты', wipe: 'Топ', players: 'Игроки', youtube: 'YouTube', meets: 'Сборы', telegram: 'Telegram', settings: 'Настройки',
  raid: 'Рейд', genes: 'Селекционер', recycle: 'Переработчик', cams: 'Камеры', enemies: 'Враги народа', base: 'База игроков', auth: 'Авторизация', tickets: 'Тикеты', me: 'Мой профиль', apply: 'Заявка', support: 'Помощники', tracker: 'Трекер',
};
const TABS = {
  'home/main': 'Для гостей', 'home/inside': 'Для своих',
  'hq/main': 'Приказ', 'hq/plan': 'План', 'hq/old': 'Прошлые', 'hq/new': 'Новый приказ', 'hq/edit': 'Правка приказа',
  'discord/main': 'Чат', 'discord/chat': 'Чат', 'discord/members': 'Участники', 'discord/recruits': 'Рекруты', 'discord/reserve': 'Резерв',
  'wipe/main': 'Rust', 'wipe/cs': 'CS2', 'wipe/dota': 'Dota 2', 'wipe/all': 'Все игры', 'wipe/recap': 'Итоги вайпа',
  'meets/main': 'Ближайшие', 'meets/past': 'Прошедшие', 'meets/came': 'Явка', 'meets/send': 'Написать', 'meets/log': 'Отправленные', 'meets/new': 'Новый сбор', 'meets/edit': 'Правка сбора', 'meets/call': 'Позвать ещё',
  'telegram/main': 'Гражданство', 'telegram/gone': 'Исключённые', 'telegram/bot': 'Бот', 'raid/main': 'Взрывчатка', 'raid/eco': 'Экорейд', 'raid/stock': 'Склад', 'genes/main': 'Подбор', 'genes/check': 'Проверить посадку',
  'auth/main': 'Постройки', 'auth/wipe': 'За вайп', 'settings/main': 'Доступ', 'settings/applications': 'Заявки', 'settings/chats': 'Чаты', 'settings/status': 'Статусы', 'settings/ranks': 'Ранги и Discord', 'settings/home': 'Главная страница', 'settings/upkeep': 'Надбавка', 'settings/usage': 'Статистика',
};
const ACTS = {
  message: 'Сообщения в чат', meet: 'Создание и правка сборов', answer: 'Ответы на сборы', notice: 'Рассылки', order: 'Приказы', mark: 'Отметки на плане', plan: 'Новые карты', house: 'Выбор места жительства',
  stock: 'Изменения склада', entry: 'Записи в летопись', comment: 'Комментарии в летописи', ticket: 'Новые тикеты', reply: 'Ответы в тикетах', status: 'Смена статуса игроку', enemy: 'Враги народа', steam: 'Обновление данных Steam', apply: 'Заявки',
};
// Трекер присылает свои отметки отдельно, список разделов и действий в его app.js
const SITES = {
  site: { names: NAMES, tabs: TABS, acts: ACTS, rare: ['apply', 'chat', 'telegram', 'settings', 'enemies'], place: 'на сайте' },
  tracker: {
    names: { players: 'Игроки', player: 'Карточка игрока', squads: 'Команды', squad: 'Одна команда', search: 'Поиск игрока', events: 'События', servers: 'Серверы', server: 'Один сервер', alerts: 'Уведомления', settings: 'Настройки' },
    tabs: { ...Object.fromEntries(['players', 'squads', 'squad', 'events', 'alerts'].flatMap((k) => [[`${k}/main`, 'Свой список'], [`${k}/all`, 'Общий список']])), 'servers/main': 'Где играют наши', 'servers/top': 'Популярные' },
    acts: {
      add: 'Добавление игрока', drop: 'Удаление игрока', team: 'Сбор команды', crew: 'Правка команды', common: 'Перенос в общий список', bell: 'Уведомления об игроке', watch: 'Уведомления о команде', ways: 'Настройка уведомлений',
      note: 'Заметки', link: 'Привязка BattleMetrics', report: 'Ссылка на отчёт', poll: 'Кнопка «Обновить»', chart: 'График игрока', people: 'Кто на сервере', online: 'Онлайн сервера', seek: 'Поиск сервера', filter: 'Фильтры серверов', connect: 'Команда входа на сервер', steam: 'Переход в Steam', bm: 'Переход в BattleMetrics', back: 'Возврат на сайт SPQR',
    },
    rare: ['settings'], place: 'в трекере',
  },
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

const tabName = (w, part) => w.tabs[part] || (part.endsWith('/main') ? 'Главная вкладка' : part.split('/')[1]);
// Сколько раз человек открывал раздел целиком, вкладку или нажимал действие
const times = (p, part) => (part.includes('/') ? p.parts[part] || 0 : Object.entries(p.parts).reduce((n, [k, c]) => n + (k.startsWith(`${part}/`) ? c : 0), 0));

// Кто именно: имена под разделом или действием
function Who({ people, part, onPick }) {
  const list = people.map((p) => ({ p, n: times(p, part) })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  if (!list.length) return null;
  return html`<p class="use-who">${list.map(({ p, n }) => html`<button type="button" class="chip-btn" key=${p.id} title="Открыть человека" onClick=${() => onPick(p.id)}>${p.name} <b>${fmt(n)}</b></button>`)}</p>`;
}

const Line = ({ name, r, top, sub }) => html`<span class=${sub ? 'use-name sub' : 'use-name'}>${name}</span><span class="use-line" aria-hidden="true"><i style=${{ width: `${(r.clicks / top) * 100}%` }}></i></span><span class="use-num">${fmt(r.clicks)}</span><span class="use-num">${avg(r.people)}</span>`;
const Head = ({ what }) => html`<div class="use-row use-head"><span class="use-name">${what}</span><span class="use-line"></span><span class="use-num">Раз</span><span class="use-num">Людей в день</span></div>`;

// Один человек: что открывал и что делал
function Person({ p, w, from, today, open, onToggle }) {
  const secs = Object.keys(w.names).map((k) => ({ part: k, clicks: times(p, k) })).filter((r) => r.clicks).sort((a, b) => b.clicks - a.clicks);
  const acts = Object.entries(p.parts).filter(([k]) => k.startsWith('act/') && w.acts[k.slice(4)]).map(([part, clicks]) => ({ part, clicks })).sort((a, b) => b.clicks - a.clicks);
  const total = secs.reduce((n, r) => n + r.clicks, 0), top = Math.max(1, ...secs.map((r) => r.clicks)), actTop = Math.max(1, ...acts.map((r) => r.clicks)), visits = Object.keys(p.days).length;
  const phone = p.parts['dev/phone'], desk = p.parts['dev/desk'];
  const Row = ({ name, r, max, sub }) => html`<div class="use-row two"><span class=${sub ? 'use-name sub' : 'use-name'}>${name}</span><span class="use-line" aria-hidden="true"><i style=${{ width: `${(r.clicks / max) * 100}%` }}></i></span><span class="use-num">${fmt(r.clicks)}</span></div>`;
  return html`<li class="panel use-person" id=${`use-${p.id}`}><button type="button" class="use-face" aria-expanded=${open} onClick=${onToggle}><${Avatar} src=${p.avatar} name=${p.name} key=${p.avatar} />
      <span><strong>${p.name}</strong><small>Последний раз ${ago(p.last)}${phone && desk ? ', телефон и компьютер' : phone ? ', с телефона' : desk ? ', с компьютера' : ''}</small></span>
      <span class="use-face-num"><b>${fmt(total)}</b><small>${many(total, 'открытие', 'открытия', 'открытий')}</small></span></button>
    ${open && html`<div class="use-body">
      <p class="muted">${from === today ? 'За сегодня.' : `Дней ${w.place} за период: ${visits}.`}${secs.length > 0 && ` Чаще всего: ${secs.slice(0, 3).map((r) => w.names[r.part]).join(', ')}.`}</p>
      ${secs.length > 0 && html`<h3>Разделы</h3>${secs.map((r) => {
        const subs = Object.entries(p.parts).filter(([k]) => k.startsWith(`${r.part}/`)).map(([part, clicks]) => ({ part, clicks })).sort((a, b) => b.clicks - a.clicks);
        return html`<${Row} key=${r.part} name=${w.names[r.part]} r=${r} max=${top} />${(subs.length > 1 || (subs[0] && !subs[0].part.endsWith('/main'))) && subs.map((x) => html`<${Row} sub key=${x.part} name=${tabName(w, x.part)} r=${x} max=${top} />`)}`;
      })}`}
      ${acts.length > 0 && html`<h3>Действия</h3>${acts.map((r) => html`<${Row} key=${r.part} name=${w.acts[r.part.slice(4)]} r=${r} max=${actTop} />`)}`}</div>`}</li>`;
}

export function UsagePage({ site }) {
  const w = SITES[site];
  const [d, setD] = useState(null);
  const [folks, setFolks] = useState(null);
  const [span, setSpan] = useState(7);
  const [view, setView] = useState('all');
  const [who, setWho] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    let off = false;
    const load = () => {
      store.usageBoard(site).then((x) => { if (!off) setD(x); }, (e) => setD((x) => x || { error: e.message }));
      store.usagePeople(span, site).then((x) => { if (!off) setFolks(x); }, () => setFolks((x) => x || []));
    };
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { off = true; clearInterval(t); };
  }, [span, site]);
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
    return { from, days, sum, list, sections: list.filter((r) => w.names[r.part]), acts: list.filter((r) => r.part.startsWith('act/') && w.acts[r.part.slice(4)]) };
  }, [d, span, w]);
  if (d?.error) return html`<p class="notice">${d.error}</p>`;
  if (!v || !folks) return html`<p class="muted">Загрузка…</p>`;
  const total = v.days.reduce((n, x) => n + x.clicks, 0), folk = v.days.reduce((n, x) => n + x.people, 0) / v.days.length;
  const phone = v.sum['dev/phone']?.clicks || 0, desk = v.sum['dev/desk']?.clicks || 0;
  const top = Math.max(1, ...v.sections.map((r) => r.clicks)), actTop = Math.max(1, ...v.acts.map((r) => r.clicks));
  const idle = Object.keys(w.names).filter((k) => !v.sum[k] && !w.rare.includes(k)).map((k) => w.names[k]);
  const pick = (id) => { setView('people'); setQ(''); setWho(id); setTimeout(() => document.getElementById(`use-${id}`)?.scrollIntoView({ block: 'center' }), 60); };
  const shown = [...folks].sort((a, b) => b.last.localeCompare(a.last)).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const all = html`
    <dl class="use-sum"><div><dt>Открытий разделов</dt><dd>${fmt(total)}</dd></div><div><dt>${span === 1 ? 'Людей сегодня' : 'Людей в день, в среднем'}</dt><dd>${avg(folk)}</dd></div>
      ${phone + desk > 0 && html`<div><dt>Заходов с телефона</dt><dd>${Math.round((phone / (phone + desk)) * 100)}%</dd></div>`}</dl>
    ${v.days.length > 1 && html`<${Days} key=${span} days=${v.days} />`}
    <section class="panel use-list"><h2>Разделы</h2><p class="muted">Нажми на раздел: откроются вкладки и кто заходил.</p><${Head} what="Раздел" />
      ${v.sections.map((r) => {
        const subs = v.list.filter((x) => x.part.startsWith(`${r.part}/`));
        return html`<details key=${r.part}><summary class="use-row"><${Line} name=${w.names[r.part]} r=${r} top=${top} /></summary>
          ${subs.length > 1 ? subs.map((x) => html`<div key=${x.part}><div class="use-row"><${Line} sub name=${tabName(w, x.part)} r=${x} top=${top} /></div><${Who} people=${folks} part=${x.part} onPick=${pick} /></div>`) : html`<${Who} people=${folks} part=${r.part} onPick=${pick} />`}</details>`;
      })}
      ${idle.length > 0 && html`<p class="muted use-idle">Не открывали: ${idle.join(', ')}.</p>`}</section>
    <section class="panel use-list"><h2>Действия</h2>${v.acts.length ? html`<${Head} what="Действие" />${v.acts.map((r) => html`<details key=${r.part}><summary class="use-row"><${Line} name=${w.acts[r.part.slice(4)]} r=${r} top=${actTop} /></summary><${Who} people=${folks} part=${r.part} onPick=${pick} /></details>`)}` : html`<p class="muted">За этот период действий не было.</p>`}</section>`;
  const people = html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник" /></div>
    ${shown.length ? html`<ul class="use-people">${shown.map((p) => html`<${Person} key=${p.id} p=${p} w=${w} from=${v.from} today=${d.today} open=${who === p.id} onToggle=${() => setWho(who === p.id ? null : p.id)} />`)}</ul>` : html`<p class="muted">Никого не нашлось. Измени поиск или период.</p>`}`;
  return html`<div class="block usage">
    <div class="use-top"><div class="segments" role="group" aria-label="Что показать">${[['all', 'Общее'], ['people', `Люди ${folks.length}`]].map(([k, label]) => html`<button key=${k} aria-pressed=${view === k} onClick=${() => setView(k)}>${label}</button>`)}</div>
      <div class="segments" role="group" aria-label="Период">${SPANS.map(([n, label]) => html`<button key=${n} aria-pressed=${span === n} onClick=${() => setSpan(n)}>${label}</button>`)}</div></div>
    ${!total && !folks.length ? html`<div class="empty"><p>${d.since ? `За этот период ${w.place} никого не было.` : 'Сбор только начался. Первые числа появятся через минуту после того, как кто-нибудь из участников походит по разделам.'}</p></div>` : view === 'all' ? all : people}
    <p class="muted">Владельца и админов здесь нет.</p>
  </div>`;
}
