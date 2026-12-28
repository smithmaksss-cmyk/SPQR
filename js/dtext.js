import { html, useState } from '../vendor/preact-htm.js';

/* Разметка сообщений Discord. Текст превращаем в узлы страницы, готовый HTML сюда не попадает */
const CDN = 'https://cdn.discordapp.com';
export const emojiUrl = (id, animated) => `${CDN}/emojis/${id}.${animated ? 'gif' : 'webp'}?size=48`;

const INLINE = new RegExp([
  '\\\\([\\\\*_~`|>#\\-\\[\\]()@<:])', // 1 экранирование
  '(`{1,2})(?!`)([\\s\\S]+?)\\2(?!`)', // 2, 3 код
  '<(a?):(\\w{2,32}):(\\d{15,21})>', // 4, 5, 6 эмодзи сервера
  '<@!?(\\d{15,21})>', // 7 человек
  '<@&(\\d{15,21})>', // 8 роль
  '<#(\\d{15,21})>', // 9 канал
  '<t:(-?\\d{1,12})(?::([tTdDfFR]))?>', // 10, 11 время
  '\\[([^\\[\\]\\n]{1,300})\\]\\(<?(https?:\\/\\/[^\\s<>()]+(?:\\([^\\s<>()]*\\)[^\\s<>()]*)*)>?(?: "[^"\\n]*")?\\)', // 12, 13 ссылка со своим текстом
  '<(https?:\\/\\/[^\\s<>]+)>', // 14
  '(https?:\\/\\/[^\\s<>"]*[^\\s<>"\'.,;:!?)\\]*_~|])', // 15
  '\\*\\*\\*([\\s\\S]+?)\\*\\*\\*', // 16
  '\\*\\*([\\s\\S]+?)\\*\\*(?!\\*)', // 17
  '__([\\s\\S]+?)__(?!_)', // 18
  '\\*(?![\\s*])([\\s\\S]*?[^\\s*])\\*(?!\\*)', // 19
  '_(?!_)([\\s\\S]+?)_(?![\\p{L}\\p{N}_])', // 20
  '~~([\\s\\S]+?)~~', // 21
  '\\|\\|([\\s\\S]+?)\\|\\|', // 22
  '(@everyone|@here)\\b', // 23
].join('|'), 'gu');

const STAMP = {
  t: { hour: '2-digit', minute: '2-digit' }, T: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  d: { day: '2-digit', month: '2-digit', year: 'numeric' }, D: { day: 'numeric', month: 'long', year: 'numeric' },
  f: { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  F: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
};
function stamp(sec, style) {
  const d = new Date(Number(sec) * 1000);
  if (Number.isNaN(+d)) return '';
  if (style !== 'R') return d.toLocaleString('ru-RU', STAMP[style] || STAMP.f);
  const s = Math.round((d - Date.now()) / 1000), rtf = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
  for (const [unit, n] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit);
  return rtf.format(s, 'second');
}

export function Spoiler({ children }) {
  const [open, setOpen] = useState(false);
  return html`<span class=${`dt-spoiler ${open ? 'open' : ''}`} role=${open ? null : 'button'} tabindex=${open ? null : 0} aria-label=${open ? null : 'Скрытый текст, нажми, чтобы открыть'}
    onClick=${(e) => { if (!open) { e.preventDefault(); e.stopPropagation(); setOpen(true); } }} onKeyDown=${(e) => { if (!open && e.key === 'Enter') setOpen(true); }}><span aria-hidden=${!open}>${children}</span></span>`;
}
const Out = ({ href, children }) => html`<a href=${href} title=${href} target="_blank" rel="noopener noreferrer">${children}</a>`;
export const ServerEmoji = ({ id, name, animated, big }) => html`<img class=${`dt-emoji ${big ? 'big' : ''}`} src=${emojiUrl(id, animated)} alt=${`:${name}:`} title=${`:${name}:`} loading="lazy" />`;

function inline(text, ctx, depth = 0) {
  if (depth > 8) return [text];
  const out = [];
  const re = new RegExp(INLINE);
  let at = 0, m;
  while ((m = re.exec(text))) {
    // Подчёркивания внутри слова, как в some_file_name, курсивом не считаем
    if (m[20] && /[\p{L}\p{N}_]$/u.test(text.slice(0, m.index))) { re.lastIndex = m.index + 1; continue; }
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const found = m, more = (x) => inline(x, ctx, depth + 1);
    if (m[1]) out.push(m[1]);
    else if (m[2]) out.push(html`<code>${m[3].replace(/^ (.*) $/s, '$1')}</code>`);
    else if (m[6]) out.push(html`<${ServerEmoji} id=${m[6]} name=${m[5]} animated=${!!m[4]} big=${ctx.big} />`);
    else if (m[7]) {
      const who = ctx.person(m[7]);
      out.push(who.known ? html`<button type="button" class="dt-tag" onClick=${() => ctx.open(found[7])}>@${who.name}</button>` : html`<span class="dt-tag">@${who.name}</span>`);
    } else if (m[8]) { const r = ctx.role(m[8]); out.push(html`<span class="dt-tag" style=${r?.color ? { color: r.color } : null}>@${r?.name || 'роль'}</span>`); }
    else if (m[9]) { const c = ctx.channel(m[9]); out.push(c?.href ? html`<a class="dt-tag" href=${c.href}>#${c.name}</a>` : html`<span class="dt-tag">#канал</span>`); }
    else if (m[10]) out.push(html`<time class="dt-time" title=${stamp(m[10], 'F')}>${stamp(m[10], m[11])}</time>`);
    else if (m[13]) out.push(html`<${Out} href=${m[13]}>${more(m[12])}</${Out}>`);
    else if (m[14] || m[15]) out.push(html`<${Out} href=${m[14] || m[15]}>${m[14] || m[15]}</${Out}>`);
    else if (m[16]) out.push(html`<strong><em>${more(m[16])}</em></strong>`);
    else if (m[17]) out.push(html`<strong>${more(m[17])}</strong>`);
    else if (m[18]) out.push(html`<u>${more(m[18])}</u>`);
    else if (m[19] || m[20]) out.push(html`<em>${more(m[19] || m[20])}</em>`);
    else if (m[21]) out.push(html`<s>${more(m[21])}</s>`);
    else if (m[22]) out.push(html`<${Spoiler}>${more(m[22])}</${Spoiler}>`);
    else if (m[23]) out.push(html`<span class="dt-tag">${m[23]}</span>`);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function lines(text, ctx) {
  const out = [], rows = text.split('\n');
  let plain = [];
  const flush = () => { if (plain.length) out.push(html`<span class="dt-text">${inline(plain.join('\n'), ctx)}</span>`); plain = []; };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let m;
    if (/^>>> /.test(row)) { flush(); out.push(html`<blockquote>${lines([row.slice(4), ...rows.slice(i + 1)].join('\n'), ctx)}</blockquote>`); break; }
    if (/^> /.test(row)) {
      flush();
      const q = [];
      while (i < rows.length && /^>( |$)/.test(rows[i])) q.push(rows[i++].slice(2));
      i--;
      out.push(html`<blockquote>${lines(q.join('\n'), ctx)}</blockquote>`);
    } else if ((m = row.match(/^(#{1,3}) +(\S.*)$/))) { flush(); out.push(html`<span class=${`dt-h dt-h${m[1].length}`} role="heading" aria-level=${m[1].length + 3}>${inline(m[2], ctx)}</span>`); }
    else if ((m = row.match(/^-# +(\S.*)$/))) { flush(); out.push(html`<span class="dt-small">${inline(m[1], ctx)}</span>`); }
    else if ((m = row.match(/^( *)(?:[-*]|(\d{1,4})\.) +(\S.*)$/))) { flush(); out.push(html`<span class=${`dt-li ${m[1].length > 1 ? 'deep' : ''}`}><i>${m[2] ? `${m[2]}.` : '•'}</i><span>${inline(m[3], ctx)}</span></span>`); }
    else plain.push(row);
  }
  flush();
  return out;
}

const ONLY_EMOJI = /^(?:<a?:\w+:\d+>|\p{Extended_Pictographic}(?:\uFE0F|\u200D|\p{EMod}|\p{Extended_Pictographic})*|\p{RI}{2}|\s)+$/u;

export function Rich({ text, ctx }) {
  if (!text) return null;
  const big = ONLY_EMOJI.test(text) && (text.match(/<a?:\w+:\d+>|\p{Extended_Pictographic}/gu) || []).length <= 27;
  const c = big ? { ...ctx, big } : ctx;
  // Нечётные куски: язык и содержимое блока кода
  const bits = text.split(/```(?:([\w+#.-]{1,20})\n)?\n?([\s\S]+?)\n?```\n?/);
  const out = [];
  for (let i = 0; i < bits.length; i += 3) {
    if (bits[i]) out.push(...lines(i + 3 < bits.length ? bits[i].replace(/\n$/, '') : bits[i], c));
    if (i + 2 < bits.length) out.push(html`<pre><code>${bits[i + 2]}</code></pre>`);
  }
  return html`<div class=${`dt ${big ? 'dt-big' : ''}`}>${out}</div>`;
}

// Одна строка без разметки: для ответов и подписей
export const flat = (text, ctx) => String(text || '')
  .replace(/```(?:\w+\n)?([\s\S]+?)```/g, '$1').replace(/<a?:(\w+):\d+>/g, ':$1:')
  .replace(/<@!?(\d+)>/g, (_, id) => `@${ctx.person(id).name}`).replace(/<@&(\d+)>/g, (_, id) => `@${ctx.role(id)?.name || 'роль'}`).replace(/<#\d+>/g, '#канал')
  .replace(/\[([^\]\n]+)\]\(<?https?:[^)\s]+\)/g, '$1').replace(/\|\|[\s\S]+?\|\|/g, '▒▒▒').replace(/\*\*|__|~~|`/g, '').replace(/^(?:>+ |#{1,3} |-# )/gm, '').replace(/\s+/g, ' ').trim();
