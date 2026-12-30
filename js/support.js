import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, PageHead, Dialog, Busy, Confirm, Avatar, Search, copy, toast, ic } from './ui.js';
import { fmtDay, plural, ago } from './logic.js';

/* Помощь сайту: ссылка на DonationAlerts, цель и список помощников. Деньги принимает DonationAlerts, сайт в платеже не участвует */
const rub = (n) => `${Number(n).toLocaleString('ru-RU')}\u00a0₽`;
const out = (href, t) => html`<a href=${href} target="_blank" rel="noopener noreferrer">${t}</a>`;
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
const times = (n) => `${n} ${plural(n, 'раз', 'раза', 'раз')}`;
const useSupport = (st) => { useEffect(() => { store.loadSupport().catch(fail); }, []); return st.support; };

function Goal({ s }) {
  const part = s.goal ? Math.min(100, Math.floor(s.got / s.goal * 100)) : 0;
  return html`<div class="gift-sum"><p><span class="muted">Собрано${s.aim ? ` на ${s.aim}` : ''}</span><strong>${rub(s.got)}</strong>${s.goal && html`<span class="muted">из ${rub(s.goal)}</span>`}</p>
    ${s.goal && html`<div class="gift-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${part} aria-label="Собрано от цели"><i style=${{ width: `${part}%` }}></i></div>`}
    ${s.total > s.got && html`<p class="muted">Всего с другими целями: ${rub(s.total)}</p>`}</div>`;
}

const Pay = ({ s }) => html`<a class="btn btn-main" href=${s.link} target="_blank" rel="noopener noreferrer">Помочь</a>`;
// Что написать при донате: имя для списка и назначение для полоски
const How = ({ s }) => html`<ul class="gift-how"><li>В имени укажи свой ник с сервера клана, чтобы попасть в список помощников.</li>${s.aim && html`<li>В сообщении напиши, на что донат: <b>на ${s.aim}</b>.</li>`}</ul>`;

/* Профиль */
export function SupportPanel({ st }) {
  const s = useSupport(st), isOwner = st.me.access === 'owner';
  if (!s || (!s.link && !isOwner)) return null;
  return html`<section class="panel"><h2>Помощь сайту</h2><${Goal} s=${s} />
    ${s.link ? html`<p>Откроется DonationAlerts.</p><${How} s=${s} />` : html`<p class="muted">Вставь ссылку на DonationAlerts, и этот блок с кнопкой «Помочь» увидят все участники.</p>`}
    <p class="gift-acts">${s.link && html`<${Pay} s=${s} />`}<a class="btn" href="#/support">${s.link ? 'Список помощников' : 'Настроить'}</a></p></section>`;
}

/* Автоматический учёт. Видит только владелец */
function Auto({ s }) {
  const [need, setNeed] = useState(null), a = s.auto || {};
  const go = () => attempt(async () => { const r = await store.connectDonations(); if (r.no_keys) setNeed(r.back); else location.href = r.url; });
  return html`<section class="gift-auto"><h3>Автоматический учёт</h3>
    ${a.on ? html`<p class="muted">Подключён. Новые донаты попадают в список раз в 5 минут${a.at ? `, последняя проверка ${ago(a.at)}` : ''}.</p>${a.error && html`<p class="notice">${a.error}.</p>`}
        <p class="gift-acts">${a.error && html`<${Busy} class="btn" onClick=${go}>Подключить заново</${Busy}>`}<${Confirm} ask="Отключить" sure="Точно отключить" onYes=${() => attempt(() => store.dropDonations(), 'Отключено')} /></p>`
      : html`<p class="muted">Донаты будут сами попадать в список и в полоску. Сайт увидит только новые донаты, прошлые не возьмёт.</p>
        ${need ? html`<ol class="gift-steps"><li>Открой ${out('https://www.donationalerts.com/application/clients', 'приложения DonationAlerts')} и создай приложение с любым названием.</li>
            <li>В поле Redirect URL вставь этот адрес: <code>${need}</code> <button type="button" class="act" onClick=${() => copy(need, 'Адрес скопирован')}>${ic('copy')}Скопировать</button></li>
            <li>Сохрани ID приложения и ключ в ${out('https://supabase.com/dashboard/project/caevkajdjnblyrrhlvgp/functions/secrets', 'секретах Supabase')} под именами DA_CLIENT_ID и DA_CLIENT_SECRET. В чат ключ не пиши.</li><li>Вернись сюда и нажми кнопку ещё раз.</li></ol>` : ''}
        <${Busy} class="btn" onClick=${go}>Подключить DonationAlerts</${Busy}>`}</section>`;
}

function SetDialog({ s, onClose }) {
  const [f, setF] = useState({ link: s.link || '', note: s.note || '', goal: s.goal ? String(s.goal) : '', aim: s.aim || '' });
  const field = (k) => ({ value: f[k], onInput: (e) => setF({ ...f, [k]: e.target.value }), autocomplete: 'off' });
  const save = async () => { if (await attempt(() => store.setSupport({ ...f, goal: f.goal.replace(/\s/g, '') }), 'Сохранено')) onClose(); };
  return html`<${Dialog} title="Настройка сбора" onClose=${onClose}><form class="gift-form" onSubmit=${(e) => e.preventDefault()}>
    <label class="field"><span>Ссылка на DonationAlerts</span><input type="url" inputmode="url" maxlength="160" placeholder="https://www.donationalerts.com/r/…" ...${field('link')} /><small>Пустое поле уберёт кнопку «Помочь» у всех.</small></label>
    <label class="field"><span>На что собираем</span><input maxlength="40" placeholder="BattleMetrics" ...${field('aim')} /><small>Это слово люди пишут в сообщении к донату. Сменишь его, и полоска начнёт считать новый сбор.</small></label>
    <label class="field"><span>Сколько нужно, ₽</span><input inputmode="numeric" maxlength="11" ...${field('goal')} /></label>
    <label class="field"><span>Пояснение</span><textarea rows="3" maxlength="400" ...${field('note')}></textarea><small>Например, за какой срок и что именно оплатим.</small></label>
    <div class="actions"><button type="button" class="btn btn-quiet" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-main" onClick=${save}>Сохранить</${Busy}></div></form>
    <${Auto} s=${s} /></${Dialog}>`;
}

function GiftDialog({ st, g, aim, onClose }) {
  const [who, setWho] = useState(g.who || null), [name, setName] = useState(g.name || ''), [amount, setAmount] = useState(g.amount ? String(g.amount) : ''), [day, setDay] = useState(g.day || today()), [hidden, setHidden] = useState(!!g.hidden), [on, setOn] = useState(g.id ? !!aim && g.aim === aim : true);
  const q = name.trim().toLowerCase(), found = who || !q ? [] : st.discord_members.filter((m) => m.nick.toLowerCase().includes(q) || m.username.toLowerCase().includes(q)).slice(0, 5);
  const save = async () => { if (await attempt(() => store.saveGift({ id: g.id || '', who: who || '', name, amount: amount.replace(/\s/g, '').replace(',', '.'), day, hidden, aim: on ? aim || '' : g.aim === aim ? '' : g.aim || '' }), 'Записано')) onClose(); };
  return html`<${Dialog} title=${g.id ? 'Правка записи' : 'Кто помог'} onClose=${onClose}><form class="gift-form" onSubmit=${(e) => e.preventDefault()}>
    <div><label class="field"><span>Кто</span><input value=${name} maxlength="60" autocomplete="off" placeholder="Начни вводить ник" onInput=${(e) => { setName(e.target.value); setWho(null); }} /><small>${who ? 'Выбран участник сервера Discord.' : 'Выбери из списка или просто впиши имя.'}</small></label>
      ${found.length > 0 && html`<ul class="picker-rows">${found.map((m) => html`<li key=${m.id}><button type="button" class="pick" onClick=${() => { setWho(m.id); setName(m.nick); }}><${Avatar} src=${m.avatar_url} name=${m.nick} key=${m.avatar_url} /><span class="who-text"><span class="who-name">${m.nick}</span></span><span class="pick-action">Это он</span></button></li>`)}</ul>`}</div>
    <label class="field"><span>Сумма, ₽</span><input inputmode="decimal" maxlength="14" autocomplete="off" value=${amount} onInput=${(e) => setAmount(e.target.value)} /></label>
    <label class="field"><span>Когда</span><input type="date" max=${today()} value=${day} onInput=${(e) => setDay(e.target.value)} /></label>
    ${aim && html`<label class="check"><input type="checkbox" checked=${on} onChange=${(e) => setOn(e.target.checked)} /><span>На ${aim}: засчитать в полоску сбора.</span></label>`}
    <label class="check"><input type="checkbox" checked=${hidden} onChange=${(e) => setHidden(e.target.checked)} /><span>Не показывать имя. Участники увидят «Аноним», имя останется видно админам.</span></label>
    <div class="actions"><button type="button" class="btn btn-quiet" onClick=${onClose}>Отмена</button><${Busy} class="btn btn-main" disabled=${!name.trim() || !amount.trim()} onClick=${save}>Сохранить</${Busy}></div></form></${Dialog}>`;
}

// Складываем переводы одного человека. Безымянных не объединяем, чтобы по ним нельзя было гадать
function helpers(gifts) {
  const by = new Map();
  gifts.forEach((g, i) => {
    const key = g.hidden ? `h${i}` : g.who || `n${g.name.trim().toLowerCase()}`, x = by.get(key);
    if (x) { x.sum += g.amount; x.n += 1; } else by.set(key, { key, name: g.hidden ? 'Аноним' : g.name, who: g.hidden ? null : g.who, avatar: g.hidden ? null : g.avatar, sum: g.amount, n: 1, last: g.day });
  });
  return [...by.values()].sort((a, b) => b.sum - a.sum || b.last.localeCompare(a.last));
}

const BACK = { done: ['DonationAlerts подключён'], no: ['DonationAlerts не подключился. Проверь ключи и попробуй ещё раз', { error: true }], old: ['Ссылка подключения устарела. Нажми «Подключить» ещё раз', { error: true }] };

export function SupportPage({ st, isAdmin, isOwner, sub, openMember }) {
  const s = useSupport(st), [edit, setEdit] = useState(null), [conf, setConf] = useState(false), [q, setQ] = useState('');
  useEffect(() => { if (BACK[sub]) { toast(...BACK[sub]); location.replace('#/support'); } }, [sub]);
  const list = s ? helpers(s.gifts) : [], t = q.trim().toLowerCase(), shown = list.map((x, i) => ({ ...x, no: i + 1 })).filter((x) => !t || x.name.toLowerCase().includes(t));
  return html`<section class="support"><${PageHead} title="Помощники" count=${list.length || null} lead="Кто помог сайту деньгами. Спасибо каждому.">
      ${isOwner && s && html`<button type="button" class="btn" onClick=${() => setConf(true)}>Настроить сбор</button>`}${isAdmin && s && html`<button type="button" class="btn" onClick=${() => setEdit({})}>Добавить запись</button>`}
      ${s?.link && html`<${Pay} s=${s} />`}</${PageHead}>
    ${!s ? html`<p class="muted">Загрузка…</p>` : html`<div class="panel support-top"><${Goal} s=${s} />${s.note && html`<p class="gift-note">${s.note}</p>`}${s.link && html`<${How} s=${s} />`}<p class="muted">Помощь добровольная, ранги и доступ она не даёт.</p></div>
      ${!list.length ? html`<div class="empty"><p>Записей пока нет.</p></div>` : html`${list.length > 12 && html`<div class="filters"><${Search} value=${q} onInput=${setQ} label="Ник" /></div>`}
        <div class="panel table-wrap"><table class="gifts"><thead><tr><th>№</th><th>Помощник</th><th>Сумма</th><th>Помог</th><th>Последний раз</th></tr></thead><tbody>${shown.map((x) => html`<tr key=${x.key}><td class="muted">${x.no}</td>
          <td><span class="gift-who"><${Avatar} src=${x.avatar} name=${x.name} key=${x.avatar} />${x.who && st.discord_members.some((m) => m.id === x.who) ? html`<button type="button" class="name" onClick=${() => openMember(x.who)}>${x.name}</button>` : html`<span>${x.name}</span>`}</span></td>
          <td><b>${rub(x.sum)}</b></td><td>${times(x.n)}</td><td>${fmtDay(x.last)}</td></tr>`)}</tbody></table></div>`}
      ${isAdmin && s.gifts.length > 0 && html`<details class="panel gift-log"><summary>Все записи, ${s.gifts.length}</summary><ul>${s.gifts.map((g) => html`<li key=${g.id}><span class="who-text"><span class="who-name">${g.name}, ${rub(g.amount)}</span><span class="who-sub">${fmtDay(g.day)}, ${g.aim ? `на ${g.aim}` : 'назначение не указано'}${g.hidden ? ', имя скрыто' : ''}. ${g.by ? `Записал ${g.by}` : 'Пришло из DonationAlerts'}</span></span>
        <span class="gift-acts"><button type="button" class="btn btn-quiet" onClick=${() => setEdit(g)}>Изменить</button><${Confirm} ask="Удалить" sure="Точно удалить" onYes=${() => attempt(() => store.dropGift(g.id), 'Запись удалена')} /></span></li>`)}</ul></details>`}`}
    ${conf && html`<${SetDialog} s=${s} onClose=${() => setConf(false)} />`}${edit && html`<${GiftDialog} st=${st} g=${edit} aim=${s.aim} onClose=${() => setEdit(null)} />`}</section>`;
}
