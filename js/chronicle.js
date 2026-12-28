import { html, useState, useEffect, useMemo } from '../vendor/preact-htm.js';
import { store, attempt, PageHead, Dialog, Busy, Confirm, Avatar, Linkify, Cross } from './ui.js';
import { fmtDay, fmtFull, plural, ago } from './logic.js';

const SHOWN = 3;
const byEntry = (list) => {
  const map = new Map();
  for (const c of list) map.set(c.entry_id, [...(map.get(c.entry_id) || []), c]);
  return map;
};
const latest = (st) => [...st.chronicle].sort((a, b) => b.created_at.localeCompare(a.created_at));
const talk = (n) => (n ? `${n} ${plural(n, 'комментарий', 'комментария', 'комментариев')}` : 'Без комментариев');
const Body = ({ text }) => text.split(/\n{2,}/).filter((p) => p.trim()).map((p) => html`<p><${Linkify} text=${p} /></p>`);

function Comments({ st, entry, list, isAdmin }) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState('');
  const shown = all ? list : list.slice(-SHOWN);
  const send = async () => { if (text.trim() && await attempt(() => store.comment(entry.id, text.trim()))) setText(''); };
  return html`<div class="talk">
    ${list.length > shown.length && html`<button class="link" onClick=${() => setAll(true)}>Показать все комментарии (${list.length})</button>`}
    ${shown.length > 0 && html`<ul>${shown.map((c) => html`<li key=${c.id}><${Avatar} src=${c.author_avatar} name=${c.author_name} />
      <div><p class="talk-head"><strong>${c.author_name}</strong> <time datetime=${c.created_at} title=${fmtFull(c.created_at)}>${ago(c.created_at)}</time></p><p class="note"><${Linkify} text=${c.body} /></p></div>
      ${(isAdmin || c.author_id === st.me.id) && html`<${Busy} class="icon-btn" title="Удалить комментарий" aria-label="Удалить комментарий" onClick=${() => attempt(() => store.remove('chronicle_comments', { id: c.id }), 'Комментарий удалён')}><${Cross} /></${Busy}>`}</li>`)}</ul>`}
    <div class="talk-new"><textarea rows="1" maxlength="2000" aria-label="Комментарий" placeholder="Комментарий" value=${text} onInput=${(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(220, e.target.scrollHeight + 2)}px`; }}
      onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}></textarea>
      <${Busy} class="btn" disabled=${!text.trim()} onClick=${send}>Отправить</${Busy}></div></div>`;
}

function EntryDialog({ entry, onClose }) {
  const [title, setTitle] = useState(entry.title || '');
  const [body, setBody] = useState(entry.body || '');
  const save = async (e) => {
    e.preventDefault();
    const row = { title: title.trim(), body: body.trim() };
    if (row.title && row.body && await attempt(() => (entry.id ? store.update('chronicle', { id: entry.id }, row) : store.insert('chronicle', row)), entry.id ? 'Запись сохранена' : 'Запись опубликована')) onClose();
  };
  return html`<${Dialog} title=${entry.id ? 'Изменить запись' : 'Новая запись'} onClose=${onClose} wide><form onSubmit=${save}>
    <label class="field"><span>Заголовок</span><input maxlength="140" required autofocus placeholder="Вайп 7 января: как взяли карьер" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
    <label class="field"><span>Что было</span><textarea rows="12" maxlength="8000" required value=${body} onInput=${(e) => setBody(e.target.value)}></textarea><small>Пустая строка начинает новый абзац. Ссылки https:// станут кликабельными.</small></label>
    <div class="actions"><button type="button" class="btn" onClick=${onClose}>Отмена</button><button class="btn btn-main">${entry.id ? 'Сохранить' : 'Опубликовать'}</button></div></form></${Dialog}>`;
}

const Feed = ({ list, talks, onPick }) => html`<ol class="feed-line">${list.map((e) => html`<li key=${e.id}><a href=${`#/chronicle/${e.id}`} onClick=${onPick && ((x) => { x.preventDefault(); onPick(e.id); })}>
  <time datetime=${e.created_at}>${fmtDay(e.created_at)}</time><strong>${e.title}</strong><span class="feed-cut">${e.body}</span><span class="feed-talk">${talk((talks.get(e.id) || []).length)}</span></a></li>`)}</ol>`;

/* Лента сбоку на странице игроков */
export function ChronicleSide({ st, isAdmin }) {
  const talks = useMemo(() => byEntry(st.chronicle_comments), [st.chronicle_comments]);
  const list = latest(st).slice(0, 4);
  if (!list.length && !isAdmin) return null;
  return html`<aside class="panel side-feed"><h2><a href="#/chronicle">Летопись</a></h2>
    ${list.length ? html`<${Feed} list=${list} talks=${talks} />` : html`<p class="muted">Здесь появятся записи о вайпах. <a href="#/chronicle">Написать первую</a></p>`}</aside>`;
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
              <${Confirm} ask="Удалить" sure="Удалить с комментариями" onYes=${() => attempt(() => store.remove('chronicle', { id: e.id }), 'Запись удалена')} /></div>`}</header>
          <h2>${e.title}</h2><div class="entry-body"><${Body} text=${e.body} /></div>
          <${Comments} st=${st} entry=${e} list=${talks.get(e.id) || []} isAdmin=${isAdmin} /></article>`)}</div>
        <aside class="panel side-feed"><h2>Все записи</h2><${Feed} list=${list} talks=${talks} onPick=${go} /></aside></div>`}
    ${edit && html`<${EntryDialog} entry=${edit} onClose=${() => setEdit(null)} />`}
  </section>`;
}
