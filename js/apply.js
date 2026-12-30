import { SignInButton, newLogin } from './legal.js';
import { LinksPanel, needLinks, isOurs } from './links.js';
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, fail, toast, Dialog, Busy, Confirm, Linkify, Wordmark, copy } from './ui.js';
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

function ApplyForm({ onSent, steam }) {
  // Steam уже подтверждён привязкой: вписываем сами
  const [form, setForm] = useState(steam ? { steam_id: steam, steam_url: `https://steamcommunity.com/profiles/${steam}` } : {});
  const [rules, setRules] = useState({});
  const [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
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
      await onSent();
      scrollTo(0, 0);
    });
    setBusy(false);
  };
  return html`<h1>Заявка на вступление</h1><p class="lead">Ответы увидит только глава клана. Решение придёт в личные сообщения Discord и появится на этой странице.</p>
        <form onSubmit=${send}>
          <section class="panel"><h2>Анкета</h2>
            ${QUESTIONS.map(([k, label, o = {}]) => html`<label class="field" key=${k}><span>${label}</span>
              ${o.long ? html`<textarea rows="2" required maxlength="600" value=${form[k] || ''} onInput=${(e) => put(k, e.target.value)}></textarea>`
                : html`<input type=${o.type || 'text'} required maxlength=${o.maxlength || 600} inputmode=${o.inputmode} placeholder=${o.placeholder} autocomplete=${o.autocomplete || 'off'} pattern=${k === 'age' ? '[0-9]{1,2}' : undefined} value=${form[k] || ''} onInput=${(e) => put(k, e.target.value)} />`}
              ${o.hint && html`<small>${o.hint}</small>`}</label>`)}</section>
          <section class="panel"><h2>Соглашения клана</h2><p class="muted">Если с чем-то не согласны, вступать не нужно.</p>
            ${RULES.map((t, i) => html`<label class="check" key=${i}><input type="checkbox" required checked=${!!rules[i]} onChange=${(e) => setRules({ ...rules, [i]: e.target.checked })} /><span>${t}</span></label>`)}</section>
          <section class="panel"><h2>Личные данные</h2>
            <label class="check"><input type="checkbox" required checked=${privacy} onChange=${(e) => setPrivacy(e.target.checked)} /><span>Согласен, чтобы глава клана увидел и хранил мои ответы, включая ФИО и телефон, для решения по заявке, и чтобы бот клана прислал мне ответ в Discord. По моей просьбе ответы удалят.</span></label></section>
          <button class="btn btn-main btn-big" disabled=${busy}>${busy ? 'Отправляю…' : 'Принимаю и отправляю'}</button>
        </form>`;
}

// Пока человека нет на сервере, бот не может ему написать
function JoinServer({ st, why }) {
  const url = st.pub?.site?.join_url;
  if (st.mine?.member) return html`<p class="muted">Вы уже на нашем сервере Discord, бот сможет вам написать. Проверьте, что личные сообщения от участников сервера не закрыты.</p>`;
  return url ? html`<div class="join"><p>${why}</p><p><a class="btn btn-main" href=${url} target="_blank" rel="noopener noreferrer">Зайти в наш Discord</a></p></div>` : null;
}

export function ApplyPage({ st }) {
  const inside = ['pending', 'ready'].includes(st.phase);
  const [mine, setMine] = useState(undefined);
  const [again, setAgain] = useState(false);
  const load = async () => { setMine(await store.myApplication()); setAgain(false); };
  useEffect(() => {
    if (!inside) return;
    store.loadMine().catch(() => {});
    load().catch((e) => { fail(e); setMine(null); });
  }, [inside]);
  let body;
  if (st.phase === 'loading' || (inside && !isOurs(st) && mine === undefined)) body = html`<p class="muted">Загрузка…</p>`;
  else if (st.phase === 'error') body = html`<h1>Заявка на вступление</h1><p class="notice">${st.error}</p>`;
  else if (isOurs(st)) body = html`<h1>Ты уже в клане</h1>${needLinks(st) ? html`<${LinksPanel} st=${st} />`
    : st.phase === 'ready' ? html`<p>Заявка не нужна, база открыта.</p><p><a class="btn btn-main" href="#/players">Открыть базу клана</a></p>`
    : html`<p>Заявка не нужна.${st.tier ? '' : ' Доступ к базе пока закрыт, напиши админу.'}</p><p><a class="btn btn-main" href="#/me">Мой профиль</a></p>`}`;
  else if (!inside) body = html`<h1>Заявка на вступление</h1>
    ${st.signInError && html`<p class="notice">${st.signInError}</p>`}
    ${newLogin(st) ? html`<p>Сначала войдите, потом привяжите Discord, Steam и Telegram. Ответ пришлём в Discord, и он всегда будет виден на этой странице.</p>
      <p class="muted">Google передаст сайту имя, аватар, почту и номер аккаунта. Пароль вводится на странице Google.</p>`
    : html`<p>Сначала войдите через Discord. По нему мы пришлём вам ответ, а вы всегда сможете посмотреть решение на этой странице.</p>
    <p class="muted">При входе Discord передаст сайту имя, аватар и ID. Пароль вводится на странице Discord.</p>`}
    <${SignInButton} back="#/apply" big />`;
  else if ((!mine || again) && needLinks(st)) body = html`<h1>Заявка на вступление</h1><${LinksPanel} st=${st} lead="После этого откроется анкета." />`;
  else if (!mine || again) body = html`<${ApplyForm} onSent=${load} steam=${st.me?.steam_id} />`;
  else if (mine.status === 'new') body = html`<h1>Заявка отправлена</h1><p>${fmtFull(mine.created_at)}. Глава клана её ещё не рассмотрел.</p>
    <p>Решение пришлёт бот в личные сообщения Discord. Ещё оно появится на этой странице.</p>
    <${JoinServer} st=${st} why="Чтобы бот смог вам написать, зайдите на наш сервер." />`;
  else body = html`<h1>${mine.status === 'accepted' ? 'Вас приняли в клан' : 'Заявка отклонена'}</h1><p class="muted">${fmtFull(mine.replied_at || mine.created_at)}</p>
    ${mine.reply && html`<p class="apply-reply"><${Linkify} text=${mine.reply} /></p>`}
    ${mine.status === 'accepted' ? html`<${JoinServer} st=${st} why="Зайдите на наш сервер: вся жизнь клана там." />`
      : html`<p><button class="btn" onClick=${() => setAgain(true)}>Подать новую заявку</button></p>`}`;
  return html`<header class="top"><div class="top-in"><${Wordmark} />
      ${inside && html`<div class="me me-right"><button class="link" onClick=${() => store.signOut()}>Выйти</button></div>`}</div></header>
    <main class="page apply">${body}</main>`;
}

/* Список заявок: только владелец */
const STATUS = { new: 'Ждёт ответа', accepted: 'Принят', declined: 'Отказ' };
const DELIVERY = { sent: 'Ответ доставлен в личные сообщения Discord.', closed: 'Бот не смог написать: кандидата нет на сервере или у него закрыта личка. Ответ он увидит на странице заявки.', error: 'Discord не принял сообщение. Ответ виден кандидату на странице заявки, отправку можно повторить.' };
const SITE = `${location.origin}${location.pathname}`;
const draft = (status, join, site) => (status === 'accepted'
  ? `Здравствуйте! Ваша заявка в клан SPQR принята, добро пожаловать.\n\nЧто дальше:\n1. ${join ? `Зайдите на наш сервер Discord: ${join}` : 'Зайдите на наш сервер Discord.'}\n2. Поставьте основной ник в Discord и в Steam.\n3. Роль рекрута бот выдаст сам в течение минуты. Чат рекрутов откроется в Discord${site ? ` и на сайте: ${SITE}` : '.'}\n\nПервые дни это испытательный срок, потом решаем о гражданстве.`
  : 'Здравствуйте! Спасибо за заявку в клан SPQR. К сожалению, мы приняли решение отказать вам во вступлении. Удачи на вайпах!');

async function deliver(id) {
  try {
    const r = await store.sendReply(id);
    toast(DELIVERY[r], r === 'sent' ? {} : { error: true });
  } catch (e) { fail(e); }
}

// Владелец видит точный текст и может его поправить до отправки
function Decide({ a, status, st, onClose }) {
  const [text, setText] = useState(draft(status, st.pub?.site?.join_url, st.settings?.site_links));
  const who = st.profiles.find((p) => p.id === a.profile_id);
  const member = who && st.discord_members.some((m) => m.id === who.discord_id);
  const yes = status === 'accepted';
  const go = async () => {
    if (!await attempt(() => store.decide(a.id, status, who ? text : ''), yes ? 'Принят и добавлен в игроки' : 'Отказ сохранён')) return;
    if (yes) { store.syncSteam([a.steam_id]).catch(() => {}); store.syncDiscord(true).catch(() => {}); }
    onClose();
    if (who && text.trim()) await deliver(a.id);
  };
  return html`<${Dialog} title=${`${yes ? 'Принять' : 'Отказать'}: ${a.answers.nick}`} onClose=${onClose} wide>
    ${who ? html`<label class="field"><span>Сообщение кандидату</span><textarea rows=${yes ? 9 : 5} maxlength="1800" value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
        <small>Бот отправит его в личные сообщения Discord: ${who.display_name}. Этот же текст появится на странице заявки.</small></label>
        ${!member && html`<p class="notice">Кандидата нет на вашем сервере Discord, поэтому бот, скорее всего, не сможет ему написать. Ответ он увидит на сайте.</p>`}
        ${yes && !st.pub?.site?.join_url && html`<p class="notice">В тексте нет приглашения на сервер. Добавь ссылку в разделе «Главная страница», и она будет подставляться сама.</p>`}`
      : html`<p class="notice">Эта заявка отправлена без входа через Discord, ответ не дойдёт. Свяжись с человеком сам: телефон ${a.answers.phone}, Steam ${a.answers.steam_url}</p>`}
    <div class="actions"><button class="btn" onClick=${onClose}>Отмена</button>
      <${Busy} class=${`btn ${yes ? 'btn-main' : 'btn-danger'}`} onClick=${go}>${yes ? 'Принять' : 'Отказать'}${who && text.trim() ? ' и отправить ответ' : ''}</${Busy}></div>
  </${Dialog}>`;
}

export function Applications({ st }) {
  const [filter, setFilter] = useState('new');
  const [deciding, setDeciding] = useState(null);
  const list = [...st.applications].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const shown = list.filter((a) => !filter || a.status === filter);
  const enemy = (id) => st.blacklist.find((e) => e.steam_id === id || e.accounts.some((a) => a.steam_id === id));
  return html`<div class="block">
    <p class="muted">Заявки видишь только ты, админам они недоступны. Внутри личные данные, поэтому ненужные заявки лучше удалять.</p>
    <div class="filters"><div class="segments" role="group" aria-label="Какие заявки">${[['new', 'Новые'], ['accepted', 'Принятые'], ['declined', 'Отказы'], ['', 'Все']].map(([k, label]) => html`<button key=${k} aria-pressed=${filter === k} onClick=${() => setFilter(k)}>${label} ${list.filter((a) => !k || a.status === k).length}</button>`)}</div></div>
    ${!shown.length ? html`<p class="muted">Здесь пусто.</p>` : shown.map((a) => {
      const bad = enemy(a.steam_id);
      const who = st.profiles.find((p) => p.id === a.profile_id);
      const member = who && st.discord_members.find((m) => m.id === who.discord_id);
      return html`<details class="application panel" key=${a.id} open=${shown.length === 1}><summary><strong>${a.answers.nick}</strong> <span class="muted">${fmtFull(a.created_at)}</span> <span class=${a.status === 'new' ? 'guest' : 'muted'}>${STATUS[a.status]}</span>${bad && html` <span class="gone">Во врагах народа: ${bad.name}</span>`}</summary>
        <dl class="answers">
          <div><dt>Discord</dt><dd>${who ? html`<a href=${`https://discord.com/users/${who.discord_id}`} target="_blank" rel="noopener noreferrer">${member?.nick || who.display_name}</a>, ${member ? 'есть на сервере' : 'на сервере нет'}` : 'Не входил через Discord'}</dd></div>
          ${QUESTIONS.map(([k, label]) => html`<div key=${k}><dt>${label}</dt><dd>${k === 'steam_url' ? html`<a href=${a.answers[k]} target="_blank" rel="noopener noreferrer">${a.answers[k]}</a>`
          : k === 'steam_id' ? html`<button class="steamid" title="Скопировать SteamID" onClick=${() => copy(a.steam_id)}>${a.steam_id}</button>` : a.answers[k]}</dd></div>`)}</dl>
        ${a.reply && html`<div class="sent-reply"><p class="muted">Ответ от ${fmtFull(a.replied_at)}. ${DELIVERY[a.delivery] || 'Сообщение в Discord ещё не отправлено.'}</p><p class="apply-reply">${a.reply}</p>
          ${who && a.delivery !== 'sent' && html`<${Busy} class="btn" onClick=${() => deliver(a.id)}>Отправить ещё раз</${Busy}>`}</div>`}
        <div class="actions"><${Confirm} ask="Удалить" sure="Точно удалить" onYes=${() => attempt(() => store.remove('applications', { id: a.id }), 'Заявка удалена')} />
          ${a.status !== 'declined' && html`<button class="btn" onClick=${() => setDeciding({ a, status: 'declined' })}>Отказать</button>`}
          ${a.status !== 'accepted' && !bad && html`<button class="btn btn-main" onClick=${() => setDeciding({ a, status: 'accepted' })}>Принять</button>`}</div></details>`;
    })}
    <p class="muted">«Принять» добавляет человека в список игроков. Доступ к базе он получит вместе с ролью в Discord или через раздел «Доступ».</p>
    ${deciding && html`<${Decide} ...${deciding} st=${st} onClose=${() => setDeciding(null)} />`}
  </div>`;
}
