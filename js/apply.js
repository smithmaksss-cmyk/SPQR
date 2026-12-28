import { html, useState } from '../vendor/preact-htm.js';
import { store, attempt, fail, Busy, Confirm, copy } from './ui.js';
import { parseSteam, fmtFull } from './logic.js';

const QUESTIONS = [
  ['full_name', 'ФИО', { autocomplete: 'name' }],
  ['invited', 'Кто вас привёл? Ник или откуда узнали о клане'],
  ['phone', 'Ваш номер телефона', { type: 'tel', autocomplete: 'tel' }],
  ['age', 'Возраст', { inputmode: 'numeric', maxlength: 2 }],
  ['hours', 'Сколько часов в Rust?'],
  ['servers', 'На каких серверах в основном играете: официальные, моды, комбат и т. д.?', { long: true }],
  ['clans', 'Состояли ли ранее в кланах?', { long: true }],
  ['loot', 'Что важнее: хороший лут или приятный тиммейт?', { long: true }],
  ['daily', 'Сколько в среднем играете в день?'],
  ['nick', 'Основной ник', { hint: 'При игре в клане его нужно поставить в Discord и в Steam.' }],
  ['zone', 'Ваше время относительно МСК', { placeholder: '+0, +3 или другое' }],
  ['steam_url', 'Ссылка на Steam', { inputmode: 'url', placeholder: 'https://steamcommunity.com/id/…' }],
  ['steam_id', 'Ваш Steam ID', { inputmode: 'numeric', placeholder: '7656119…', hint: '17 цифр. Если ссылка вида /profiles/…, заполнится сам.' }],
];
const RULES = [
  'Фармят камень, металл, серу все члены клана.',
  'Без квалификации или разрешения от сенатора, трибуна что-либо строить запрещено.',
  'Живём в одном доме, в том, в котором скажут.',
  'Не заключаем никаких альянсов, союзов, никаких деревень. Всех сносим, кого не можем снести, изматываем жёстко. Редко бывают исключения.',
  'Сенат, в который входят сенаторы, в курсе всех паролей, это правительство клана.',
  'В клане нет ваших ресурсов, они все общие и распределяются командованием клана в зависимости от приоритета и важности задач.',
  'Если вы уходите с вайпа, просьба покинуть сервер Rust, на котором играет клан, во избежание конфликта интересов. Вернуться можно через несколько дней, если снова захотите поиграть с кланом.',
];

export function ApplyPage({ st }) {
  const [form, setForm] = useState({});
  const [rules, setRules] = useState({});
  const [privacy, setPrivacy] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const site = st.pub?.site;
  const put = (k, v) => {
    const next = { ...form, [k]: v };
    // Из ссылки с номером Steam ID берём сам
    const id = k === 'steam_url' && parseSteam(v)?.id;
    if (id) next.steam_id = id;
    setForm(next);
  };
  const send = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    await attempt(async () => {
      const link = parseSteam(form.steam_url || ''), own = parseSteam(form.steam_id || '');
      if (!link || link.bad) throw new Error('Нужна ссылка на профиль Steam: steamcommunity.com/id/… или /profiles/…');
      if (!own?.id) throw new Error('Steam ID: 17 цифр, начинается с 7656119');
      if (link.id && link.id !== own.id) throw new Error('Ссылка и Steam ID ведут на разные профили');
      await store.sendApplication({ ...form, steam_id: own.id, steam_url: `https://steamcommunity.com/${link.id ? `profiles/${link.id}` : `id/${link.name}`}`, agree: true });
      setForm({});
      setDone(true);
      scrollTo(0, 0);
    });
    setBusy(false);
  };
  return html`<header class="top"><div class="top-in"><a class="wordmark" href="#/" aria-label="SPQR, на главную">SPQR</a></div></header>
    <main class="page apply">
      ${done ? html`<h1>Заявка отправлена</h1><p>Её прочитает глава клана и свяжется с вами.</p>
          <p class="hero-actions">${site?.join_url && html`<a class="btn btn-main" href=${site.join_url} target="_blank" rel="noopener noreferrer">Зайти в наш Discord</a>`}<a class="btn" href="#/">На главную</a></p>`
      : html`<h1>Заявка на вступление</h1><p class="lead">Ответы увидит только глава клана.</p>
        <form onSubmit=${send}>
          <section><h2>Анкета</h2>
            ${QUESTIONS.map(([k, label, o = {}]) => html`<label class="field" key=${k}><span>${label}</span>
              ${o.long ? html`<textarea rows="2" required maxlength="600" value=${form[k] || ''} onInput=${(e) => put(k, e.target.value)}></textarea>`
                : html`<input type=${o.type || 'text'} required maxlength=${o.maxlength || 600} inputmode=${o.inputmode} placeholder=${o.placeholder} autocomplete=${o.autocomplete || 'off'} pattern=${k === 'age' ? '[0-9]{1,2}' : undefined} value=${form[k] || ''} onInput=${(e) => put(k, e.target.value)} />`}
              ${o.hint && html`<small>${o.hint}</small>`}</label>`)}</section>
          <section><h2>Соглашения клана</h2><p class="muted">Если с чем-то не согласны, вступать не нужно.</p>
            ${RULES.map((t, i) => html`<label class="check" key=${i}><input type="checkbox" required checked=${!!rules[i]} onChange=${(e) => setRules({ ...rules, [i]: e.target.checked })} /><span>${t}</span></label>`)}</section>
          <section><h2>Личные данные</h2>
            <label class="check"><input type="checkbox" required checked=${privacy} onChange=${(e) => setPrivacy(e.target.checked)} /><span>Согласен, чтобы глава клана увидел и хранил мои ответы, включая ФИО и телефон, для решения по заявке. По моей просьбе он их удалит.</span></label></section>
          <button class="btn btn-main btn-big" disabled=${busy}>${busy ? 'Отправляю…' : 'Принимаю и отправляю'}</button>
        </form>`}
    </main>`;
}

/* Список заявок: только владелец */
const STATUS = { new: 'Ждёт ответа', accepted: 'Принят', declined: 'Отказ' };
export function Applications({ st }) {
  const [filter, setFilter] = useState('new');
  const list = [...st.applications].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const shown = list.filter((a) => !filter || a.status === filter);
  const enemy = (id) => st.blacklist.find((e) => e.steam_id === id || e.accounts.some((a) => a.steam_id === id));
  return html`<div class="block">
    <p class="muted">Заявки видишь только ты, админам они недоступны. Внутри личные данные, поэтому ненужные заявки лучше удалять.</p>
    <div class="filters"><div class="segments" role="group" aria-label="Какие заявки">${[['new', 'Новые'], ['accepted', 'Принятые'], ['declined', 'Отказы'], ['', 'Все']].map(([k, label]) => html`<button key=${k} aria-pressed=${filter === k} onClick=${() => setFilter(k)}>${label} ${list.filter((a) => !k || a.status === k).length}</button>`)}</div></div>
    ${!shown.length ? html`<p class="muted">Здесь пусто.</p>` : shown.map((a) => {
      const bad = enemy(a.steam_id);
      const decide = (s, ok) => attempt(() => store.decide(a.id, s), ok);
      return html`<details class="application" key=${a.id} open=${shown.length === 1}><summary><strong>${a.answers.nick}</strong> <span class="muted">${fmtFull(a.created_at)}</span> <span class=${a.status === 'new' ? 'guest' : 'muted'}>${STATUS[a.status]}</span>${bad && html` <span class="gone">Во врагах народа: ${bad.name}</span>`}</summary>
        <dl class="answers">${QUESTIONS.map(([k, label]) => html`<div key=${k}><dt>${label}</dt><dd>${k === 'steam_url' ? html`<a href=${a.answers[k]} target="_blank" rel="noopener noreferrer">${a.answers[k]}</a>`
          : k === 'steam_id' ? html`<button class="steamid" title="Скопировать SteamID" onClick=${() => copy(a.steam_id)}>${a.steam_id}</button>` : a.answers[k]}</dd></div>`)}</dl>
        <div class="actions"><${Confirm} ask="Удалить" sure="Точно удалить" onYes=${() => attempt(() => store.remove('applications', { id: a.id }), 'Заявка удалена')} />
          ${a.status !== 'declined' && html`<${Busy} class="btn" onClick=${() => decide('declined', 'Отмечен отказ')}>Отказать</${Busy}>`}
          ${a.status !== 'accepted' && !bad && html`<${Busy} class="btn btn-main" onClick=${async () => { if (await decide('accepted', 'Принят и добавлен в игроки')) store.syncSteam([a.steam_id]).catch(fail); }}>Принять</${Busy}>`}</div></details>`;
    })}
    <p class="muted">«Принять» добавляет человека в список игроков. Доступ к базе он получит вместе с ролью в Discord или через раздел «Доступ».</p>
  </div>`;
}
