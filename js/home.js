import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { Linkify, Wordmark } from './ui.js';
import { needLinks, isOurs, leftLinks } from './links.js';
import { Video, ChannelHead, Dot, tubeNews, forHome } from './youtube.js';
import { fmtDay } from './logic.js';
import { Countdown } from './wipe.js';
import { HomeChronicle } from './chronicle.js';

// Абзацы и ссылки из обычного текста
export function Text({ children }) {
  return String(children || '').split(/\n{2,}/).filter((p) => p.trim()).map((p) => html`<p class="as-typed"><${Linkify} text=${p} /></p>`);
}

const Standard = ({ url }) => {
  const [broken, setBroken] = useState(false);
  return html`<img class="standard" src=${url && !broken ? url : 'img/standard.webp'} alt="Штандарт клана SPQR" loading="lazy" onError=${() => setBroken(true)} />`;
};

// Фон главной: речь перед кланом. Крутится по кругу без звука, за пределами экрана стоит, чтобы не грузить компьютер
const STILL = 'spqr-still';
function HeroFilm() {
  const film = useRef(null), small = matchMedia('(max-width: 820px)').matches, m = small ? '-m' : '';
  const [still, setStill] = useState(() => { try { const s = localStorage.getItem(STILL); if (s) return s === '1'; } catch { /* решит браузер */ } return matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData === true || /2g|3g/.test(navigator.connection?.effectiveType || ''); });
  // Видео начинаем качать, когда сама страница уже открылась. На медленной сети остаётся картинка
  const [ready, setReady] = useState(document.readyState === 'complete');
  useEffect(() => {
    if (ready) return undefined;
    const on = () => setReady(true);
    addEventListener('load', on, { once: true });
    return () => removeEventListener('load', on);
  }, []);
  useEffect(() => {
    const v = film.current;
    if (!v) return;
    v.muted = true;
    const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); });
    eye.observe(v);
    return () => { eye.disconnect(); v.pause(); };
  }, [still, ready]);
  const flip = () => { try { localStorage.setItem(STILL, still ? '0' : '1'); } catch { /* запомнить негде */ } setStill(!still); };
  return html`<div class="hero-art">${still ? html`<img src=${`img/hero-end${m}.webp`} alt="" />`
      : html`<video ref=${film} key=${ready} poster=${`img/hero-start${m}.webp`} muted loop playsinline preload="auto" disablepictureinpicture tabindex="-1" aria-hidden="true">
        ${ready && !small && html`<source src="img/hero-av1.mp4" type='video/mp4; codecs="av01.0.08M.10"' />`}${ready && html`<source src=${`img/hero${m}.mp4`} type="video/mp4" />`}</video>`}</div>
    <button type="button" class="hero-stop" onClick=${flip} title=${still ? 'Включить видео' : 'Остановить видео'} aria-label=${still ? 'Включить видео на фоне' : 'Остановить видео на фоне'}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d=${still ? 'M4 2.5v11l9-5.5z' : 'M4 3h3v10H4zM9 3h3v10H9z'} fill="currentColor" /></svg></button>`;
}

export function Home({ st }) {
  const pub = st.pub;
  const inside = st.phase === 'ready' || !!st.tier;
  // Вошёл, но ещё не всё привязал: зовём привязать, а не вступать
  const ours = isOurs(st), need = needLinks(st);
  const isAdmin = inside && ['owner', 'admin'].includes(st.me.access);
  const site = pub?.site || { tagline: 'Клан в Rust', about: '' };
  const news = pub?.news || [];
  const channels = pub?.channels || [];
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  return html`<div class="home">
    <header class="hero">
      <${HeroFilm} />
      <div class="home-top"><${Wordmark} />
        <nav aria-label="Вход">${channels.length > 0 && html`<a class="home-tube" href="#/youtube">YouTube<${Dot} n=${tubeNews(st)} /></a>`}${isAdmin && html`<a class="home-edit" href="#/settings/home">Изменить страницу</a>`}${site.join_url && html`<a href=${site.join_url} ...${out}>Наш Discord</a>`}
          <a class="btn" href="#/home">${inside ? 'База клана' : 'Вход для своих'}</a></nav></div>
      <div class="hero-in">
        <div class="hero-text"><h1>SPQR</h1>
          <p class="hero-line">${site.tagline}</p>
          <div class="hero-actions">
            ${inside ? html`<a class="btn btn-main btn-plate" href="#/home">Открыть базу клана</a>`
              : ours || need ? html`<a class="btn btn-main btn-plate" href="#/me">${need ? 'Привязать аккаунты' : 'Мой профиль'}</a>`
              : html`<a class="btn btn-main btn-plate" href="#/apply">Подать заявку</a>`}</div>
          ${!inside && (ours || need) && html`<p class="hero-hint">${ours && need ? `Ты в клане. Чтобы открыть базу, осталось привязать: ${leftLinks(st)}.` : ours ? 'Ты в списке клана, но доступ к базе пока закрыт. Напиши админу.' : html`Уже в клане? Привяжи аккаунты, и база откроется сама. Ещё нет? <a href="#/apply">Подай заявку</a>`}</p>`}</div>
        <${Countdown} time=${site.wipe_time} />
      </div>
    </header>
    <main class="home-body">
      ${pub?.error && html`<p class="notice">Новости и видео не загрузились. ${pub.error}</p>`}
      ${(st.phase === 'ready' || st.tier === 'reserve') && html`<${HomeChronicle} st=${st} />`}
      <section class="creed"><${Standard} url=${site.banner_url} key=${site.banner_url} />
        ${site.manifest ? html`<div class="creed-text"><h2>Манифест</h2><${Text}>${site.manifest}</${Text}></div>`
          : html`<div class="creed-text"><h2>Сенат и народ Рима</h2><p>SPQR, Senatus Populusque Romanus. Этими четырьмя буквами римляне подписывали монеты и общественные постройки. Теперь под ними играет наш клан.</p></div>`}</section>
      ${site.about && html`<section class="about"><h2>О клане</h2><div><${Text}>${site.about}</${Text}></div></section>`}
      ${!inside && !ours && html`<section class="join-steps"><h2>Как вступить</h2><ol>
        <li class="panel"><h3>Заполните анкету</h3><p>Вход на сайт, тринадцать вопросов и правила клана. Ответы увидит только глава.</p></li>
        <li class="panel"><h3>Дождитесь решения</h3><p>Бот пришлёт ответ в личные сообщения Discord. Статус всегда виден на странице заявки.</p></li>
        <li class="panel"><h3>Пройдите испытание</h3><p>Бот выдаст роль рекрута, и откроется чат рекрутов. Сыграйте с нами пару дней: после гражданства откроется вся база клана.</p></li></ol>
        <a class="btn btn-main btn-plate" href="#/apply">Подать заявку</a></section>`}
      ${news.length > 0 && html`<section class="news"><h2>Новости</h2>
        ${news.slice(0, 12).map((n) => html`<article class="panel" key=${n.id}><time datetime=${n.published_at}>${fmtDay(n.published_at)}</time>
          <div><h3>${n.title}</h3><${Text}>${n.body}</${Text}></div></article>`)}</section>`}
      ${channels.length > 0 && html`<section class="tube"><h2>Наш YouTube</h2>
        ${channels.map((c) => {
          const videos = forHome(pub.videos || [], c);
          return html`<div class="channel" key=${c.id}>
            <${ChannelHead} c=${c} />
            ${videos.length > 0 && html`<ul>${videos.map((v) => html`<${Video} key=${v.id} v=${v} />`)}</ul>`}
          </div>`;
        })}<p class="tube-all"><a class="btn" href="#/youtube">Все ролики</a></p></section>`}
    </main>
    <footer class="home-foot">Сайт клана SPQR. Не связан с Facepunch Studios и Valve.<span><a href="#/rules">Правила</a> <a href="#/consent">Согласие на обработку данных</a></span></footer>
  </div>`;
}
