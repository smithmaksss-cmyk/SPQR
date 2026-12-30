import { html, useEffect, useMemo, useState } from '../vendor/preact-htm.js';
import { store, Avatar, PageHead, Linkify, ic } from './ui.js';
import { fmt, fmtDay, plural } from './logic.js';

const out = { target: '_blank', rel: 'noopener noreferrer' };
const face = (c, size = 88) => c.avatar_url?.replace(/=s\d+-/, `=s${size}-`);
export const channelName = (c) => c.title || c.url.split('/').pop();
const handle = (c) => c.url.match(/@[^/]+$/)?.[0] && decodeURIComponent(c.url.match(/@[^/]+$/)[0]);
const kindOf = (v) => (v.kind === 'short' ? 'short' : 'video');

/* Новое для этого человека. Считаем от минуты, когда ролик заметил сайт; старые ролики только что добавленного канала новыми не считаем */
const born = (v) => (v.added_at && new Date(v.added_at) - new Date(v.published_at) < 3 * 864e5 ? v.added_at : v.published_at);
const after = (v, mark) => new Date(born(v)) > new Date(mark);
const isNew = (st, v) => after(v, st.seen[`${v.channel_id}:${kindOf(v)}`] || st.seen.base);
export const missed = (st, id, kind) => (st.pub?.videos || []).filter((v) => v.channel_id === id && (!kind || kindOf(v) === kind) && isNew(st, v)).length;
// Кружок в меню: что вышло с прошлого захода на вкладку
export const tubeNews = (st) => (st.pub?.videos || []).filter((v) => after(v, st.seen.open || st.seen.base) && isNew(st, v)).length;
export const Dot = ({ n }) => (n > 0 ? html`<span class="badge" title=${`${plural(n, 'Новый ролик', 'Новых ролика', 'Новых роликов')}: ${n}`}>${n > 99 ? '99+' : n}</span>` : null);

export function Video({ v, by, fresh }) {
  const short = v.kind === 'short';
  // У Shorts берём вертикальную обложку, если её нет, вырезаем середину обычной.
  // Вместо ненайденной обложки YouTube присылает серую картинку шириной 120, это не ошибка загрузки
  const [step, setStep] = useState(0);
  const files = short ? ['oardefault', 'hq720', 'mqdefault'] : ['mqdefault'];
  const src = `https://i.ytimg.com/vi/${v.id}/${files[step]}.jpg`;
  const next = () => { if (step < files.length - 1) setStep(step + 1); };
  return html`<li><a href=${short ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`} ...${out}>
    <span class=${`thumb ${short ? 'thumb-short' : ''}`}>${!v.id.startsWith('demo') && html`<img key=${src} src=${src} alt="" loading="lazy" onError=${next} onLoad=${(e) => { if (e.currentTarget.naturalWidth <= 120) next(); }} />`}
      ${fresh && html`<b class="thumb-new">Новое</b>`}${v.kind === 'live' && html`<b class="thumb-live">Стрим</b>`}</span>
    <span class="video-title">${v.title}</span>${by && html`<span class="video-by">${channelName(by)}</span>`}
    <span class="video-meta"><time datetime=${v.published_at}>${fmtDay(v.published_at)}</time>${v.views > 0 && html`<span>${fmt(v.views)} ${plural(v.views, 'просмотр', 'просмотра', 'просмотров')}</span>`}</span></a></li>`;
}

export const ChannelHead = ({ c }) => html`<a class="channel-head" href=${`#/youtube/${c.id}`}><${Avatar} src=${face(c)} name=${c.title || 'Y'} /><span>${channelName(c)}</span></a>`;
// Для главной: три последних длинных ролика, а если таких нет, три последних Shorts
export const forHome = (videos, c) => { const all = videos.filter((v) => v.channel_id === c.id), long = all.filter((v) => v.kind !== 'short'); return (long.length ? long : all).slice(0, 3); };

const Stats = ({ c }) => (c.subscribers || c.views || c.joined ? html`<dl class="tube-stats">
  ${c.subscribers && html`<div><dt>Подписчики</dt><dd>${c.subscribers}</dd></div>`}
  ${c.views && html`<div><dt>Просмотры</dt><dd>${fmt(c.views)}</dd></div>`}
  ${c.joined && html`<div><dt>Канал создан</dt><dd>${c.joined}</dd></div>`}</dl>` : null);

function Overview({ st, channels, videos }) {
  const of = new Map(channels.map((c) => [c.id, c]));
  // Не больше трёх с канала, иначе самый частый автор вытеснит остальных
  const got = {};
  const long = videos.filter((v) => v.kind !== 'short' && (got[v.channel_id] = (got[v.channel_id] || 0) + 1) <= 3).slice(0, 12);
  return html`<ul class="tube-cards">${channels.map((c) => {
      const n = missed(st, c.id), last = videos.find((v) => v.channel_id === c.id);
      return html`<li key=${c.id}><a class="panel tube-card" href=${`#/youtube/${c.id}`}>
        <${Avatar} src=${face(c, 176)} name=${c.title || 'Y'} />
        <div class="tube-card-text"><h2>${channelName(c)}<${Dot} n=${n} /></h2>${handle(c) && html`<p class="muted">${handle(c)}</p>`}</div>
        <${Stats} c=${c} />
        ${c.description && html`<p class="tube-about">${c.description}</p>`}
        ${last && html`<p class="tube-last muted">${n > 0 ? `${n} ${plural(n, 'новый ролик', 'новых ролика', 'новых роликов')}` : 'Последний ролик'}, ${fmtDay(last.published_at)}</p>`}</a></li>`;
    })}</ul>
    ${long.length > 0 && html`<h2 class="tube-title">Свежие видео</h2><div class="tube tube-page"><ul>${long.map((v) => html`<${Video} key=${v.id} v=${v} by=${of.get(v.channel_id)} fresh=${isNew(st, v)} />`)}</ul></div>`}`;
}

function Channel({ st, c, kind, videos }) {
  const list = videos.filter((v) => v.channel_id === c.id && kindOf(v) === kind);
  // Отметки «Новое» оставляем до ухода с вкладки, а счётчик гасим сразу
  const fresh = useMemo(() => new Set(list.filter((v) => isNew(st, v)).map((v) => v.id)), []);
  const key = `${c.id}:${kind}`;
  const left = missed(st, c.id, kind);
  useEffect(() => { if (left || !st.seen[key]) store.markSeen([key]); }, [left]);
  const [all, setAll] = useState(false);
  const long = (c.description || '').length > 260 || (c.description || '').split('\n').length > 4;
  const tab = (k, label) => html`<a href=${`#/youtube/${c.id}${k === 'short' ? '/shorts' : ''}`} aria-current=${k === kind ? 'page' : null}>${label}${k !== kind && html`<${Dot} n=${missed(st, c.id, k)} />`}${k === kind && html`<i class="line subline"></i>`}</a>`;
  return html`<div>
    <section class="panel tube-sum"><${Avatar} src=${face(c, 240)} name=${c.title || 'Y'} />
      <div class="tube-sum-text"><h2>${channelName(c)}</h2>${handle(c) && html`<p class="muted">${handle(c)}</p>`}<${Stats} c=${c} />
        ${c.description && html`<p class=${`tube-about ${all ? 'all' : ''}`}><${Linkify} text=${c.description} /></p>${long && html`<button class="act" onClick=${() => setAll(!all)}>${ic('down')}${all ? 'Свернуть' : 'Показать полностью'}</button>`}`}</div>
      <a class="btn btn-main" href=${c.url} ...${out}>Открыть на YouTube</a></section>
    <nav class="subnav tube-kinds" aria-label="Ролики канала">${tab('video', 'Видео')}${tab('short', 'Shorts')}</nav>
    ${list.length ? html`<div class=${`tube tube-page ${kind === 'short' ? 'tube-shorts' : ''}`}><ul>${list.map((v) => html`<${Video} key=${v.id} v=${v} fresh=${fresh.has(v.id)} />`)}</ul></div>`
      : html`<div class="empty"><p>${kind === 'short' ? 'На этом канале нет Shorts.' : 'Длинных роликов на этом канале нет.'}</p></div>`}</div>`;
}

/* Каналы клана. Страница открыта и без входа */
export function YoutubePage({ st, sub, third }) {
  const channels = st.pub?.channels || [];
  const videos = useMemo(() => [...(st.pub?.videos || [])].sort((a, b) => b.published_at.localeCompare(a.published_at)), [st.pub]);
  const current = channels.find((c) => c.id === sub), kind = third === 'shorts' ? 'short' : 'video';
  const news = tubeNews(st);
  useEffect(() => { if (news || !st.seen.open) store.markSeen(['open']); }, [news]);
  return html`<section class="youtube">
    <${PageHead} title="YouTube" lead="Каналы клана. Новые ролики появляются здесь сами." />
    ${!st.pub ? html`<p class="muted">Загрузка…</p>` : !channels.length ? html`<div class="empty"><p>Каналы ещё не добавлены.</p></div>` : html`<div>
      <nav class="tube-pick" aria-label="Каналы"><a href="#/youtube" aria-current=${current ? null : 'page'}>Все каналы</a>
        ${channels.map((c) => html`<a key=${c.id} href=${`#/youtube/${c.id}`} aria-current=${current?.id === c.id ? 'page' : null}><${Avatar} src=${face(c)} name=${c.title || 'Y'} />${channelName(c)}<${Dot} n=${missed(st, c.id)} /></a>`)}</nav>
      ${current ? html`<${Channel} key=${`${current.id}${kind}`} st=${st} c=${current} kind=${kind} videos=${videos} />` : html`<${Overview} st=${st} channels=${channels} videos=${videos} />`}</div>`}
  </section>`;
}
