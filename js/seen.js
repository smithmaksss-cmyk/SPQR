import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, Avatar, Search } from './ui.js';
import { ago, fmtFull } from './logic.js';

/* Когда человек последний раз был в сети. Видят только владелец и админы. В базе лежит одна последняя отметка на каждый сервис */
const COLS = [['last', 'Последний раз'], ['telegram', 'Telegram'], ['steam', 'Steam'], ['discord', 'Discord'], ['site', 'Сайт']];
export const NAME = { telegram: 'Telegram', steam: 'Steam', discord: 'Discord', site: 'Сайт' };
export const HOW = { chat: 'Писал в чат', bot: 'Писал боту', button: 'Нажал кнопку', reaction: 'Поставил реакцию', online: 'Был в сети', rust: 'Играл в Rust', message: 'Писал в чат', voice: 'Был в голосовом' };
const NOW = { online: 'В сети', rust: 'Играет в Rust', voice: 'В голосовом' };
// Steam и голосовые проверяем раз в 5 минут, поэтому свежая отметка значит «сейчас»
export const isNow = (x) => !!NOW[x?.how] && Date.now() - new Date(x.at) < 7 * 60_000;

function ready(p) {
  const all = { ...p.seen, site: p.site ? { at: p.site, how: null } : undefined };
  const [src, x] = Object.entries(all).filter(([, v]) => v).sort((a, b) => new Date(b[1].at) - new Date(a[1].at))[0] || [];
  return { ...p, all: { ...all, last: x && { ...x, src } } };
}
function Cell({ k, label, p }) {
  const x = p.all[k], now = isNow(x);
  return html`<span class=${`seen-cell ${now ? 'is-now' : ''} ${k === 'last' ? 'seen-last' : ''}`} title=${x ? fmtFull(x.at) : ''}><span class="seen-label">${label}</span>
    ${x ? html`<b>${now ? 'Сейчас' : ago(x.at)}</b><small>${k === 'last' ? NAME[x.src] : now ? NOW[x.how] : HOW[x.how] || ''}</small>`
      : html`<span class="seen-none">${k in p.has && !p.has[k] ? 'Не привязан' : 'Пока нет отметки'}</span>`}</span>`;
}

export function SeenPage() {
  const [d, setD] = useState(null);
  const [sort, setSort] = useState('last');
  const [q, setQ] = useState('');
  useEffect(() => {
    let off = false;
    const load = () => store.lastBoard().then((x) => { if (!off) setD(x); }, (e) => setD((x) => x || { error: e.message }));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { off = true; clearInterval(t); };
  }, []);
  if (d?.error) return html`<p class="notice">${d.error}</p>`;
  if (!d) return html`<p class="muted">Загрузка…</p>`;
  const at = (p) => (p.all[sort] ? new Date(p.all[sort].at).getTime() : 0);
  const list = d.people.map(ready).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name, 'ru'));
  return html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник" />
      <select aria-label="Сортировка" value=${sort} onChange=${(e) => setSort(e.target.value)}>${COLS.map(([k, t]) => html`<option value=${k}>${k === 'last' ? 'По последнему разу' : `По ${k === 'site' ? 'сайту' : t}`}</option>`)}</select>
      <p class="muted filters-num">Всего ${d.people.length}</p></div>
    ${list.length ? html`<ul class="panel seen-list">${list.map((p) => html`<li key=${p.id}><span class="seen-who"><${Avatar} src=${p.avatar} name=${p.name || '?'} key=${p.avatar} /><strong>${p.name}</strong></span>
      ${COLS.map(([k, t]) => html`<${Cell} key=${k} k=${k} label=${t} p=${p} />`)}</li>`)}</ul>` : html`<p class="muted">Никого не нашлось.</p>`}
    <div class="seen-notes muted"><p><b>Telegram.</b> Статус «был в сети» и прочитанные сообщения ботам не показывают. Отметка ставится, когда человек пишет в чат клана или боту, нажимает кнопку под сбором или ставит реакцию.</p>
      <p><b>Steam.</b> Проверяем каждые 5 минут. В режиме «Невидимый» Steam показывает, что человека нет в сети.</p>
      <p><b>Discord.</b> Последнее сообщение на сервере клана или сидел в голосовом. Общий статус «в сети» пока не берём.</p>
      ${d.silent.length > 0 && html`<p><b>Без отметок:</b> ${d.silent.join(', ')}. Бот их знает, но на сайт они не заходили и согласия не давали.</p>`}</div>`;
}
