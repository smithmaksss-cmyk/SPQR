import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Confirm, Avatar, Icon, ic } from './ui.js';
import { useDrag } from './drag.js';
import { fmtFull, ago, plural } from './logic.js';

/* Доска задач: столбцы и карточки. Только для владельца и админов */
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
const today = () => new Date().toLocaleDateString('sv-SE');
const word = (n) => `${n} ${plural(n, 'задача', 'задачи', 'задач')}`;

export function KanbanPage({ st, area }) {
  const [edit, setEdit] = useState(null);
  const [col, setCol] = useState(null);
  const [who, setWho] = useState('');
  const b = st.board, busy = useRef(false);
  const drag = useDrag(async (id, to, before) => {
    const t = b.tasks.find((x) => x.id === id), was = lists[t.col].indexOf(id);
    if (t.col === to && (lists[to][was + 1] || null) === before) return;
    busy.current = true;
    try { await store.moveTask(id, to, before); } catch (e) { fail(e); } finally { busy.current = false; }
  });
  useEffect(() => {
    store.loadBoard2().catch(fail);
    const t = setInterval(() => { if (!document.hidden && !busy.current) store.loadBoard2().catch(() => {}); }, 15_000);
    return () => clearInterval(t);
  }, []);
  if (!b) return html`<section><${PageHead} title="Доска задач" area=${area} /><p class="muted">Загрузка…</p></section>`;
  const byId = new Map(b.tasks.map((t) => [t.id, t])), lists = Object.fromEntries(b.cols.map((c) => [c.id, b.tasks.filter((t) => t.col === c.id).map((t) => t.id)]));
  const ends = new Set(b.cols.filter((c) => c.done).map((c) => c.id)), done = b.tasks.filter((t) => ends.has(t.col)).length, all = b.tasks.length;
  const man = (id) => st.discord_members.find((m) => m.id === id);
  const crew = [...new Set(b.tasks.map((t) => t.who).filter(Boolean))].map((id) => { const mine = b.tasks.filter((t) => t.who === id); return { id, name: man(id)?.nick || 'Нет на сервере', n: mine.length, d: mine.filter((t) => ends.has(t.col)).length }; }).sort((a, c) => c.n - a.n);
  const fits = (id) => !who || (byId.get(id)?.who || 'none') === who;
  const free = b.tasks.filter((t) => !t.who).length;
  return html`<section class="kan"><${PageHead} title="Доска задач" area=${area} lead="Кто что делает для клана. Доску видят только админы.">
      <button type="button" class="btn" onClick=${() => setCol({})}>Новая колонка</button><button type="button" class="btn btn-main" onClick=${() => setEdit({})}>Новая задача</button></${PageHead}>
    <div class="kan-sum"><p><b>${all ? `Готово ${done} из ${all}` : 'Задач пока нет'}</b>${all > 0 && html` <span class="muted">${Math.round((done / all) * 100)}%</span>`}</p><progress value=${done} max=${all || 1}></progress>
      ${all > 0 && html`<div class="tally" role="group" aria-label="Чьи задачи показать"><button type="button" class="chip-btn" aria-pressed=${!who} onClick=${() => setWho('')}>Все <b>${all}</b></button>${crew.map((c) => html`<button type="button" class="chip-btn" key=${c.id} aria-pressed=${who === c.id} title=${`Готово ${c.d} из ${c.n}`} onClick=${() => setWho(who === c.id ? '' : c.id)}>${c.name} <b>${c.d}/${c.n}</b></button>`)}${free > 0 && crew.length > 0 && html`<button type="button" class="chip-btn" aria-pressed=${who === 'none'} onClick=${() => setWho(who === 'none' ? '' : 'none')}>Ничьи <b>${free}</b></button>`}</div>`}</div>
    <div class="kan-line" data-scroll>${b.cols.map((c, i) => { const ids = drag.view(c.id, lists[c.id]).filter(fits); return html`<section class=${`kan-col ${c.done ? 'is-done' : ''}`} key=${c.id}>
        <header><h2>${c.title}</h2><span class="muted">${lists[c.id].length}</span><button type="button" class="icon-btn" title="Настроить колонку" aria-label=${`Настроить колонку: ${c.title}`} onClick=${() => setCol({ ...c, i })}><${Icon} name="more" /></button></header>
        <ul data-list=${c.id}>${ids.map((id) => { const t = byId.get(id), m = t.who && man(t.who), late = t.due && !c.done && t.due < today(); return html`<li key=${id} data-item=${id} class=${`kan-card ${drag.held === id ? 'is-held' : ''}`} tabindex="0" role="button" aria-label=${`Открыть задачу: ${t.title}`} ...${drag.grab(id)} onClick=${() => setEdit(t)} onKeyDown=${(e) => { if (e.key === 'Enter') setEdit(t); }}>
          <b>${t.title}</b>${t.body && html`<p class="as-typed">${t.body}</p>`}
          ${(t.who || t.due) && html`<footer>${t.who && html`<span class="kan-who"><${Avatar} src=${m?.avatar_url} name=${m?.nick || '?'} key=${m?.avatar_url} />${m?.nick || 'Нет на сервере'}</span>`}${t.due && html`<time class=${late ? 'is-late' : ''} datetime=${t.due}>${late ? 'Просрочено, ' : 'до '}${day(t.due)}</time>`}</footer>`}</li>`; })}</ul>
        <${Quick} col=${c.id} /></section>`; })}</div>
    ${edit && html`<${TaskDialog} st=${st} b=${b} t=${edit} onClose=${() => setEdit(null)} />`}
    ${col && html`<${ColDialog} c=${col} n=${b.cols.length} full=${col.id ? lists[col.id]?.length : 0} onClose=${() => setCol(null)} />`}
  </section>`;
}

// Быстрая запись: название и Enter, подробности потом
function Quick({ col }) {
  const [v, setV] = useState('');
  const add = async (e) => { e.preventDefault(); const title = v.trim(); if (!title) return; setV(''); if (!await attempt(() => store.saveTask({ id: crypto.randomUUID(), fresh: true, title, col }))) setV(title); };
  return html`<form class="kan-quick" onSubmit=${add}><input maxlength="140" placeholder="Добавить задачу" aria-label="Добавить задачу в эту колонку" value=${v} onInput=${(e) => setV(e.target.value)} />${v.trim() && html`<button class="act act-icon" title="Добавить" aria-label="Добавить">${ic('plus')}</button>`}</form>`;
}

function TaskDialog({ st, b, t, onClose }) {
  const fresh = !t.id, id = useRef(t.id || crypto.randomUUID());
  const [f, setF] = useState({ title: t.title || '', body: t.body || '', who: t.who || '', due: t.due || '', col: t.col || b.cols[0].id });
  const put = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const boss = new Set(st.profiles.filter((p) => ['owner', 'admin'].includes(p.access)).map((p) => p.discord_id)), role = st.settings?.citizen_role_id;
  const people = [...st.discord_members].sort((a, c) => a.nick.localeCompare(c.nick, 'ru')), admins = people.filter((m) => boss.has(m.id)), rest = people.filter((m) => !boss.has(m.id) && (!role || m.roles.includes(role) || m.id === f.who));
  const opt = (m) => html`<option key=${m.id} value=${m.id}>${m.nick}</option>`;
  const save = async (e) => { e.preventDefault(); if (await attempt(() => store.saveTask({ ...f, id: id.current, fresh }), fresh ? 'Задача на доске' : 'Задача сохранена')) onClose(); };
  return html`<${Dialog} title=${fresh ? 'Новая задача' : 'Задача'} onClose=${onClose} wide><form class="kan-form" onSubmit=${save}>
    <label class="field"><span>Что сделать</span><input required maxlength="140" autofocus=${fresh} value=${f.title} onInput=${put('title')} /></label>
    <label class="field"><span>Подробности</span><textarea rows="5" maxlength="4000" value=${f.body} onInput=${put('body')}></textarea></label>
    <div class="kan-three"><label class="field"><span>Колонка</span><select value=${f.col} onChange=${put('col')}>${b.cols.map((c) => html`<option key=${c.id} value=${c.id}>${c.title}</option>`)}</select></label>
      <label class="field"><span>Кто делает</span><select value=${f.who} onChange=${put('who')}><option value="">Никто пока</option><optgroup label="Админы">${admins.map(opt)}</optgroup><optgroup label="Участники">${rest.map(opt)}</optgroup></select></label>
      <label class="field"><span>Срок</span><input type="date" value=${f.due} onInput=${put('due')} /></label></div>
    ${!fresh && html`<p class="muted">Завёл ${t.by_name}, ${fmtFull(t.created_at)}. В этой колонке ${ago(t.moved_at)}${t.moved_by ? `, перенёс ${t.moved_by}` : ''}.</p>`}
    <div class="actions">${!fresh && html`<div class="actions-left"><${Confirm} ask="Удалить" sure="Точно удалить" onYes=${async () => { if (await attempt(() => store.dropTask(t.id), 'Задача удалена')) onClose(); }} /></div>`}<button type="button" class="btn" onClick=${onClose}>Отмена</button><button class="btn btn-main">${fresh ? 'Добавить' : 'Сохранить'}</button></div></form></${Dialog}>`;
}

function ColDialog({ c, n, full, onClose }) {
  const fresh = !c.id, id = useRef(c.id || crypto.randomUUID());
  const [title, setTitle] = useState(c.title || '');
  const [done, setDone] = useState(!!c.done);
  const save = async (e) => { e.preventDefault(); if (await attempt(() => store.saveCol(id.current, title, done), fresh ? 'Колонка добавлена' : 'Колонка сохранена')) onClose(); };
  const step = async (d) => { if (await attempt(() => store.moveCol(c.id, d))) onClose(); };
  return html`<${Dialog} title=${fresh ? 'Новая колонка' : 'Колонка'} onClose=${onClose}><form class="kan-form" onSubmit=${save}>
    <label class="field"><span>Название</span><input required maxlength="40" autofocus=${fresh} placeholder="На проверке" value=${title} onInput=${(e) => setTitle(e.target.value)} /></label>
    <label class="check"><input type="checkbox" checked=${done} onChange=${(e) => setDone(e.target.checked)} /><span>Задачи здесь считаются готовыми</span></label>
    ${!fresh && html`<div class="kan-steps">${c.i > 0 && html`<${Busy} class="act" onClick=${() => step(-1)}>${ic('left')}Сдвинуть влево</${Busy}>`}${c.i < n - 1 && html`<${Busy} class="act" onClick=${() => step(1)}>${ic('right')}Сдвинуть вправо</${Busy}>`}</div>`}
    ${!fresh && full > 0 && html`<p class="muted">Здесь ${word(full)}. Удалить можно только пустую колонку.</p>`}
    <div class="actions">${!fresh && !full && n > 1 && html`<div class="actions-left"><${Confirm} ask="Удалить" sure="Точно удалить" onYes=${async () => { if (await attempt(() => store.dropCol(c.id), 'Колонка удалена')) onClose(); }} /></div>`}<button type="button" class="btn" onClick=${onClose}>Отмена</button><button class="btn btn-main">${fresh ? 'Добавить' : 'Сохранить'}</button></div></form></${Dialog}>`;
}
