import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Avatar } from './ui.js';
import { roster, sumStats, gain, statOf, playerName, playerAvatar, fmtDay, fmt, plural, people } from './logic.js';
import { TOPS } from './games.js';

const n = (x) => Math.round(x).toLocaleString('ru-RU');
const word = (...f) => (x) => `${n(x)} ${plural(Math.round(x), ...f)}`;
// [титул, счётчик, подпись, условие]
const NOMS = [
  ['Лучший стрелок', 'kill_player', word('убийство', 'убийства', 'убийств')],
  ['Лучший К/Д', 'kd', (x) => `К/Д ${fmt(Math.round(x * 100) / 100)}`, (g) => statOf(g, 'kill_player') >= 10],
  ['Точно в голову', 'headshot|headshots', word('попадание', 'попадания', 'попаданий')],
  ['Ракетчик', 'rocket_fired', word('ракета', 'ракеты', 'ракет')],
  ['Железный игрок', 'hours', (x) => `${n(x)} ч в игре`],
  ['Лесоруб', 'harvested_wood|harvest.wood', (x) => `${n(x)} дерева`],
  ['Каменотёс', 'harvested_stones|harvest.stones', (x) => `${n(x)} камня`],
  ['Шахтёр', 'acquired_metal.ore|harvest.metal_ore', (x) => `${n(x)} металла`],
  ['Старьёвщик', 'acquired_scrap', (x) => `${n(x)} скрапа`],
  ['Строитель', 'placed_blocks', word('блок', 'блока', 'блоков')],
  ['Медик', 'wounded_assisted', (x) => `поднял ${n(x)} ${plural(Math.round(x), 'раненого', 'раненых', 'раненых')}`],
  ['Бессмертный', 'deaths', (x) => `возродился ${n(x)} ${plural(Math.round(x), 'раз', 'раза', 'раз')}`],
];
const TOTALS = [['Убийств', 'kill_player'], ['Смертей', 'deaths'], ['Часов в игре', 'hours'], ['Ракет', 'rocket_fired'], ['Дерева', 'harvested_wood|harvest.wood'], ['Камня', 'harvested_stones|harvest.stones'], ['Металла', 'acquired_metal.ore|harvest.metal_ore'], ['Скрапа', 'acquired_scrap']];

export function recapOf(st, wipe) {
  const byId = new Map((st.stats[wipe.id] || []).map((r) => [r.player_id, r]));
  const all = roster(st.players).filter((p) => p.side !== 'guest').map((p) => {
    const rows = [p, ...(p.more || [])].map((x) => byId.get(x.id)).filter(Boolean);
    return rows.length ? { p, g: sumStats(rows.map(gain)) } : null;
  }).filter((x) => x && Object.values(x.g).some((v) => v > 0));
  const totals = TOTALS.map(([t, k]) => [t, all.reduce((s, x) => s + (statOf(x.g, k) || 0), 0)]).filter(([, v]) => v >= 1);
  const noms = NOMS.map(([title, k, text, ok]) => {
    const best = all.filter((x) => (!ok || ok(x.g)) && statOf(x.g, k) >= (k === 'kd' ? 0.01 : 1)).sort((a, b) => statOf(b.g, k) - statOf(a.g, k))[0];
    return best && { title, p: best.p, text: text(statOf(best.g, k)) };
  }).filter(Boolean);
  const end = wipe.ended_at ? Date.parse(wipe.ended_at) : Date.now();
  const held = (st.meets?.list || []).filter((m) => !m.canceled_at && Date.parse(m.starts_at) >= Date.parse(wipe.started_at) && Date.parse(m.starts_at) <= end);
  return { players: all.length, totals, noms, meets: held.length };
}
const dates = (w) => (w.ended_at ? `${fmtDay(w.started_at)} – ${fmtDay(w.ended_at)}` : `с ${fmtDay(w.started_at)}, ещё идёт`);
export const recapText = (r) => [`Играли: ${people(r.players)}.${r.meets ? ` Сборов: ${r.meets}.` : ''}`, r.totals.map(([t, v]) => `${t}: ${n(v)}`).join('\n'), r.noms.map((x) => `${x.title}: ${playerName(x.p)}, ${x.text}`).join('\n')].filter(Boolean).join('\n\n');

/* Последний закончившийся вайп без опубликованных итогов */
export const recapDue = (st) => { const w = st.wipes.filter((x) => x.ended_at).pop(); return w && !w.recap_at && Date.now() - Date.parse(w.ended_at) < 14 * 864e5 ? w : null; };

export function RecapPage({ st, isAdmin, open, third }) {
  const list = [...st.wipes].reverse();
  const [id, setId] = useState(() => (list.some((w) => w.id === third) ? third : (list.find((w) => w.ended_at) || list[0])?.id));
  const [send, setSend] = useState(false);
  const wipe = list.find((w) => w.id === id);
  useEffect(() => { store.loadMeets().catch(() => {}); }, []);
  useEffect(() => { if (wipe && !st.stats[wipe.id]) store.loadStats(wipe.id).catch(fail); }, [id]);
  const r = wipe && st.stats[wipe.id] && recapOf(st, wipe);
  return html`<section><${PageHead} title="Итоги вайпа" lead="Кто чем отличился и что наиграл весь клан." nav=${TOPS} current="wipe/recap">
      ${isAdmin && r?.players > 0 && html`<button class="btn btn-main" onClick=${() => setSend(true)}>Опубликовать</button>`}</${PageHead}>
    ${!wipe ? html`<p class="muted">Вайп ещё не начат.</p>` : html`
      <div class="wipe-line"><div><h2>${dates(wipe)}</h2><p class="muted">${!wipe.ended_at ? 'Промежуточные итоги, цифры ещё растут' : wipe.recap_at ? 'Итоги опубликованы' : 'Итоги ещё не опубликованы'}</p></div>
        ${list.length > 1 && html`<select class="recap-pick" aria-label="Какой вайп показать" value=${id} onChange=${(e) => setId(e.target.value)}>${list.map((w) => html`<option key=${w.id} value=${w.id}>${w.ended_at ? dates(w) : 'Текущий вайп'}</option>`)}</select>`}</div>
      ${!r ? html`<p class="muted">Загрузка…</p>` : !r.players ? html`<div class="empty panel"><p>За этот вайп данных нет. Steam отдаёт их только у тех, кто открыл игровую информацию.</p></div>` : html`
        <dl class="recap-totals">${[['Игроков', r.players], ...(r.meets ? [['Сборов', r.meets]] : []), ...r.totals].map(([t, v]) => html`<div key=${t}><dd>${n(v)}</dd><dt>${t}</dt></div>`)}</dl>
        <ul class="recap-noms">${r.noms.map((x) => html`<li key=${x.title}><button class="panel" onClick=${() => open(x.p.id)} title="Открыть карточку"><${Avatar} src=${playerAvatar(x.p)} name=${playerName(x.p)} key=${playerAvatar(x.p)} /><span><small>${x.title}</small><b>${playerName(x.p)}</b><span>${x.text}</span></span></button></li>`)}</ul>`}
      <p class="muted">Считается игра на всех серверах Rust по данным Steam, поэтому цифры примерные. Кто скрыл статистику, в итоги не попадает.</p>`}
    ${send && html`<${Publish} st=${st} wipe=${wipe} r=${r} onClose=${() => setSend(false)} />`}
  </section>`;
}

const cut = (g, text, max) => { let t = String(text); if (g.measureText(t).width <= max) return t; while (t && g.measureText(`${t}…`).width > max) t = [...t].slice(0, -1).join(''); return `${t}…`; };
async function drawCard(wipe, r) {
  const W = 1200, tot = [['Игроков', r.players], ...r.totals].slice(0, 8), noms = r.noms.slice(0, 10);
  const rowsT = Math.ceil(tot.length / 4), rowsN = Math.ceil(noms.length / 2), H = 250 + rowsT * 120 + (noms.length ? 40 : 0) + rowsN * 96 + 50;
  await Promise.all(['900 90px Sofia', '800 60px Sofia', '400 24px Golos', '600 28px Golos'].map((f) => document.fonts.load(f, 'Итоги 1').catch(() => {})));
  const img = new Image(); img.src = 'img/shield.webp'; await img.decode().catch(() => {});
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), put = (t, x, y, font, color, max = W) => { g.font = font; g.fillStyle = color; g.fillText(cut(g, t, max), x, y); };
  g.fillStyle = '#121419'; g.fillRect(0, 0, W, H); g.fillStyle = '#b3291a'; g.fillRect(0, 0, W, 10);
  if (img.naturalWidth) g.drawImage(img, 60, 58, 63, 120);
  put('ИТОГИ ВАЙПА', 154, 128, '900 90px Sofia, sans-serif', '#f3f1ec'); put(`SPQR, ${dates(wipe)}`, 156, 170, '400 28px Golos, sans-serif', '#a3a7b2', 980);
  tot.forEach(([t, v], i) => { const x = 60 + (i % 4) * 275, y = 290 + Math.floor(i / 4) * 120; put(n(v), x, y, '800 66px Sofia, sans-serif', '#f0b63c', 260); put(t, x, y + 32, '400 22px Golos, sans-serif', '#a3a7b2', 260); });
  const top = 250 + rowsT * 120 + 20;
  noms.forEach((x, i) => { const l = 60 + (i % 2) * 550, y = top + Math.floor(i / 2) * 96; g.fillStyle = '#1d2027'; g.fillRect(l, y, 530, 82); g.fillStyle = '#f0b63c'; g.fillRect(l, y, 5, 82); put(x.title, l + 24, y + 30, '400 20px Golos, sans-serif', '#a3a7b2', 240); put(playerName(x.p), l + 24, y + 64, '600 28px Golos, sans-serif', '#f3f1ec', 270); g.textAlign = 'right'; put(x.text, l + 510, y + 62, '400 22px Golos, sans-serif', '#f0b63c', 210); g.textAlign = 'left'; });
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
