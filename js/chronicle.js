import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import { store, attempt, PageHead, Dialog, Busy, Confirm, Avatar, Linkify, Cross, ic } from './ui.js';
import { fmtDay, fmtFull, plural, ago } from './logic.js';
import { usePictures, PickButton, Picked, Pictures } from './pictures.js';

const SHOWN = 3;
const byEntry = (list) => {
  const map = new Map();
  for (const c of list) map.set(c.entry_id, [...(map.get(c.entry_id) || []), c]);
  return map;
};
const latest = (st) => [...st.chronicle].sort((a, b) => b.created_at.localeCompare(a.created_at));
const talk = (n) => (n ? `${n} ${plural(n, 'комментарий', 'комментария', 'комментариев')}` : 'Без комментариев');
const clean = (t) => (t || '').replace(/\u200b/g, '').trim();
const Body = ({ text }) => text.split(/\n{2,}/).filter((p) => p.trim()).map((p) => html`<p class="as-typed"><${Linkify} text=${p} /></p>`);
// В коротком виде пустые строки убираем, а столбик остаётся столбиком
const brief = (text) => String(text || '').trim().replace(/\n\s*\n/g, '\n');

function Comments({ st, entry, list, isAdmin }) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState('');
  const pics = usePictures(4);
  const shown = all ? list : list.slice(-SHOWN);
  const ready = text.trim() || pics.list.length;
  const send = async () => {
    if (!ready) return;
    const ok = await attempt(async () => {
      const paths = await store.uploadPictures(pics.list);
      try { await store.comment(entry.id, text.trim(), paths); } catch (e) { store.dropPictures(paths); throw e; }
    });
    if (ok) { setText(''); pics.clear(); }
  };
  const drop = (c) => attempt(async () => { await store.remove('chronicle_comments', { id: c.id }); store.dropPictures(c.pictures || []); }, 'Комментарий удалён');
  return html`<div class="talk">
    ${list.length > shown.length && html`<button class="act" onClick=${() => setAll(true)}>${ic('down')}Показать все комментарии (${list.length})</button>`}
    ${shown.length > 0 && html`<ul>${shown.map((c) => html`<li key=${c.id}><${Avatar} src=${c.author_avatar} name=${c.author_name} />
      <div><p class="talk-head"><strong>${c.author_name}</strong> <time datetime=${c.created_at} title=${fmtFull(c.created_at)}>${ago(c.created_at)}</time></p>${clean(c.body) && html`<p class="note"><${Linkify} text=${clean(c.body)} /></p>`}<${Pictures} paths=${c.pictures} /></div>
      ${(isAdmin || c.author_id === st.me.id) && html`<${Busy} class="icon-btn" title="Удалить комментарий" aria-label="Удалить комментарий" onClick=${() => drop(c)}><${Cross} /></${Busy}>`}</li>`)}</ul>`}
    <${Picked} pics=${pics} />
    <div class="talk-new" onDrop=${pics.onDrop} onDragOver=${pics.onDragOver}><${PickButton} pics=${pics} /><textarea rows="1" maxlength="2000" aria-label="Комментарий" placeholder="Комментарий" value=${text} onInput=${(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(220, e.target.scrollHeight + 2)}px`; }}
      onPaste=${pics.onPaste} onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}></textarea>
      <${Busy} class="btn" disabled=${!ready} onClick=${send}>Отправить</${Busy}></div></div>`;
}

function OldPictures({ paths, onDrop }) {
  const [urls, setUrls] = useState(() => store.knownPictures(paths));
  useEffect(() => { store.pictures(paths).then(setUrls, () => {}); }, []);
  return html`<ul class="picked">${paths.map((p) => html`<li key=${p}>${urls[p] && html`<img src=${urls[p]} alt="Картинка записи" />`}
    <button type="button" class="picked-x" title="Убрать" aria-label="Убрать картинку" onClick=${() => onDrop(p)}><${Cross} /></button></li>`)}</ul>`;
}

function EntryDialog({ entry, onClose }) {
  const [title, setTitle] = useState(entry.title || '');
  const [body, setBody] = useState(entry.body || '');
  const [old, setOld] = useState(entry.pictures || []);
  const [busy, setBusy] = useState(false);
  const pics = usePictures(12 - old.length);
  const save = async (e) => {
    e.preventDefault();
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true);
    const ok = await attempt(async () => {
      const fresh = await store.uploadPictures(pics.list);
      const row = { title: title.trim(), body: body.trim(), pictures: [...old, ...fresh] };
      try { await (entry.id ? store.update('chronicle', { id: entry.id }, row) : store.insert('chronicle', row)); } catch (x) { store.dropPictures(fresh); throw x; }
      store.dropPictures((entry.pictures || []).filter((p) => !old.includes(p)));
    }, entry.id ? 'Запись сохранена' : 'Запись опубликована');
    setBusy(false);
    if (ok) onClose();
  };
  return html`<${Dialog} title=${entry.id ? 'Изменить запись' : 'Новая запись'} onClose=${onClose} wide><form onSubmit=${save} onDrop=${pics.onDrop} onDragOver=${pics.onDragOver}>
    <label class="field"><span>Заголовок</span><input maxlength="140" required autofocus placeholder="Вайп 7 января: как взяли карьер" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
    <label class="field"><span>Что было</span><textarea rows="12" maxlength="8000" required value=${body} onInput=${(e) => setBody(e.target.value)} onPaste=${pics.onPaste}></textarea><small>Пустая строка начинает новый абзац. Ссылки https:// станут кликабельными.</small></label>
    <div class="entry-pics"><${PickButton} pics=${pics} cls="btn" text="Добавить скриншоты" label="Добавить скриншоты" /><small class="muted">До 12 штук. Можно вставить из буфера или перетащить сюда.</small></div>
    ${old.length > 0 && html`<${OldPictures} paths=${old} onDrop=${(p) => setOld(old.filter((x) => x !== p))} />`}<${Picked} pics=${pics} />
    <div class="actions"><button type="button" class="btn" onClick=${onClose}>Отмена</button><button class="btn btn-main" disabled=${busy}>${busy ? 'Загружаю…' : entry.id ? 'Сохранить' : 'Опубликовать'}</button></div></form></${Dialog}>`;
}

const Feed = ({ list, talks, onPick }) => html`<ol class="feed-line">${list.map((e) => html`<li key=${e.id}><a href=${`#/chronicle/${e.id}`} onClick=${onPick && ((x) => { x.preventDefault(); onPick(e.id); })}>
  <time datetime=${e.created_at}>${fmtDay(e.created_at)}</time><strong>${e.title}</strong><span class="feed-cut as-typed">${brief(e.body)}</span><span class="feed-talk">${talk((talks.get(e.id) || []).length)}</span></a></li>`)}</ol>`;

/* Лента сбоку на странице игроков */
export function ChronicleSide({ st, isAdmin }) {
  const talks = useMemo(() => byEntry(st.chronicle_comments), [st.chronicle_comments]);
  const list = latest(st).slice(0, 4);
  if (!list.length && !isAdmin) return null;
  return html`<aside class="panel side-feed"><h2><a href="#/chronicle">Летопись</a></h2>
    ${list.length ? html`<${Feed} list=${list} talks=${talks} />` : html`<p class="muted">Здесь появятся записи о вайпах. <a href="#/chronicle">Написать первую</a></p>`}</aside>`;
}

/* Главная страница. Показывает вызывающий: только резерву и выше, остальным записи не отдаёт и сама база */
function Cover({ path }) {
  const [url, setUrl] = useState(() => store.knownPictures([path])[path]);
  useEffect(() => { let off = false; store.pictures([path]).then((u) => { if (!off) setUrl(u[path]); }, () => {}); return () => { off = true; }; }, [path]);
  return html`<div class="saga-cover">${url && html`<img src=${url} alt="" loading="lazy" />`}</div>`;
}
export function HomeChronicle({ st }) {
  const talks = useMemo(() => byEntry(st.chronicle_comments), [st.chronicle_comments]);
  const [top, ...rest] = latest(st);
  if (!top) return null;
  return html`<section class="saga"><div class="saga-head"><h2>Летопись</h2><a class="btn" href="#/chronicle">Все записи</a></div>
    <div class=${rest.length ? 'saga-in' : ''}>
      <a class=${`panel saga-top ${top.pictures?.length ? 'pic-on' : ''}`} href=${`#/chronicle/${top.id}`}>${top.pictures?.length > 0 && html`<${Cover} key=${top.pictures[0]} path=${top.pictures[0]} />`}
        <div class="saga-text"><time datetime=${top.created_at}>${fmtDay(top.created_at)}</time><h3>${top.title}</h3><p class="saga-cut as-typed">${brief(top.body)}</p><span class="feed-talk">${top.author_name}. ${talk((talks.get(top.id) || []).length)}</span></div></a>
      ${rest.length > 0 && html`<div class="panel"><${Feed} list=${rest.slice(0, 4)} talks=${talks} /></div>`}</div></section>`;
}

/* Блок на главной для своих: свежая запись целиком в кадре и ещё три строкой */
export function ChronicleBlock({ st, isAdmin }) {
  const talks = useMemo(() => byEntry(st.chronicle_comments), [st.chronicle_comments]);
  const [top, ...rest] = latest(st);
  return html`<section class="panel home-saga"><header class="home-block-head"><h2>Летопись</h2><a class="act" href="#/chronicle">${ic('chronicle')}Все записи</a></header>
    ${!top ? html`<p class="muted">${isAdmin ? 'Здесь появятся записи о вайпах. Первую пишут в «Летописи».' : 'Записей пока нет. Они появятся после вайпа.'}</p>`
      : html`<a class="home-entry" href=${`#/chronicle/${top.id}`}>${top.pictures?.length > 0 && html`<${Cover} key=${top.pictures[0]} path=${top.pictures[0]} />`}
        <time datetime=${top.created_at}>${fmtDay(top.created_at)}</time><h3>${top.title}</h3><p class="saga-cut as-typed">${brief(top.body)}</p><span class="feed-talk">${top.author_name}. ${talk((talks.get(top.id) || []).length)}</span></a>
      ${rest.length > 0 && html`<${Feed} list=${rest.slice(0, 3)} talks=${talks} />`}`}</section>`;
}

export function ChroniclePage({ st, isAdmin, sub }) {
  const [edit, setEdit] = useState(null);
  const talks = useMemo(() => byEntry(st.chronicle_comments), [st.chronicle_comments]);
  const list = latest(st);
  const go = (id) => document.getElementById(`entry-${id}`)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  useEffect(() => { if (sub) setTimeout(() => go(sub), 60); }, [sub]);
  return html`<section>
    <${PageHead} title="Летопись" count=${list.length || null} lead="Что было на каждом вайпе. Пишут главы клана, комментируют все.">
      ${isAdmin && html`<button class="btn btn-main" onClick=${() => setEdit({})}>Новая запись</button>`}</${PageHead}>
    ${!list.length ? html`<div class="empty"><p>${isAdmin ? 'Записей пока нет. После вайпа расскажи в двух-трёх абзацах, что было.' : 'Записей пока нет. Они появятся после вайпа.'}</p></div>`
      : html`<div class="chronicle"><div class="entries">${list.map((e) => html`<article class="panel entry" id=${`entry-${e.id}`} key=${e.id}>
          <header><${Avatar} src=${e.author_avatar} name=${e.author_name} /><div><strong>${e.author_name}</strong><time datetime=${e.created_at}>${fmtFull(e.created_at)}${e.edited_at ? ', изменено' : ''}</time></div>
            ${isAdmin && html`<div class="entry-tools"><button class="btn btn-quiet" onClick=${() => setEdit(e)}>Изменить</button>
              <${Confirm} ask="Удалить" sure="Удалить с комментариями" onYes=${() => attempt(async () => { await store.remove('chronicle', { id: e.id }); store.dropPictures([e, ...(talks.get(e.id) || [])].flatMap((x) => x.pictures || [])); }, 'Запись удалена')} /></div>`}</header>
          <h2>${e.title}</h2><div class="entry-body"><${Body} text=${e.body} /></div><${Pictures} paths=${e.pictures} />
          <${Comments} st=${st} entry=${e} list=${talks.get(e.id) || []} isAdmin=${isAdmin} /></article>`)}</div>
        <aside class="panel side-feed"><h2>Все записи</h2><${Feed} list=${list} talks=${talks} onPick=${go} /></aside></div>`}
    ${edit && html`<${EntryDialog} entry=${edit} onClose=${() => setEdit(null)} />`}
  </section>`;
}
