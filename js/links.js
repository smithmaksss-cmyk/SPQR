import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, attempt, Busy, Confirm } from './ui.js';

/* Вход и обязательные привязки. Что закрыто, решает база: здесь только подсказки и кнопки */
export const YANDEX = 'custom:yandex';
const ways = (st) => [[YANDEX, 'Яндекс', 'yandex'], ...(st.googleOff ? [] : [['google', 'Google', 'google']])];

// Без Discord профиль ни к чему не привязан, остальное нужно только при новом входе
export const needLinks = (st) => st.phase === 'pending' && !!st.logins && (!st.logins.discord || (st.logins.on && !st.logins.ok));

const link = (provider) => attempt(() => store.linkLogin(provider));
const Ways = ({ st }) => ways(st).filter(([, , k]) => !st.logins[k]).map(([p, label], i) => html`<${Busy} key=${p} class=${`btn ${i ? '' : 'btn-main'}`} onClick=${() => link(p)}>Привязать ${label}</${Busy}>`);

function TelegramLink({ off }) {
  // Вкладку открываем до запроса, иначе браузер примет её за рекламу
  const go = () => {
    const tab = open('about:blank', '_blank');
    return attempt(async () => {
      try {
        const [me, code] = [await store.tgMe(), await store.tgCode()];
        const url = `https://t.me/${me.bot}?start=${code}`;
        if (tab) { tab.opener = null; tab.location.replace(url); } else location.href = url;
      } catch (e) { tab?.close(); throw e; }
    });
  };
  return html`<${Busy} class="btn btn-main" disabled=${off} onClick=${go}>Привязать Telegram</${Busy}>`;
}

export function LinksPanel({ st, lead }) {
  const l = st.logins;
  useEffect(() => {
    store.loadProviders();
    // Из Telegram человек возвращается на эту вкладку: сразу показываем результат
    const back = () => store.enter(true);
    addEventListener('focus', back);
    return () => removeEventListener('focus', back);
  }, []);
  const all = [
    ['Вход', l.yandex || l.google, `${l.yandex && l.google ? 'Яндекс и Google' : l.google ? 'Google' : 'Яндекс'}`, 'Теперь на сайт входят через Яндекс, а из других стран ещё и через Google. Профиль останется прежним.', html`<${Ways} st=${st} />`],
    ['Discord', l.discord, 'Привязан', 'По нему сайт узнаёт твою роль в клане. Пароль вводится на странице Discord.', html`<${Busy} class="btn btn-main" onClick=${() => link('discord')}>Привязать Discord</${Busy}>`],
    ['Steam', l.steam, 'Привязан', 'Отсюда берутся часы и статистика. Пароль вводится на странице Steam.', html`<${Busy} class="btn btn-main" disabled=${!l.discord} onClick=${() => attempt(async () => store.linkSteam())}>Привязать Steam</${Busy}>`],
    ['Telegram', l.telegram, 'Привязан', 'Сюда приходят сборы и новости. Откроется бот, нажми в нём «Старт» и вернись сюда.', html`<${TelegramLink} off=${!l.discord} />`],
  ];
  const list = l.on ? all : all.slice(1, 2), left = list.filter(([, ok]) => !ok).length;
  return html`<section class="panel links"><h2>${left > 1 ? 'Осталось привязать аккаунты' : 'Остался один шаг'}</h2>
    <p class="muted">${lead || (l.waits ? 'Доступ к базе у тебя есть, он откроется сразу после привязки.' : 'После этого база откроется сама, если у тебя есть роль клана.')} Пока работают YouTube, тикеты и профиль.</p>
    ${st.linkError && html`<p class="notice">${st.linkError}</p>`}
    <ol>${list.map(([name, ok, done, why, act], i) => html`<li key=${name} class=${ok ? 'done' : ''}><span class="link-no" aria-hidden="true">${ok ? '✓' : i + 1}</span>
      <div><h3>${name}</h3><p>${ok ? done : why}</p></div>${!ok && html`<div class="links-act">${act}</div>`}</li>`)}</ol></section>`;
}

/* Профиль: чем человек входит */
export function MyLogins({ st }) {
  useEffect(() => { store.loadProviders(); }, []);
  const l = st.logins;
  if (!l || !(l.on || st.me?.access === 'owner')) return null;
  return html`<section class="panel"><h2>Вход на сайт</h2>
    ${st.linkError && html`<p class="notice">${st.linkError}</p>`}
    <dl class="facts">${ways(st).map(([p, label, k]) => html`<div key=${p}><dt>${label}</dt><dd>${l[k] ? 'Привязан' : 'Не привязан'}</dd></div>`)}</dl>
    ${ways(st).some(([, , k]) => !l[k]) && html`<div class="links-act"><${Ways} st=${st} /></div>`}
    <p class="muted">${l.on ? 'Войти можно любым привязанным способом. Лучше привязать оба: потеряешь один аккаунт, войдёшь вторым.' : 'Новый вход пока выключен для всех. Привяжи Яндекс здесь, проверь, что вход работает, и включи его в настройках доступа.'}</p></section>`;
}

/* Настройки доступа: переключатель нового входа. Видит только владелец */
export function NewLogin({ st }) {
  const on = st.logins?.on === true, ready = st.logins?.yandex;
  return html`<section class="panel new-login"><div><h2>Вход через Яндекс и Google</h2>
      <p class="muted">${on ? 'Включён. На сайт входят через Яндекс, а из других стран ещё и через Google. Пока не привязаны Discord, Steam и Telegram, открыты только YouTube, тикеты и профиль.'
      : 'Выключен, все входят через Discord. Когда включишь, для доступа к базе понадобятся Яндекс или Google, Discord, Steam и Telegram. У кого чего-то нет, видно в списке ниже. Тебя это не закроет.'}</p>
      ${!on && !ready && html`<p class="notice">Сначала привяжи Яндекс <a href="#/me">в своём профиле</a>: так проверим, что вход работает.</p>`}</div>
    <${Confirm} cls="" ask=${on ? 'Выключить' : 'Включить'} sure=${on ? 'Точно выключить' : 'Точно включить'} disabled=${!on && !ready} onYes=${() => attempt(() => store.setNewLogin(!on), on ? 'Новый вход выключен' : 'Новый вход включён')} /></section>`;
}

const MISS = { login: 'Яндекс или Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
export function useMissing(st) {
  const [miss, setMiss] = useState({});
  useEffect(() => { store.linksBoard().then(setMiss, () => {}); }, [st.profiles, st.logins]);
  return (id) => (miss[id] || []).map((k) => MISS[k]).join(', ');
}
