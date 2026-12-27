import { html } from '../vendor/preact-htm.js';
import { store, attempt, Busy, Avatar } from './ui.js';
import { fmtDay } from './logic.js';
import { Countdown } from './wipe.js';

// Абзацы и ссылки из обычного текста
export function Text({ children }) {
  return String(children || '').split(/\n{2,}/).filter((p) => p.trim()).map((p) => html`<p>${p.split(/(https:\/\/[^\s<>"]+)/).map((bit, i) => (i % 2
    ? html`<a href=${bit} target="_blank" rel="noopener noreferrer">${bit.replace('https://', '')}</a>` : bit))}</p>`);
}

export function Home({ st }) {
  const pub = st.pub;
  const inside = st.phase === 'ready';
  const isAdmin = inside && ['owner', 'admin'].includes(st.me.access);
  const site = pub?.site || { tagline: 'Клан в Rust', about: '' };
  const news = pub?.news || [];
  const channels = pub?.channels || [];
  const join = site.join_url
    ? html`<a class="btn btn-main btn-big" href=${site.join_url} target="_blank" rel="noopener noreferrer">Вступить в клан</a>`
    : html`<${Busy} class="btn btn-main btn-big" onClick=${() => attempt(() => store.signIn())}>Вступить в клан</${Busy}>`;
  return html`<div class="home">
    <header class="hero">
      <div class="hero-in">
        <h1>SPQR</h1>
        <p class="hero-line">${site.tagline}</p>
        <div class="hero-actions">
          ${!inside && join}
          <a class=${`btn btn-big ${inside ? 'btn-main' : 'btn-onred'}`} href="#/players">${inside ? 'Открыть базу клана' : 'Вход для своих'}</a>
          ${inside && site.join_url && html`<a class="btn btn-big btn-onred" href=${site.join_url} target="_blank" rel="noopener noreferrer">Вступить в клан</a>`}
        </div>
      </div>
      <div class="meander" aria-hidden="true"></div>
    </header>
    <main class="home-body">
      ${isAdmin && html`<p class="home-edit"><a href="#/settings/home">Изменить главную страницу</a></p>`}
      ${pub?.error && html`<p class="notice">Новости и видео не загрузились. ${pub.error}</p>`}
      <${Countdown} time=${site.wipe_time} />
      ${site.about && html`<section class="about"><${Text}>${site.about}</${Text}></section>`}
      ${news.length > 0 && html`<section class="news"><h2>Новости</h2>
        ${news.slice(0, 12).map((n) => html`<article key=${n.id}><time datetime=${n.published_at}>${fmtDay(n.published_at)}</time>
          <div><h3>${n.title}</h3><${Text}>${n.body}</${Text}></div></article>`)}</section>`}
      ${channels.length > 0 && html`<section class="tube"><h2>Наш YouTube</h2>
        ${channels.map((c) => {
          const videos = (pub.videos || []).filter((v) => v.channel_id === c.id).slice(0, 3);
          return html`<div class="channel" key=${c.id}>
            <a class="channel-head" href=${c.url} target="_blank" rel="noopener noreferrer"><${Avatar} src=${c.avatar_url} name=${c.title || 'Y'} /><span>${c.title || c.url.split('/').pop()}</span></a>
            ${videos.length > 0 && html`<ul>${videos.map((v) => html`<li key=${v.id}><a href=${`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noopener noreferrer">
              <span class="thumb">${!v.id.startsWith('demo') && html`<img src=${`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" />`}</span>
              <span class="video-title">${v.title}</span><time datetime=${v.published_at}>${fmtDay(v.published_at)}</time></a></li>`)}</ul>`}
          </div>`;
        })}</section>`}
    </main>
    <footer class="home-foot">Сайт клана SPQR. Не связан с Facepunch Studios и Valve.</footer>
  </div>`;
}
