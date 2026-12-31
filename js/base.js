import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, PageHead, Dialog, Confirm, Avatar, Search, CopyId, Hit, ic } from './ui.js';
import { EnemyForm, Links, idsOf } from './enemies.js';
import { seek, snippet, people } from './logic.js';

/* База игроков: кого клан встречал. Открыта сенату и админам, как и канал в Discord */
const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/ г\.$/, '');
const parts = (k) => [k.name, k.steam_name, ...k.nicks, k.notes, ...idsOf(k), k.added_by, day(k.noted_at), k.noted_at];
const also = (k) => [...new Set([k.steam_name, ...k.nicks].filter((n) => n && n !== k.name))];

export function BasePage({ st, isAdmin }) {
  const [q, setQ] = useState('');
  const [card, setCard] = useState(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => { store.loadKnown().catch(fail); }, []);
  const list = st.known || [];
  const words = seek(q), shown = list.filter((k) => words.fits(parts(k)));
  const mark = (k) => {
    const ids = idsOf(k);
    if (st.blacklist.some((e) => idsOf(e).some((x) => ids.includes(x)))) return html`<span class="tag tag-red">Враг народа</span>`;
    return st.players.some((p) => ids.includes(p.steam_id)) && html`<span class="tag">В клане</span>`;
  };
  const current = list.find((k) => k.id === card);
  return html`<section>
    <${PageHead} title="База игроков" count=${list.length || null} lead="Кого клан встречал: бывшие свои, союзники, соседи и подозрительные. Видят сенат и админы.">
      ${isAdmin && html`<button type="button" class="btn btn-main" onClick=${() => setAdding(true)}>Новая карточка</button>`}</${PageHead}>
    ${!st.known ? html`<p class="muted">Загрузка…</p>` : html`
      <div class="filters find"><${Search} value=${q} onInput=${setQ} label="Ник, слово из заметки, номер, дата" />${words.on && html`<p class="muted" role="status">${shown.length ? `Нашлось: ${people(shown.length)}` : 'Никого не нашлось. Попробуй часть слова или номера.'}</p>`}</div>
      ${shown.length > 0 && html`<div class="panel list-panel"><ul class="rows people enemies known">${shown.map((k) => html`<li class="row enemy" key=${k.id}>
        <button class="who" title="Открыть карточку" onClick=${() => setCard(k.id)}><${Avatar} src=${k.avatar_url} name=${k.name} key=${k.avatar_url} />
          <span class="who-text"><span class="who-name"><${Hit} text=${k.name} words=${words} />${mark(k)}</span><span class="who-sub"><${Nicks} k=${k} words=${words} /></span></span></button>
        <span class="enemy-reason"><${Hit} text=${snippet(k.notes, words)} words=${words} links /></span>
        <${Links} e=${k} /><span class="muted enemy-date"><${Hit} text=${day(k.noted_at)} words=${words} /></span></li>`)}</ul></div>`}
      ${!list.length && html`<div class="empty"><p>Карточек пока нет.</p></div>`}`}
    ${current && html`<${KnownCard} key=${current.id} k=${current} words=${words} mark=${mark(current)} isAdmin=${isAdmin} onClose=${() => setCard(null)} />`}
    ${adding && html`<${Dialog} title="Новая карточка" onClose=${() => setAdding(false)} wide><${EnemyForm} label="Добавить в базу" nicks onCancel=${() => setAdding(false)}
      onSave=${async (x) => { await store.saveKnown(x); toast(`${x.name}: в базе`); setAdding(false); }} /></${Dialog}>`}
  </section>`;
}

/* Под именем: совпавшие ники и номера вперёд, иначе первые несколько */
function Nicks({ k, words }) {
  const all = also(k), hit = words.on ? [...all, ...idsOf(k), k.added_by && `внёс ${k.added_by}`].filter((x) => x && words.touches(x)) : [];
  const show = [...new Set([...hit, ...all])].slice(0, Math.max(3, hit.length)), left = all.filter((x) => !show.includes(x)).length;
  return html`<${Hit} text=${`${show.join(', ')}${left > 0 ? ` и ещё ${left}` : ''}`} words=${words} />`;
}

function KnownCard({ k, words, mark, isAdmin, onClose }) {
  const [editing, setEditing] = useState(false);
  if (editing) return html`<${Dialog} title=${`Изменить: ${k.name}`} onClose=${() => setEditing(false)} wide>
    <${EnemyForm} e=${{ ...k, reason: k.notes }} nicks label="Сохранить" onCancel=${() => setEditing(false)} onSave=${async (x) => { await store.saveKnown(x); toast('Карточка сохранена'); setEditing(false); }} /></${Dialog}>`;
  const enemy = async () => {
    const reason = [k.notes, k.nicks.length && `Другие ники: ${k.nicks.join(', ')}`].filter(Boolean).join('\n\n');
    if (await attempt(() => store.saveEnemy({ name: k.name, steam_id: k.steam_id, bm_id: k.bm_id, accounts: k.accounts, reason }), `${k.name}: объявлен врагом народа`)) onClose();
  };
  const other = also(k);
  return html`<${Dialog} title=${k.name} onClose=${onClose} wide>
    <div class="card-top"><${Avatar} src=${k.avatar_url} name=${k.name} />
      <dl class="facts">
        ${mark && html`<div><dt>Отметка</dt><dd>${mark}</dd></div>`}
        ${k.steam_name && html`<div><dt>Ник в Steam</dt><dd><${Hit} text=${k.steam_name} words=${words} /></dd></div>`}
        ${k.steam_id && html`<div><dt>SteamID</dt><dd><${CopyId} id=${k.steam_id} /></dd></div>`}
        <div><dt>Записан</dt><dd>${day(k.noted_at)}${k.added_by ? `, внёс ${k.added_by}` : ''}</dd></div>
      </dl></div>
    ${(k.steam_id || k.bm_id) && html`<p class="card-links"><${Links} e=${k} /></p>`}
    ${other.length > 0 && html`<section class="alts"><h3>Другие ники</h3><p class="chips">${other.map((n) => html`<span class="chip known-nick" key=${n}><${Hit} text=${n} words=${words} /></span>`)}</p></section>`}
    ${k.accounts.length > 0 && html`<section class="alts"><h3>Дополнительные аккаунты</h3><ul>${k.accounts.map((a, i) => html`<li key=${i}><span>${i + 1}</span><${Links} e=${a} />${a.steam_id && html`<${CopyId} id=${a.steam_id} />`}</li>`)}</ul></section>`}
    <section class="alts"><h3>Заметки</h3><p class="note">${k.notes ? html`<${Hit} text=${k.notes} words=${words} links />` : html`<span class="muted">Пусто</span>`}</p></section>
    ${isAdmin && html`<div class="actions"><div class="actions-left"><${Confirm} ask="Удалить карточку" sure="Точно удалить" onYes=${async () => { if (await attempt(() => store.dropKnown(k.id), 'Карточка удалена')) onClose(); }} />
      ${!mark && html`<${Confirm} ask="Во враги народа" sure="Точно объявить врагом" onYes=${enemy} />`}</div>
      <button class="btn btn-main" onClick=${() => setEditing(true)}>Изменить</button></div>`}
  </${Dialog}>`;
}
