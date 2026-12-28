import { html, useState } from '../vendor/preact-htm.js';
import { Avatar, PageHead } from './ui.js';
import { fmtDay } from './logic.js';

const out = { target: '_blank', rel: 'noopener noreferrer' };
const face = (c) => c.avatar_url?.replace(/=s\d+-/, '=s88-');
export const channelName = (c) => c.title || c.url.split('/').pop();

export const Video = ({ v, by }) => html`<li><a href=${`https://www.youtube.com/watch?v=${v.id}`} ...${out}>
  <span class="thumb">${!v.id.startsWith('demo') && html`<img src=${`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" />`}</span>
  <span class="video-title">${v.title}</span>${by && html`<span class="video-by">${channelName(by)}</span>`}<time datetime=${v.published_at}>${fmtDay(v.published_at)}</time></a></li>`;

export const ChannelHead = ({ c }) => html`<a class="channel-head" href=${c.url} ...${out}><${Avatar} src=${face(c)} name=${c.title || 'Y'} /><span>${channelName(c)}</span></a>`;

const FRESH = 12;
/* Все каналы клана. Страница открыта и без входа */
export function YoutubePage({ st }) {
  const [pick, setPick] = useState('');
  const channels = st.pub?.channels || [], videos = st.pub?.videos || [];
  const of = new Map(channels.map((c) => [c.id, c]));
  const current = of.get(pick);
  const list = current ? videos.filter((v) => v.channel_id === pick) : [...videos].sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, FRESH);
  return html`<section class="youtube">
    <${PageHead} title="YouTube" lead="Каналы клана. Новые ролики появляются здесь сами.">${current && html`<a class="btn btn-main" href=${current.url} ...${out}>Открыть канал</a>`}</${PageHead}>
    ${!st.pub ? html`<p class="muted">Загрузка…</p>` : !channels.length ? html`<div class="empty"><p>Каналы ещё не добавлены.</p></div>` : html`<div>
      <div class="tube-pick" role="group" aria-label="Канал"><button aria-pressed=${!current} onClick=${() => setPick('')}>Свежее</button>
        ${channels.map((c) => html`<button key=${c.id} aria-pressed=${pick === c.id} onClick=${() => setPick(c.id)}><${Avatar} src=${face(c)} name=${c.title || 'Y'} />${channelName(c)}</button>`)}</div>
      ${list.length ? html`<div class="tube tube-page" key=${pick}><ul>${list.map((v) => html`<${Video} key=${v.id} v=${v} by=${!current && of.get(v.channel_id)} />`)}</ul></div>` : html`<p class="muted">Роликов пока нет.</p>`}</div>`}
  </section>`;
}
