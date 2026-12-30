import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, PageHead, Dialog, Busy, Cross, Linkify, copy, ic } from './ui.js';
import { PlanPage } from './hqplan.js';
import { fmtMsk, fmtFull, ago, plural } from './logic.js';

const NETS = ['Rustoria', 'Rustafied', 'Rusticated', 'Rustopia', 'Rusty Moose', 'Facepunch'];
const SEEN = 'spqr-hq';
const seen = () => { try { return localStorage.getItem(SEEN); } catch { return null; } };
// Точка в меню: появился приказ, которого ты ещё не открывал
export const hqNews = (st) => (st.hq?.now && st.hq.now.id !== seen() ? 1 : 0);
const mapName = (m) => [m.size && `Размер ${m.size}`, m.seed != null && `seed ${m.seed}`].filter(Boolean).join(', ') || 'Карта сервера';
const ADDR = /^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/;
// Кодовый замок в Rust принимает 4 цифры. Простые коды вроде 1111, 1234 и годов подбирают первыми
function newCode(taken) {
  const box = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(box);
    if (box[0] >= 4294960000) continue;
    const c = String(box[0] % 10000).padStart(4, '0'), step = [1, 2, 3].map((i) => c[i] - c[i - 1]);
    if (/^(19|20)/.test(c) || c.slice(0, 2) === c.slice(2) || (step[0] === step[1] && step[1] === step[2]) || new Set(c).size < 3 || taken.includes(c)) continue;
    return c;
  }
}
const zone = () => new Date().getTimezoneOffset() !== -180;
const pad = (n) => String(n).padStart(2, '0');
const toInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function HqPage({ st, sub, third }) {
  useEffect(() => {
    store.loadHq().catch(fail);
    const t = setInterval(() => { if (!document.hidden) store.loadHq().catch(() => {}); }, 30_000);
    return () => clearInterval(t);
  }, []);
  const h = st.hq, now = h?.now;
  useEffect(() => { if (now) { try { localStorage.setItem(SEEN, now.id); } catch { /* без сохранения */ } } }, [now?.id]);
  const page = sub === 'old' || sub === 'plan' ? sub : h?.can && (sub === 'new' || (sub === 'edit' && now)) ? sub : '';
  const nav = [['hq', 'Приказ'], ['hq/plan', 'План'], ['hq/old', 'Прошлые']];
  return html`<section class="hq"><${PageHead} title="Штаб" lead=${{ plan: 'Выбираем на карте, где будем жить, ещё до вайпа.', '': 'Где играем, какая цель и какие пароли.', old: 'На каких серверах играли раньше. Пароли из старых приказов удалены.', new: 'Новый приказ заменит нынешний. Бот отправит его в Discord.', edit: 'Правка появится и в сообщении Discord, повторного тега не будет.' }[page]} nav=${nav} current=${page === 'old' || page === 'plan' ? `hq/${page}` : 'hq'}>
      ${h?.can && page === '' && html`<a class="btn btn-main" href="#/hq/new">Новый приказ</a>`}</${PageHead}>
    ${!h ? html`<p class="muted">Загрузка…</p>`
      : page === 'plan' ? html`<${PlanPage} st=${st} id=${third} />`
      : page === 'old' ? html`<${Old} list=${h.old} />`
      : page ? html`<${Form} key=${page} h=${h} order=${page === 'edit' ? now : null} />`
      : now ? html`<${Order} key=${now.id} o=${now} can=${h.can} />`
      : html`<div class="empty"><p>${h.can ? 'Приказа пока нет. Выбери сервер, впиши цель и пароли, бот разошлёт его в Discord.' : 'Приказа на этот вайп ещё нет. Он появится здесь, как только его напишет сенатор или админ.'}</p>${h.can && html`<a class="btn btn-main" href="#/hq/new">Написать приказ</a>`}</div>`}
  </section>`;
}

/* Блок на главной для своих */
export function OrderBlock({ st }) {
  const o = st.hq?.now, start = o?.starts_at && new Date(o.starts_at);
  return html`<section class="panel home-order"><header class="home-block-head"><h2>Приказ на вайп</h2>${o && html`<a class="act" href="#/hq">${ic('hq')}Весь приказ</a>`}</header>
    ${!st.hq ? html`<p class="muted">Загрузка…</p>` : !o ? html`<p class="muted">Приказа на этот вайп ещё нет.${st.hq.can ? html` <a href="#/hq/new">Написать</a>` : ''}</p>`
      : html`<h3>${o.server_name}</h3>${start && html`<p class="hq-start"><b>${start > new Date() ? 'Начинаем' : 'Начали'} ${fmtMsk(start)}</b></p>`}${o.goal && html`<p>${o.goal}</p>`}
        ${(o.home?.square || o.server_addr) && html`<div class="home-order-foot">${o.server_addr && html`<a class="btn btn-main" href=${`steam://connect/${o.server_addr}`}>Зайти на сервер</a>`}${o.home?.square && html`<span class="muted">Живём в квадрате <b>${o.home.square}</b></span>`}</div>`}`}</section>`;
}

/* ---------- Действующий приказ ---------- */
function useLook(addr) {
  const [d, setD] = useState(null);
  useEffect(() => {
    setD(null);
    if (!addr) return undefined;
    let on = true;
    const load = () => store.hqDo({ action: 'look', addr }).then((x) => on && setD(x), () => on && setD((y) => y || {}));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { on = false; clearInterval(t); };
  }, [addr]);
  return d;
}
const Facts = ({ s, w }) => html`<dl class="hq-facts">
  ${s && html`<div><dt>Сейчас играют</dt><dd>${s.players} из ${s.max}</dd></div>
    ${s.queue > 0 && html`<div><dt>В очереди</dt><dd>${s.queue}</dd></div>`}
    ${s.wiped && html`<div><dt>Последний вайп</dt><dd title=${fmtFull(s.wiped)}>${ago(s.wiped)}</dd></div>`}
    ${s.team && html`<div><dt>Игроков в команде</dt><dd>до ${s.team}</dd></div>`}`}
  ${w && html`<div><dt>Размер карты</dt><dd>${w.size}</dd></div>`}</dl>`;

function Order({ o, can }) {
  const d = useLook(o.server_addr);
  const [close, setClose] = useState(false);
  const send = () => attempt(async () => { await store.postOrder(o.id); }, 'Приказ в Discord обновлён');
  const start = o.starts_at && new Date(o.starts_at);
  return html`<article class="hq-order">
    ${can && (o.error || o.dirty) && html`<div class="notice hq-send"><p>${o.error ? `В Discord не ушло: ${o.error}.` : o.posted ? 'В Discord ещё старая версия приказа.' : 'Приказ есть только на сайте, в Discord его ещё нет.'}</p><${Busy} class="btn btn-main" onClick=${send}>${o.posted ? 'Обновить в Discord' : 'Отправить в Discord'}</${Busy}></div>`}
    <div class="hq-main">
      <section class="panel hq-server"><h2>${o.server_name}</h2>
        ${o.server_addr && html`<p class="hq-connect"><code>client.connect ${o.server_addr}</code><button class="btn" onClick=${() => copy(`client.connect ${o.server_addr}`, 'Скопировано. Вставь в консоль Rust, она открывается по F1')}>Скопировать</button><a class="btn" href=${`steam://connect/${o.server_addr}`}>Зайти</a></p>`}
        ${start && html`<p class="hq-start"><b>${start > new Date() ? 'Начинаем' : 'Начали'} ${fmtMsk(start)}</b>${zone() && html` <span class="muted">у тебя ${start.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</span>`}</p>`}
        ${o.server_addr && (!d ? html`<p class="muted">Узнаю, что на сервере…</p>` : d.server ? html`<${Facts} s=${d.server} w=${d.map} />` : html`<p class="muted">Сервер сейчас не отвечает. Возможно, он вайпается.</p>`)}</section>
      <div class="hq-pair">${o.passes.length > 0 && html`<section class="panel"><h2>Пароли</h2><ul class="hq-codes">${o.passes.map((x, i) => html`<${Code} key=${i} x=${x} />`)}</ul><p class="muted">Скрыты, чтобы не попали на стрим. Когда выйдет новый приказ, исчезнут.</p></section>`}
        <${Home} home=${o.home} can=${can} /></div>
      ${o.goal && html`<section class="panel hq-goal"><h2>Цель на вайп</h2><p>${o.goal}</p></section>`}
      ${o.body && html`<section class="panel"><h2>Игрокам</h2><p class="hq-body"><${Linkify} text=${o.body} /></p></section>`}
    </div>
    <aside class="hq-side">${o.map ? html`<${MapCard} m=${o.map} />` : o.server_addr && !d ? html`<div class="panel hq-nomap"><h2>Карта</h2><p class="muted">Ищу карту сервера…</p></div>`
      : d?.map || d?.next ? html`${d.next && html`<${Next} n=${d.next} />`}${d.map && html`<h3>Сейчас на сервере</h3><${MapCard} m=${d.map} />`}<p class="muted">Когда сервер вайпнется, его новая карта появится в приказе сама.</p>`
      : html`<div class="panel hq-nomap"><h2>Карта</h2><p class="muted">${o.server_addr ? 'Карту сервера пока не видно. Когда он вайпнется, сайт поищет её сам.' : 'Ссылку на карту ещё не добавили.'}</p>${can && html`<a class="btn" href="#/hq/edit">Добавить карту</a>`}</div>`}
      <p class="muted">Приказ подписал ${o.by_name}, ${fmtFull(o.created_at)}.${o.edited_at ? ` Поправил ${o.edited_by}, ${ago(o.edited_at)}.` : ''}</p>
      ${can && html`<div class="hq-tools"><a class="btn" href="#/hq/edit">Изменить</a><button class="btn btn-quiet" onClick=${() => setClose(true)}>Снять приказ</button></div>`}</aside>
    ${close && html`<${Dialog} title="Снять приказ?" onClose=${() => setClose(false)}><p>Приказ уйдёт в прошлые, пароли исчезнут с сайта и из сообщения в Discord.</p>
      <div class="actions"><button class="btn" onClick=${() => setClose(false)}>Назад</button><${Busy} class="btn btn-danger" onClick=${async () => { if (await attempt(() => store.closeOrder(o.id), 'Приказ снят')) setClose(false); }}>Снять приказ</${Busy}></div></${Dialog}>`}
  </article>`;
}
function Code({ x }) {
  const [on, setOn] = useState(false);
  return html`<li><span>${x.name || 'Пароль'}</span><button class="hq-code" aria-pressed=${on} onClick=${() => setOn(!on)} title=${on ? 'Скрыть' : 'Показать'}>${on ? x.code : 'Показать'}</button><button class="act act-icon" title="Скопировать пароль" aria-label="Скопировать пароль" onClick=${() => copy(x.code, 'Пароль скопирован')}>${ic('copy')}</button></li>`;
}
// Где живём. Правится прямо здесь, без формы приказа, и в Discord не уходит
function Home({ home, can }) {
  const [f, setF] = useState(null);
  const save = async (e) => { e.preventDefault(); if (await attempt(() => store.setHome(f.square, f.note, f.square === (home?.square || '') ? home?.place : null), 'Место жительства сохранено')) setF(null); };
  return html`<section class="panel hq-home"><header><h2>Место жительства</h2>${can && !f && html`<button class="btn" onClick=${() => setF({ square: home?.square || '', note: home?.note || '' })}>${home ? 'Изменить' : 'Указать'}</button>`}</header>
    ${f ? html`<form onSubmit=${save}><label class="field"><span>Квадрат</span><input autofocus maxlength="20" placeholder="K14" value=${f.square} onInput=${(e) => setF({ ...f, square: e.target.value })} /></label>
        <label class="field"><span>Пояснение</span><textarea rows="3" maxlength="600" placeholder="У реки, со стороны супермаркета" value=${f.note} onInput=${(e) => setF({ ...f, note: e.target.value })}></textarea></label>
        <div class="actions"><button type="button" class="btn" onClick=${() => setF(null)}>Отмена</button><button class="btn btn-main">Сохранить</button></div></form>`
      : home ? html`${home.square && html`<p class="hq-square">${home.square}</p>`}${home.note && html`<p class="hq-body">${home.note}</p>`}<p class="muted">${home.by}, ${ago(home.at)}.${home.place && html` <a class="act" href="#/hq/plan">${ic('map')}Показать на плане</a>`}</p>`
      : html`<p class="muted">${can ? 'Пока не выбрали. Впиши квадрат или отметь место во вкладке «План».' : 'Пока не выбрали.'}</p>`}</section>`;
}
function MapCard({ m }) {
  const [broken, setBroken] = useState(false);
  const inside = html`${m.image && !broken && html`<img src=${m.image} alt="Карта сервера" loading="lazy" onError=${() => setBroken(true)} />`}<span><b>${mapName(m)}</b><small>${m.url ? 'Открыть на RustMaps' : 'Открыть картинку'}</small></span>`;
  return html`<a class="panel hq-map" href=${m.url || m.image} target="_blank" rel="noopener noreferrer">${inside}</a>`;
}
// Карта следующего вайпа: Rustoria выбирает её голосованием игроков
function Next({ n, onTake }) {
  const when = (t) => fmtMsk(new Date(t));
  if (!n.map) return html`<p class="hq-vote">Карту следующего вайпа выберут игроки. <a href=${n.url} target="_blank" rel="noopener noreferrer">Голосование на Rustoria</a> откроется ${when(n.starts)}.</p>`;
  return html`<div class="hq-guess"><${MapCard} m=${n.map} /><div><h3>${n.open ? 'Лидирует в голосовании за следующий вайп' : 'Победила в голосовании за следующий вайп'}</h3>
    <p class="muted">${n.votes} из ${n.total} ${plural(n.total, 'голоса', 'голосов', 'голосов')}.${n.open && n.ends ? ` Голосование идёт до ${when(n.ends)}, лидер ещё может смениться.` : ''} <a class="act" href=${n.url} target="_blank" rel="noopener noreferrer">${ic('ext')}Открыть голосование</a></p>
    ${onTake && html`<button type="button" class="btn" onClick=${() => onTake(n.map)}>Взять эту карту</button>`}</div></div>`;
}
function Old({ list }) {
  if (!list.length) return html`<p class="muted">Прошлых приказов ещё нет.</p>`;
  return html`<ul class="cards">${list.map((o) => html`<li class="panel hq-old" key=${o.id}><header><h2>${o.server_name}</h2><span class="muted">${fmtFull(o.created_at)}, ${o.by_name}</span></header>
    ${o.goal && html`<p><strong>Цель:</strong> ${o.goal}</p>`}${o.body && html`<p class="hq-body">${o.body}</p>`}${o.map && html`<p><a class="act" href=${o.map.url || o.map.image} target="_blank" rel="noopener noreferrer">${ic('map')}${mapName(o.map)}</a></p>`}</li>`)}</ul>`;
}

/* ---------- Форма ---------- */
function Form({ h, order }) {
  const fresh = !order, draft = useRef(order?.id || crypto.randomUUID());
  const [server, setServer] = useState(order ? { name: order.server_name, addr: order.server_addr } : null);
  const [f, setF] = useState({ at: order?.starts_at ? toInput(new Date(order.starts_at)) : '', goal: order?.goal || '', body: order?.body || '' });
  const [link, setLink] = useState(order?.map?.url || '');
  const [map, setMap] = useState(order?.map || null);
  const [codes, setCodes] = useState(() => (order?.passes.length ? order.passes : [{ name: 'Замки', code: '' }]).map((x, i) => ({ ...x, key: i })));
  const [passDiscord, setPassDiscord] = useState(order ? order.pass_discord : true);
  const [toDiscord, setToDiscord] = useState(true);
  const [rights, setRights] = useState(null);
  const [asking, setAsking] = useState(false);
  const d = useLook(ADDR.test(server?.addr || '') ? server.addr : null);
  useEffect(() => { store.hqDo({ action: 'rights' }).then(setRights, () => {}); }, []);
  const put = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const code = (key, k, v) => setCodes((l) => l.map((x) => (x.key === key ? { ...x, [k]: v } : x)));
  const passes = codes.filter((x) => x.code.trim()).map(({ name, code: c }) => ({ name: name.trim(), code: c.trim() }));
  const goesOut = fresh ? toDiscord : order.posted;
  const save = async () => {
    // Время не трогали: оставляем как было
    const starts_at = !f.at ? null : order?.starts_at && f.at === toInput(new Date(order.starts_at)) ? order.starts_at : new Date(f.at).toISOString();
    const ok = await attempt(() => store.saveOrder({ id: draft.current, fresh, server_name: server.name, server_addr: server.addr || null, starts_at, map, passes, goal: f.goal, body: f.body, pass_discord: passDiscord }));
    if (!ok) return;
    location.hash = '#/hq';
    // Приказ уже сохранён. Если Discord откажет, на странице останется кнопка «Отправить»
    if (goesOut || !fresh) await attempt(() => store.postOrder(fresh ? draft.current : null), goesOut ? (fresh ? 'Приказ опубликован и отправлен в Discord' : 'Приказ исправлен') : 'Приказ исправлен');
    else { toast('Приказ опубликован на сайте'); await store.loadHq(); }
  };
  const submit = (e) => { e.preventDefault(); if (link.trim() && !map) return toast('Нажми «Загрузить карту» или убери ссылку', { error: true }); if (fresh && toDiscord) setAsking(true); else save(); };
  return html`<form class="hq-form" onSubmit=${submit}>
    <section class="panel"><h2>Сервер</h2><${PickServer} h=${h} d=${d} value=${server} onPick=${setServer} /></section>
    <section class="panel"><h2>Пароли на вайп</h2>
      <ul class="hq-pass">${codes.map((x) => html`<li key=${x.key}><input maxlength="40" aria-label="От чего пароль" placeholder="От чего" value=${x.name} onInput=${(e) => code(x.key, 'name', e.target.value)} /><input maxlength="40" aria-label=${`Пароль: ${x.name || 'без названия'}`} placeholder="Пароль" autocomplete="off" value=${x.code} onInput=${(e) => code(x.key, 'code', e.target.value)} />
        <button type="button" class="btn" onClick=${() => code(x.key, 'code', newCode(codes.map((y) => y.code)))}>Сгенерировать</button>
        <button type="button" class="icon-btn" aria-label="Убрать пароль" onClick=${() => setCodes(codes.filter((y) => y.key !== x.key))}><${Cross} /></button></li>`)}</ul>
      ${codes.length < 8 && html`<button type="button" class="btn" onClick=${() => setCodes([...codes, { name: '', code: '', key: Math.max(-1, ...codes.map((x) => x.key)) + 1 }])}>Добавить пароль</button>`}
      <p class="muted">«Сгенерировать» даёт случайный код из 4 цифр для кодового замка. Простые вроде 1234 и 2020 не выпадут.</p>
      <label class="check"><input type="checkbox" checked=${passDiscord} onChange=${(e) => setPassDiscord(e.target.checked)} /><span>Написать пароли и в Discord. Там они откроются по клику</span></label></section>
    <section class="panel"><h2>Карта</h2><${PickMap} addr=${ADDR.test(server?.addr || '')} d=${d} link=${link} setLink=${setLink} map=${map} setMap=${setMap} /></section>
    <section class="panel"><h2>Задача</h2>
      <label class="field"><span>Цель на вайп</span><input maxlength="500" placeholder="Держать карьер и закрыть нефтевышки" value=${f.goal} onInput=${put('goal')} /></label>
      <label class="field"><span>Когда начинаем</span><input type="datetime-local" value=${f.at} onInput=${put('at')} />${f.at && zone() && html`<small>${fmtMsk(f.at)}</small>`}</label>
      <label class="field"><span>Игрокам</span><textarea rows="5" maxlength="1500" placeholder="Где собираемся, кто за что отвечает, что взять" value=${f.body} onInput=${put('body')}></textarea></label></section>
    <section class="panel hq-end"><h2>Публикация</h2>
      ${fresh ? html`<label class="check"><input type="checkbox" checked=${toDiscord} onChange=${(e) => setToDiscord(e.target.checked)} /><span>Отправить в Discord${h.channel ? `, канал «${h.channel}»` : ''}${h.ping?.length ? `, с тегом: ${h.ping.join(', ')}` : ''}</span></label>`
        : html`<p class="muted">${order.posted ? 'Сообщение в Discord поправится само, никого второй раз не тегнет.' : 'В Discord этот приказ ещё не отправляли.'}</p>`}
      ${goesOut && rights && !rights.send && html`<p class="notice">Бот не может писать в этот канал. Дай ему в настройках канала права «Просматривать канал», «Отправлять сообщения» и «Встраивать ссылки».</p>`}
      ${goesOut && rights?.send && fresh && !rights.ping && html`<p class="notice">Теги могут не сработать: дай боту право «Упоминать @everyone, @here и все роли» или разреши упоминать эти роли в их настройках.</p>`}
      ${goesOut && rights?.send && !rights.embed && html`<p class="notice">Картинки карты в Discord не будет: у бота нет права «Встраивать ссылки».</p>`}
      ${fresh && h.now && html`<p class="muted">Приказ «${h.now.server_name}» уйдёт в прошлые, его пароли исчезнут.</p>`}
      <div class="actions"><a class="btn" href="#/hq">Отмена</a><button class="btn btn-main btn-big" disabled=${!server?.name.trim()}>${fresh ? 'Опубликовать приказ' : 'Сохранить'}</button></div></section>
    ${asking && html`<${Dialog} title="Отправить приказ в Discord?" onClose=${() => setAsking(false)}>
      <p>${h.ping?.length ? `Бот тегнет роли: ${h.ping.join(', ')}.` : 'Без тегов.'} ${h.channel ? `Канал «${h.channel}».` : ''}</p>
      <blockquote class="letter">${[`Приказ на вайп`, `Сервер: ${server.name}`, f.at && `Начинаем: ${fmtMsk(f.at)}`, f.goal && `Цель: ${f.goal}`, passes.length > 0 && passDiscord && `Пароли: ${passes.length} ${plural(passes.length, 'штука', 'штуки', 'штук')}, откроются по клику`, map && `Карта: ${mapName(map)}`, f.body && `\n${f.body}`].filter(Boolean).join('\n')}</blockquote>
      <p class="muted">Текст потом можно поправить, а тег уже не отменить.</p>
      <div class="actions"><button type="button" class="btn" onClick=${() => setAsking(false)}>Назад</button><${Busy} class="btn btn-main" onClick=${save}>Да, отправить</${Busy}></div></${Dialog}>`}
  </form>`;
}

const Line = ({ s, onPick }) => html`<li><button type="button" class="hq-line" onClick=${() => onPick({ name: s.name, addr: s.addr })}><span><b>${s.name}</b><small>${[s.addr, s.wiped && `вайп ${ago(s.wiped)}`, s.team && `команда до ${s.team}`].filter(Boolean).join(', ')}</small></span>${s.max > 0 && html`<span class="hq-pop">${s.players}<small>из ${s.max}</small></span>`}</button></li>`;
function PickServer({ h, d, value, onPick }) {
  const [mode, setMode] = useState(value && !value.addr ? 'own' : 'find');
  const [open, setOpen] = useState(!value);
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [bad, setBad] = useState('');
  const n = useRef(0);
  useEffect(() => {
    const t = q.trim(), me = ++n.current;
    setBad('');
    if (t.length < 2) { setList(null); return undefined; }
    const w = setTimeout(() => store.hqDo({ action: 'search', q: t }).then((r) => { if (me === n.current) setList(r.list); }, (e) => { if (me === n.current) { setList([]); setBad(e.message); } }), 350);
    return () => clearTimeout(w);
  }, [q]);
  const take = (s) => { onPick(s); setOpen(false); };
  if (!open && value && mode === 'find') return html`<div class="hq-picked"><div><b>${value.name}</b><small>${value.addr}</small></div><button type="button" class="btn" onClick=${() => setOpen(true)}>Выбрать другой</button></div>
    ${d?.server && html`<${Facts} s=${d.server} w=${d.map} />`}`;
  const recent = (h.servers || []);
  return html`<div class="segments" role="group" aria-label="Как указать сервер">${[['find', 'Найти сервер'], ['own', 'Вписать свой']].map(([k, t]) => html`<button type="button" key=${k} aria-pressed=${mode === k} onClick=${() => { setMode(k); if (k === 'own') onPick({ name: '', addr: '' }); else { onPick(null); setOpen(true); } }}>${t}</button>`)}</div>
    ${mode === 'own' ? html`<div class="hq-own"><label class="field"><span>Название сервера</span><input required maxlength="160" autofocus value=${value?.name || ''} onInput=${(e) => onPick({ name: e.target.value, addr: value?.addr || '' })} /></label>
        <label class="field"><span>Адрес, если знаешь</span><input placeholder="80.242.59.93:28010" pattern="\\s*\\d{1,3}(\\.\\d{1,3}){3}:\\d{1,5}\\s*" title="IP и порт, например 80.242.59.93:28010" value=${value?.addr || ''} onInput=${(e) => onPick({ name: value?.name || '', addr: e.target.value.trim() })} /></label></div>`
      : html`<input class="search hq-find" type="search" autocomplete="off" spellcheck="false" placeholder="Название или IP, например rustoria eu east long" aria-label="Название или IP сервера" value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        <div class="hq-nets">${NETS.map((x) => html`<button type="button" class="meet-add" key=${x} onClick=${() => setQ(x)}>${x}</button>`)}</div>
        ${bad ? html`<p class="notice">${bad}</p>` : q.trim().length < 2 ? recent.length > 0 && html`<h3>Уже играли</h3><ul class="hq-list">${recent.map((s) => html`<${Line} key=${s.addr} s=${s} onPick=${take} />`)}</ul>`
          : !list ? html`<p class="muted">Ищу…</p>` : list.length ? html`<ul class="hq-list">${list.map((s) => html`<${Line} key=${s.addr} s=${s} onPick=${take} />`)}</ul>` : html`<p class="muted">Такого сервера в списке Steam нет. Проверь название или впиши свой.</p>`}`}`;
}

function PickMap({ addr, d, link, setLink, map, setMap }) {
  const take = (m) => { setMap(m); setLink(m.url || ''); };
  const load = () => attempt(async () => { const { map: m } = await store.hqDo({ action: 'map', url: link.trim() }); take(m); });
  if (map) return html`<div class="hq-mapped"><${MapCard} m=${map} /><button type="button" class="btn" onClick=${() => { setMap(null); setLink(''); }}>Убрать карту</button></div>`;
  return html`<p class="muted">${addr ? 'Можно ничего не выбирать: когда сервер вайпнется, сайт сам найдёт новую карту и добавит её в приказ и в сообщение Discord.' : 'Выбери сервер, и сайт найдёт его карту сам.'}</p>
    ${addr && !d && html`<p class="muted">Ищу карту сервера…</p>`}
    ${d?.next && html`<${Next} n=${d.next} onTake=${take} />`}
    ${d?.map && html`<div class="hq-guess"><${MapCard} m=${d.map} /><div><h3>Сейчас на сервере эта карта</h3><p class="muted">Бери её, если заходите на текущий вайп. После вайпа карта сменится.</p><button type="button" class="btn" onClick=${() => take(d.map)}>Взять эту карту</button></div></div>`}
    ${addr && d && !d.map && html`<p class="muted">Карту, которая стоит сейчас, найти не вышло.</p>`}
    <div class="hq-link"><label class="field"><span>Или своя ссылка с RustMaps</span><input inputmode="url" placeholder="https://rustmaps.com/map/…" value=${link} onInput=${(e) => setLink(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); if (link.trim()) load(); } }} /></label><${Busy} class="btn" disabled=${!link.trim()} onClick=${load}>Загрузить карту</${Busy}></div>`;
}
