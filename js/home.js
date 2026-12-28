import { html, useState } from '../vendor/preact-htm.js';
import { Avatar, Linkify, Wordmark } from './ui.js';
import { fmtDay } from './logic.js';
import { Countdown } from './wipe.js';

// Абзацы и ссылки из обычного текста
export function Text({ children }) {
  return String(children || '').split(/\n{2,}/).filter((p) => p.trim()).map((p) => html`<p><${Linkify} text=${p} /></p>`);
}

const Standard = ({ url }) => {
  const [broken, setBroken] = useState(false);
  return html`<img class="standard" src=${url && !broken ? url : 'img/standard.webp'} alt="Штандарт клана SPQR" loading="lazy" onError=${() => setBroken(true)} />`;
};

export function Home({ st }) {
  const pub = st.pub;
  const inside = st.phase === 'ready';
  const isAdmin = inside && ['owner', 'admin'].includes(st.me.access);
  const site = pub?.site || { tagline: 'Клан в Rust', about: '' };
  const news = pub?.news || [];
  const channels = pub?.channels || [];
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  return html`<div class="home">
    <header class="hero">
      <picture class="hero-art"><source media="(max-width: 820px)" srcset="img/testudo-m.webp" /><img src="img/testudo.webp" alt="" width="2400" height="1060" fetchpriority="high" /></picture>
      <div class="home-top"><${Wordmark} />
        <nav aria-label="Вход">${isAdmin && html`<a class="home-edit" href="#/settings/home">Изменить страницу</a>`}${site.join_url && html`<a href=${site.join_url} ...${out}>Наш Discord</a>`}
          <a class="btn" href="#/players">${inside ? 'База клана' : 'Вход для своих'}</a></nav></div>
      <div class="hero-in">
        <div class="hero-text"><h1>SPQR</h1>
          <p class="hero-line">${site.tagline}</p>
          <div class="hero-actions">
            ${inside ? html`<a class="btn btn-main btn-plate" href="#/players">Открыть базу клана</a>`
              : html`<a class="btn btn-main btn-plate" href="#/apply">Подать заявку</a>`}</div></div>
        <${Countdown} time=${site.wipe_time} />
      </div>
    </header>
    <main class="home-body">
      ${pub?.error && html`<p class="notice">Новости и видео не загрузились. ${pub.error}</p>`}
      <section class="creed"><${Standard} url=${site.banner_url} key=${site.banner_url} />
        ${site.manifest ? html`<div class="creed-text"><h2>Манифест</h2><${Text}>${site.manifest}</${Text}></div>`
          : html`<div class="creed-text"><h2>Сенат и народ Рима</h2><p>SPQR, Senatus Populusque Romanus. Этими четырьмя буквами римляне подписывали монеты и общественные постройки. Теперь под ними играет наш клан.</p></div>`}</section>
      ${site.about && html`<section class="about"><h2>О клане</h2><div><${Text}>${site.about}</${Text}></div></section>`}
      ${!inside && html`<section class="join-steps"><h2>Как вступить</h2><ol>
        <li class="panel"><h3>Заполните анкету</h3><p>Вход через Discord, тринадцать вопросов и правила клана. Ответы увидит только глава.</p></li>
        <li class="panel"><h3>Дождитесь решения</h3><p>Бот пришлёт ответ в личные сообщения Discord. Статус всегда виден на странице заявки.</p></li>
        <li class="panel"><h3>Получите роль</h3><p>С ролью в Discord откроется база клана: штаб, топ игроков и состав.</p></li></ol>
        <a class="btn btn-main btn-plate" href="#/apply">Подать заявку</a></section>`}
      ${news.length > 0 && html`<section class="news"><h2>Новости</h2>
        ${news.slice(0, 12).map((n) => html`<article class="panel" key=${n.id}><time datetime=${n.published_at}>${fmtDay(n.published_at)}</time>
          <div><h3>${n.title}</h3><${Text}>${n.body}</${Text}></div></article>`)}</section>`}
      ${channels.length > 0 && html`<section class="tube"><h2>Наш YouTube</h2>
        ${channels.map((c) => {
          const videos = (pub.videos || []).filter((v) => v.channel_id === c.id).slice(0, 3);
          return html`<div class="channel" key=${c.id}>
            <a class="channel-head" href=${c.url} target="_blank" rel="noopener noreferrer"><${Avatar} src=${c.avatar_url?.replace(/=s\d+-/, '=s88-')} name=${c.title || 'Y'} /><span>${c.title || c.url.split('/').pop()}</span></a>
            ${videos.length > 0 && html`<ul>${videos.map((v) => html`<li key=${v.id}><a href=${`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noopener noreferrer">
              <span class="thumb">${!v.id.startsWith('demo') && html`<img src=${`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" />`}</span>
              <span class="video-title">${v.title}</span><time datetime=${v.published_at}>${fmtDay(v.published_at)}</time></a></li>`)}</ul>`}
          </div>`;
        })}</section>`}
    </main>
    <footer class="home-foot">Сайт клана SPQR. Не связан с Facepunch Studios и Valve.</footer>
  </div>`;
}
