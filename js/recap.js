import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Avatar } from './ui.js';
import { roster, sumStats, gain, statOf, playerName, playerAvatar, fmtDay, fmtMsk, fmt, lasted, plural, people } from './logic.js';
import { TOPS } from './games.js';

const n = (x) => Math.round(x).toLocaleString('ru-RU');
const word = (...f) => (x) => `${n(x)} ${plural(Math.round(x), ...f)}`;
const ratio = (x) => fmt(Math.round(x * 100) / 100);
// Раздел: [титул, что считаем, счётчик, подпись для публикации, условие]
const GROUPS = [
  ['Бой', [
    ['Лучший стрелок', 'Убийства игроков', 'kill_player', word('убийство', 'убийства', 'убийств')],
    ['Лучший К/Д', 'Убийств на одну смерть, от 10 убийств', 'kd', (x) => `К/Д ${ratio(x)}`, (g) => statOf(g, 'kill_player') >= 10],
    ['Точно в голову', 'Попадания в голову', 'headshot|headshots', word('попадание', 'попадания', 'попаданий')]]],
  ['Добыча', [
    ['Лесоруб', 'Дерево', 'harvested_wood|harvest.wood', (x) => `${n(x)} дерева`],
    ['Каменотёс', 'Камень', 'harvested_stones|harvest.stones', (x) => `${n(x)} камня`],
    ['Шахтёр', 'Металл', 'acquired_metal.ore|harvest.metal_ore', (x) => `${n(x)} металла`],
    ['Старьёвщик', 'Скрап', 'acquired_scrap', (x) => `${n(x)} скрапа`]]],
  ['Рейды и стройка', [
    ['Ракетчик', 'Выпущено ракет', 'rocket_fired', word('ракета', 'ракеты', 'ракет')],
    ['Строитель', 'Поставлено блоков', 'placed_blocks', word('блок', 'блока', 'блоков')]]],
  ['Выживание', [
    ['Железный игрок', 'Часы в Rust', 'hours', (x) => `${n(x)} ч в игре`],
    ['Медик', 'Поднял раненых', 'wounded_assisted', (x) => `поднял ${n(x)} ${plural(Math.round(x), 'раненого', 'раненых', 'раненых')}`],
    ['Бессмертный', 'Сколько раз возродился', 'deaths', (x) => `возродился ${n(x)} ${plural(Math.round(x), 'раз', 'раза', 'раз')}`]]],
];
const TOTALS = [['Часов в игре', 'hours'], ['Убийств', 'kill_player'], ['Смертей', 'deaths'], ['Ракет', 'rocket_fired']];
const PLACES = 3;

export function recapOf(st, wipe) {
  const byId = new Map((st.stats[wipe.id] || []).map((r) => [r.player_id, r])), start = Date.parse(wipe.started_at);
  const crew = roster(st.players).filter((p) => p.side !== 'guest').map((p) => ({ p, rows: [p, ...(p.more || [])].map((x) => byId.get(x.id)).filter(Boolean) })).filter((x) => x.rows.length);
  const all = crew.map((x) => ({ ...x, g: sumStats(x.rows.map(gain)) })).filter((x) => Object.values(x.g).some((v) => v > 0));
  const total = (k) => all.reduce((s, x) => s + (statOf(x.g, k) || 0), 0);
  const groups = GROUPS.map(([name, list]) => ({ name, list: list.map(([title, what, k, text, ok]) => {
    const top = all.filter((x) => (!ok || ok(x.g)) && statOf(x.g, k) >= (k === 'kd' ? 0.01 : 1)).map((x) => ({ p: x.p, v: statOf(x.g, k) })).sort((a, b) => b.v - a.v);
    return top.length > 0 && { title, what, top: top.slice(0, PLACES).map(({ p, v }) => ({ p, v: k === 'kd' ? ratio(v) : n(v), text: text(v), place: top.findIndex((x) => x.v === v) + 1 })), total: k === 'kd' ? null : n(total(k)) };
  }).filter(Boolean) })).filter((x) => x.list.length);
  // Кто чаще всех первый. Смерти не в счёт
  const wins = new Map();
  for (const x of groups.flatMap((y) => y.list)) if (x.title !== 'Бессмертный') wins.set(x.top[0].p, (wins.get(x.top[0].p) || 0) + 1);
  const most = Math.max(0, ...wins.values()), best = most > 1 ? [...wins].filter(([, c]) => c === most).map(([p]) => p) : [];
  const end = wipe.ended_at ? Date.parse(wipe.ended_at) : Date.now();
  const held = (st.meets?.list || []).filter((m) => !m.canceled_at && Date.parse(m.starts_at) >= start && Date.parse(m.starts_at) <= end);
  // Кого Steam открыл позже начала вайпа, тому прошлое не засчитано
  const late = all.map((x) => ({ p: x.p, at: Math.min(...x.rows.map((r) => Date.parse(r.since))) })).filter((x) => x.at - start > 36e5);
  return { players: all.length, totals: TOTALS.map(([t, k]) => [t, total(k)]).filter(([, v]) => v >= 1), groups, best, most, meets: held.length, late, fresh: Math.max(0, ...crew.flatMap((x) => x.rows.map((r) => Date.parse(r.updated_at)))) };
}
const dates = (w) => (w.ended_at ? `${fmtDay(w.started_at)} – ${fmtDay(w.ended_at)}` : `с ${fmtDay(w.started_at)}, ещё идёт`);
const span = (w) => lasted((w.ended_at ? Date.parse(w.ended_at) : Date.now()) - Date.parse(w.started_at)).slice(0, 2).filter(([x]) => x).map((x) => x.join(' ')).join(' ') || 'меньше часа';
export const recapText = (r) => [`Играли: ${people(r.players)}.${r.meets ? ` Сборов: ${r.meets}.` : ''}${r.best.length ? ` Больше всего первых мест (${r.most}): ${r.best.map(playerName).join(', ')}.` : ''}`, r.totals.map(([t, v]) => `${t}: ${n(v)}`).join('\n'),
  ...r.groups.map((x) => [x.name, ...x.list.map((y) => `${y.title}: ${playerName(y.top[0].p)}, ${y.top[0].text}`)].join('\n'))].filter(Boolean).join('\n\n');

/* Сколько идёт или шёл вайп. Идущий тикает */
function useNow(on, every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!on) return; const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [on]);
  return now;
}
export function WipeClock({ wipe }) {
  const now = useNow(!wipe.ended_at), [d, h, m, s] = lasted((wipe.ended_at ? Date.parse(wipe.ended_at) : now) - Date.parse(wipe.started_at)), two = (x) => String(x).padStart(2, '0');
  return html`<span class="wipe-clock">${wipe.ended_at ? 'Вайп шёл' : 'Вайп идёт'} <b role="timer">${d[0] > 0 && `${d.join(' ')} `}${two(h[0])}:${two(m[0])}:${two(s[0])}</b><span>${wipe.ended_at ? `${fmtDay(wipe.started_at)} – ${fmtDay(wipe.ended_at)}` : `с ${fmtMsk(Date.parse(wipe.started_at))}`}</span></span>`;
}
function Period({ wipe, r }) {
  const now = useNow(!wipe.ended_at), parts = lasted((wipe.ended_at ? Date.parse(wipe.ended_at) : now) - Date.parse(wipe.started_at));
  return html`<div class="recap-period panel">
    <div><h2>${wipe.ended_at ? 'Вайп шёл' : 'Вайп идёт'}</h2><p class="count-parts" role="timer">${(wipe.ended_at ? parts.slice(0, 3) : parts).map(([x, w], i) => html`<span key=${i}><b>${x}</b> ${w}</span>`)}</p></div>
    <dl><div><dt>Начало</dt><dd>${fmtMsk(Date.parse(wipe.started_at))}</dd></div><div><dt>Конец</dt><dd>${wipe.ended_at ? fmtMsk(Date.parse(wipe.ended_at)) : 'Ещё идёт, места меняются'}</dd></div>${!wipe.ended_at && r?.fresh > 0 && html`<div><dt>Последние цифры</dt><dd>${fmtMsk(r.fresh)}</dd></div>`}${wipe.ended_at && html`<div><dt>Итоги</dt><dd>${wipe.recap_at ? 'Опубликованы' : 'Ещё не опубликованы'}</dd></div>`}</dl></div>`;
}
const Nom = ({ x, open }) => html`<article class="recap-nom panel"><header><h4>${x.title}</h4><p>${x.what}</p></header>
  <ol>${x.top.map(({ p, v, place }) => html`<li key=${p.id} class=${`recap-p${place}`}><span class="place-n">${place}</span><${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} /><button type="button" class="name" onClick=${() => open(p.id)} title="Открыть карточку">${playerName(p)}</button><b>${v}</b></li>`)}</ol>
  ${x.total && html`<footer><span>Весь клан</span><b>${x.total}</b></footer>`}</article>`;

/* Последний закончившийся вайп без опубликованных итогов */
export const recapDue = (st) => { const w = st.wipes.filter((x) => x.ended_at).pop(); return w && !w.recap_at && Date.now() - Date.parse(w.ended_at) < 14 * 864e5 ? w : null; };

export function RecapPage({ st, isAdmin, open, third }) {
  const list = [...st.wipes].reverse();
  const [id, setId] = useState(() => (list.some((w) => w.id === third) ? third : (list.find((w) => w.ended_at || Date.now() - Date.parse(w.started_at) > 864e5) || list[0])?.id));
  const [send, setSend] = useState(false);
  const wipe = list.find((w) => w.id === id);
  useEffect(() => { store.loadMeets().catch(() => {}); }, []);
  useEffect(() => { if (wipe && !st.stats[wipe.id]) store.loadStats(wipe.id).catch(fail); }, [id]);
  const r = wipe && st.stats[wipe.id] && recapOf(st, wipe);
  return html`<section><${PageHead} title="Итоги вайпа" lead="Кто чем отличился и что наиграл весь клан." nav=${TOPS} current="wipe/recap">
      ${isAdmin && r?.players > 0 && html`<button class="btn btn-main" onClick=${() => setSend(true)}>Опубликовать</button>`}</${PageHead}>
    ${!wipe ? html`<p class="muted">Вайп ещё не начат.</p>` : html`
      ${list.length > 1 && html`<label class="recap-pick"><span>Какой вайп</span><select value=${id} onChange=${(e) => setId(e.target.value)}>${list.map((w) => html`<option key=${w.id} value=${w.id}>${w.ended_at ? dates(w) : 'Текущий вайп'}</option>`)}</select></label>`}
      <${Period} wipe=${wipe} r=${r} />
      ${!r ? html`<p class="muted">Загрузка…</p>` : !r.players ? html`<div class="empty panel"><p>За этот вайп данных нет. Steam отдаёт их только у тех, кто открыл игровую информацию.</p></div>` : html`
        <dl class="recap-totals">${[['Игроков', r.players], ...(r.meets ? [['Сборов', r.meets]] : []), ...r.totals].map(([t, v]) => html`<div key=${t}><dd>${n(v)}</dd><dt>${t}</dt></div>`)}</dl>
        ${r.best.length > 0 && html`<div class="recap-best panel"><span class="recap-faces">${r.best.map((p) => html`<${Avatar} src=${playerAvatar(p)} name=${playerName(p)} key=${playerAvatar(p)} />`)}</span><div><h3>Больше всего первых мест</h3><p>${r.best.map((p, i) => html`${i > 0 && ', '}<button type="button" class="name" key=${p.id} onClick=${() => open(p.id)}>${playerName(p)}</button>`)}</p></div><b>${r.most}</b></div>`}
        ${r.groups.map((x) => html`<section class="recap-group" key=${x.name}><h3>${x.name}</h3><div>${x.list.map((y) => html`<${Nom} key=${y.title} x=${y} open=${open} />`)}</div></section>`)}
        ${r.late.length > 0 && html`<p class="muted recap-late">Считаются не с начала вайпа, статистика открылась позже: ${r.late.map((x) => `${playerName(x.p)} (с ${fmtMsk(x.at).replace(/,.*/, '')})`).join(', ')}.</p>`}`}
      <p class="muted">Считается игра на всех серверах Rust по данным Steam, поэтому цифры примерные. Кто скрыл статистику, в итоги не попадает.</p>`}
    ${send && html`<${Publish} st=${st} wipe=${wipe} r=${r} onClose=${() => setSend(false)} />`}
  </section>`;
}

const cut = (g, text, max) => { let t = String(text); if (g.measureText(t).width <= max) return t; while (t && g.measureText(`${t}…`).width > max) t = [...t].slice(0, -1).join(''); return `${t}…`; };
async function drawCard(wipe, r) {
  const W = 1200, tot = [['Игроков', r.players], ...(r.meets ? [['Сборов', r.meets]] : []), ...r.totals].slice(0, 6), cell = 1080 / Math.max(4, tot.length);
  const rows = r.groups.map((x) => Math.ceil(x.list.length / 2)), H = 350 + rows.reduce((a, c) => a + 74 + c * 92, 0) + 50;
  await Promise.all(['900 90px Sofia', '800 60px Sofia', '400 24px Golos', '600 28px Golos'].map((f) => document.fonts.load(f, 'Итоги 1').catch(() => {})));
  const img = new Image(); img.src = 'img/shield.webp'; await img.decode().catch(() => {});
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), put = (t, x, y, font, color, max = W) => { g.font = font; g.fillStyle = color; g.fillText(cut(g, t, max), x, y); };
  g.fillStyle = '#121419'; g.fillRect(0, 0, W, H); g.fillStyle = '#b3291a'; g.fillRect(0, 0, W, 10);
  if (img.naturalWidth) g.drawImage(img, 60, 58, 63, 120);
  put('ИТОГИ ВАЙПА', 154, 128, '900 90px Sofia, sans-serif', '#f3f1ec'); put(`SPQR, ${dates(wipe).replace(', ещё идёт', '')}, ${wipe.ended_at ? 'шёл' : 'идёт'} ${span(wipe)}`, 156, 170, '400 28px Golos, sans-serif', '#a3a7b2', 980);
  tot.forEach(([t, v], i) => { const x = 60 + i * cell; put(n(v), x, 290, '800 60px Sofia, sans-serif', '#f0b63c', cell - 14); put(t, x, 322, '400 22px Golos, sans-serif', '#a3a7b2', cell - 14); });
  let y = 350;
  r.groups.forEach((x, i) => {
    g.fillStyle = '#30343d'; g.fillRect(60, y + 14, 1080, 1); put(x.name, 60, y + 58, '800 40px Sofia, sans-serif', '#f3f1ec'); y += 74;
    x.list.forEach((nom, j) => { const l = 60 + (j % 2) * 550, t = y + Math.floor(j / 2) * 92, w = nom.top[0]; g.fillStyle = '#1d2027'; g.fillRect(l, t, 530, 80); g.fillStyle = '#f0b63c'; g.fillRect(l, t, 5, 80); put(nom.title, l + 24, t + 30, '400 20px Golos, sans-serif', '#a3a7b2', 240); put(playerName(w.p), l + 24, t + 63, '600 28px Golos, sans-serif', '#f3f1ec', 270); g.textAlign = 'right'; put(w.text, l + 510, t + 61, '400 22px Golos, sans-serif', '#f0b63c', 210); g.textAlign = 'left'; });
    y += rows[i] * 92;
  });
  return new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.9); });
}

function Publish({ st, wipe, r, onClose }) {
  const [title, setTitle] = useState(wipe.ended_at ? `Итоги вайпа ${dates(wipe)}` : `Промежуточные итоги вайпа, ${fmtDay(Date.now())}`);
  const [body, setBody] = useState(() => recapText(r));
  const [pic, setPic] = useState(null);
  const [withPic, setWithPic] = useState(true);
  const [rooms, setRooms] = useState([]);
  const post = useRef(crypto.randomUUID()), done = useRef(null);
  useEffect(() => { let url; drawCard(wipe, r).then((blob) => { url = URL.createObjectURL(blob); setPic({ blob, url }); }, () => setPic({})); return () => { if (url) URL.revokeObjectURL(url); }; }, []);
  const all = st.meets?.rooms || [], flip = (k) => setRooms(rooms.includes(k) ? rooms.filter((x) => x !== k) : [...rooms, k]);
  const go = async () => {
    const ok = await attempt(async () => {
      // Запись уже создана, а чаты не ответили: при повторе вторую запись не создаём
      if (!done.current) {
        const fresh = withPic && pic?.blob ? await store.uploadPictures([{ id: crypto.randomUUID(), blob: pic.blob, ext: 'jpg', url: pic.url }]) : [];
        try { await store.insert('chronicle', { title: title.trim(), body: body.trim(), pictures: fresh }); } catch (e) { store.dropPictures(fresh); throw e; }
        done.current = fresh;
      }
      const paths = done.current;
      if (wipe.ended_at) await store.recapDone(wipe.id);
      if (rooms.length) await store.postRooms(post.current, paths.length ? title.trim() : `${title.trim()}\n\n${body.trim()}`.slice(0, 1800), paths, rooms.map((k) => { const i = k.indexOf(':'); return { via: k.slice(0, i), id: k.slice(i + 1) }; }));
    }, rooms.length ? 'Запись в Летописи, сообщения отправляются' : 'Запись опубликована в Летописи');
    if (ok) { onClose(); location.hash = '#/chronicle'; }
  };
  return html`<${Dialog} title="Опубликовать итоги" onClose=${onClose} wide>
    <label class="field"><span>Заголовок</span><input maxlength="140" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
    <label class="field"><span>Текст в Летописи</span><textarea rows="12" maxlength="8000" value=${body} onInput=${(e) => setBody(e.target.value)}></textarea></label>
    ${!pic ? html`<p class="muted">Рисую картинку…</p>` : pic.url && html`<label class="check"><input type="checkbox" checked=${withPic} onChange=${(e) => setWithPic(e.target.checked)} /><span>Добавить картинку с итогами</span></label>${withPic && html`<img class="recap-card" src=${pic.url} alt="Картинка с итогами вайпа" />`}`}
    ${all.length > 0 && html`<fieldset class="recap-rooms"><legend>Ещё отправить в чат</legend>${all.map((x) => { const k = `${x.via}:${x.id}`; return html`<label class="check" key=${k}><input type="checkbox" checked=${rooms.includes(k)} onChange=${() => flip(k)} /><span>${x.via === 'chat_tg' ? 'Telegram' : 'Discord'}: ${x.title}</span></label>`; })}
      <p class="muted">${rooms.length ? (withPic && pic?.url ? 'В чат уйдут заголовок и картинка.' : 'В чат уйдут заголовок и текст, длинный текст обрежется.') : 'Ничего не отмечено, запись появится только в Летописи.'}</p></fieldset>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-main" disabled=${!pic || !title.trim() || !body.trim()} onClick=${go}>${rooms.length ? 'Опубликовать и отправить' : 'Опубликовать'}</${Busy}></div></${Dialog}>`;
}
