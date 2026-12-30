import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, Busy, Confirm, Wordmark, copy, ic } from './ui.js';

/* Вход и обязательные привязки. Что закрыто, решает база: здесь только подсказки и кнопки */
// Без Discord профиль ни к чему не привязан, остальное нужно только при новом входе
export const needLinks = (st) => st.phase === 'pending' && !!st.logins && (!st.logins.discord || (st.logins.on && !st.logins.ok));

// Google обязателен всем, кроме владельца: без него открыты только документы и тикеты
export const noGoogle = (st) => ['pending', 'ready'].includes(st.phase) && !!st.logins?.on && !st.logins.google && st.me?.access !== 'owner';

// Сайт узнал своего: есть роль клана или он в составе. Таким заявку не предлагаем
export const isOurs = (st) => ['pending', 'ready'].includes(st.phase) && !!st.logins?.clan;
export const leftLinks = (st) => { const l = st.logins; return [['Google', !l.on || l.google], ['Discord', l.discord], ['Steam', !l.on || l.steam], ['Telegram', !l.on || l.telegram || l.no_telegram]].filter(([, ok]) => !ok).map(([n]) => n).join(', '); };

const link = (provider) => attempt(() => store.linkLogin(provider));
const LinkGoogle = ({ st }) => (st.googleOff ? html`<p class="muted">Вход через Google ещё не подключён в Supabase.</p>` : html`<${Busy} class="btn btn-main" onClick=${() => link('google')}>Привязать Google</${Busy}>`);

/* Экран вместо сайта: пока нет Google, дальше не пускаем */
export function GoogleGate({ st }) {
  useEffect(() => { store.loadProviders(); }, []);
  return html`<main class="gate"><div class="gate-panel panel google-gate"><${Wordmark} /><h1>Привяжи Google</h1>
    <p>${st.me?.display_name || 'Привет'}, на сайт теперь входят через Google. Привяжи его, чтобы продолжить: пока разделы закрыты.</p>
    ${st.linkError && html`<p class="notice">${st.linkError}</p>`}
    ${st.googleOff ? html`<p class="muted">Вход через Google ещё не подключён в Supabase.</p>` : html`<${Busy} class="btn btn-main btn-big" onClick=${() => link('google')}>Привязать Google</${Busy}>`}
    <p class="muted">Твой профиль, роль и статистика останутся. Google передаст сайту имя, аватар и почту, пароль вводится на его странице.</p>
    <p class="gate-foot"><a class="act" href="#/tickets">${ic('tickets')}Не получается, написать админам</a><button type="button" class="act" onClick=${() => store.signOut()}>${ic('out')}Выйти</button></p></div></main>`;
}

/* Привязка Telegram. Обычно хватает кнопки, но «Старт» доходит до бота не у всех: на этот случай даём ту же команду текстом */
export async function openBot() {
  // Вкладку открываем до запроса, иначе браузер примет её за рекламу
  const tab = open('about:blank', '_blank');
  try {
    const [me, code] = [await store.tgMe(), await store.tgCode()];
    const url = `https://t.me/${me.bot}?start=${code}`;
    if (tab) { tab.opener = null; tab.location.replace(url); } else location.href = url;
    return { bot: me.bot, code };
  } catch (e) { tab?.close(); throw e; }
}
export const BotHelp = ({ bot, code }) => html`<div class="bot-help"><p><b>Нажал «Старт», а бот молчит?</b> Отправь эту команду боту @${bot} обычным сообщением. Она действует 20 минут.</p>
  <code>/start ${code}</code>
  <div class="actions"><button type="button" class="btn" onClick=${() => copy(`/start ${code}`, 'Команда скопирована')}>Скопировать команду</button><a class="btn btn-quiet" href=${`tg://resolve?domain=${bot}&start=${code}`}>Открыть в приложении</a></div>
  <p class="muted">Если рядом с сообщением висят часики, Telegram не может его отправить, дело в связи. Попробуй с телефона или через другой интернет. Не выходит совсем, попроси админа клана привязать тебя вручную.</p></div>`;

export function LinksPanel({ st, lead }) {
  const l = st.logins;
  const [tg, setTg] = useState(null);
  useEffect(() => {
    store.loadProviders();
    // Из Telegram человек возвращается на эту вкладку: сразу показываем результат
    const back = () => store.enter(true);
    addEventListener('focus', back);
    return () => removeEventListener('focus', back);
  }, []);
  const all = [
    ['Google', l.google, 'Привязан', 'Теперь на сайт входят через него. Профиль останется прежним.', html`<${LinkGoogle} st=${st} />`],
    ['Discord', l.discord, 'Привязан', 'По нему сайт узнаёт твою роль в клане. Пароль вводится на странице Discord.', html`<${Busy} class="btn btn-main" onClick=${() => link('discord')}>Привязать Discord</${Busy}>`],
    ['Steam', l.steam, 'Привязан', 'Отсюда берутся часы и статистика. Пароль вводится на странице Steam.', html`<${Busy} class="btn btn-main" disabled=${!l.discord} onClick=${() => attempt(async () => store.linkSteam())}>Привязать Steam</${Busy}>`],
    ['Telegram', l.telegram || l.no_telegram, l.telegram ? 'Привязан' : 'Не нужен: владелец пустил тебя без него', 'Сюда приходят сборы и новости. Откроется бот, нажми в нём «Старт» и вернись сюда.', html`<${Busy} class="btn btn-main" disabled=${!l.discord} onClick=${() => attempt(async () => setTg(await openBot()))}>Привязать Telegram</${Busy}>`, tg && html`<${BotHelp} ...${tg} />`],
  ];
  const list = l.on ? all : all.slice(1, 2), left = list.filter(([, ok]) => !ok).length;
  return html`<section class="panel links"><h2>${left > 1 ? 'Осталось привязать аккаунты' : 'Остался один шаг'}</h2>
    <p class="muted">${l.clan ? 'Ты уже в клане, заявка не нужна. Привяжи оставшееся, и доступ откроется сам.' : lead || 'Уже в клане? Привяжи аккаунты: сайт узнает тебя по роли в Discord, и база откроется сама.'} Пока работают YouTube, тикеты и профиль.</p>
    ${st.linkError && html`<p class="notice">${st.linkError}</p>`}
    <ol>${list.map(([name, ok, done, why, act, more], i) => html`<li key=${name} class=${ok ? 'done' : ''}><span class="link-no" aria-hidden="true">${ok ? '✓' : i + 1}</span>
      <div><h3>${name}</h3><p>${ok ? done : why}</p></div>${!ok && html`<div class="links-act">${act}</div>`}${!ok && more}</li>`)}</ol></section>`;
}

/* Профиль: чем человек входит */
export function MyLogins({ st }) {
  useEffect(() => { store.loadProviders(); }, []);
  const l = st.logins;
  if (!l || !(l.on || st.me?.access === 'owner')) return null;
  return html`<section class="panel"><h2>Вход на сайт</h2>
    ${st.linkError && html`<p class="notice">${st.linkError}</p>`}
    <dl class="facts"><div><dt>Google</dt><dd>${l.google ? 'Привязан' : 'Не привязан'}</dd></div></dl>
    ${!l.google && html`<div class="links-act"><${LinkGoogle} st=${st} /></div>`}
    <p class="muted">${l.on ? 'Потеряешь доступ к Google, войдёшь через привязанный Discord.' : 'Новый вход пока выключен для всех. Привяжи Google здесь, проверь, что вход работает, и включи его в настройках доступа.'}</p></section>`;
}

/* Настройки доступа: переключатель нового входа. Видит только владелец */
export function NewLogin({ st }) {
  const on = st.logins?.on === true, ready = st.logins?.google;
  return html`<section class="panel new-login"><div><h2>Вход через Google</h2>
      <p class="muted">${on ? 'Обязателен для всех. Без Google человек видит только экран с кнопкой привязки, а новый профиль через один Discord не создаётся. Без Discord, Steam и Telegram открыты YouTube, тикеты и профиль. Если у кого-то не работает Telegram, его можно пустить без него кнопкой в списке ниже.'
      : 'Выключен, все входят через Discord. Когда включишь, для доступа к базе понадобятся Google, Discord, Steam и Telegram. У кого чего-то нет, видно в списке ниже. Тебя это не закроет.'}</p>
      ${!on && !ready && html`<p class="notice">Сначала привяжи Google <a href="#/me">в своём профиле</a>: так проверим, что вход работает.</p>`}</div>
    <${Confirm} cls="" ask=${on ? 'Выключить' : 'Включить'} sure=${on ? 'Точно выключить' : 'Точно включить'} disabled=${!on && !ready} onYes=${() => attempt(() => store.setNewLogin(!on), on ? 'Новый вход выключен' : 'Новый вход включён')} /></section>`;
}

const MISS = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
export function useMissing(st) {
  const [miss, setMiss] = useState({});
  const load = () => store.linksBoard().then(setMiss, () => {});
  useEffect(() => { load(); }, [st.profiles, st.logins]);
  return { load, of: (id) => miss[id] || [], names: (id) => (miss[id] || []).map((k) => MISS[k]).filter(Boolean).join(', ') };
}
