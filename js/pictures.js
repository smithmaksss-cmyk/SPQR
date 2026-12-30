import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { store, toast, Cross, ic } from './ui.js';

const SIDE = 2560;
const TYPES = /^image\/(png|jpe?g|webp|gif|avif|bmp)$/;
const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

const toBlob = (canvas, type, q) => new Promise((ok) => { canvas.toBlob(ok, type, q); });

// Сжимаем прямо в браузере. Заодно из фото пропадают координаты и прочие скрытые данные
// jpeg: для писем в Telegram и Discord, его понимают все
export async function shrink(file, jpeg) {
  if (file.type === 'image/gif' && !jpeg) {
    if (file.size > 8 * 1024 * 1024) throw new Error('GIF тяжелее 8 МБ не загрузить');
    return { blob: file, ext: 'gif' };
  }
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error(`Браузер не смог открыть «${file.name}»`); }
  const k = Math.min(1, (jpeg ? 1600 : SIDE) / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * k));
  canvas.height = Math.max(1, Math.round(bmp.height * k));
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  let blob = jpeg ? null : await toBlob(canvas, 'image/webp', 0.84);
  // Safari не умеет сохранять WebP и молча отдаёт PNG
  if (blob?.type !== 'image/webp') {
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = '#1d2027';
    g.fillRect(0, 0, canvas.width, canvas.height);
    blob = await toBlob(canvas, 'image/jpeg', jpeg ? 0.82 : 0.86);
  }
  if (!blob) throw new Error(`Не удалось сжать «${file.name}»`);
  return { blob, ext: EXT[blob.type] || 'jpg' };
}

/* Набор картинок до отправки: выбор файла, вставка из буфера, перетаскивание */
export function usePictures(max, jpeg) {
  const [list, setList] = useState([]);
  const now = useRef(list);
  now.current = list;
  useEffect(() => () => now.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  const add = async (files) => {
    const good = [...files].filter((f) => TYPES.test(f.type));
    if (!good.length) { if (files.length) toast('Можно добавить только картинки', { error: true }); return; }
    const room = max - now.current.length;
    if (good.length > room) toast(`Не больше ${max} картинок`, { error: true });
    for (const f of good.slice(0, Math.max(0, room))) {
      try {
        const { blob, ext } = await shrink(f, jpeg);
        setList((l) => (l.length >= max ? l : [...l, { id: crypto.randomUUID(), blob, ext, url: URL.createObjectURL(blob) }]));
      } catch (e) { toast(e.message, { error: true }); }
    }
  };
  return {
    list, add, max,
    drop: (id) => setList((l) => l.filter((p) => { if (p.id === id) URL.revokeObjectURL(p.url); return p.id !== id; })),
    // Отправка забирает картинки себе, поэтому адреса здесь не отзываем
    take: () => { setList([]); return now.current; },
    put: (back) => setList(back),
    clear: () => setList((l) => { l.forEach((p) => URL.revokeObjectURL(p.url)); return []; }),
    onPaste: (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); add(files); }
    },
    onDrop: (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); add(e.dataTransfer.files); } },
    onDragOver: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); },
  };
}

export const PicIcon = ({ size = 22 }) => html`<svg class="icon" viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5h17v14h-17zM3.5 16l5-5 4.500 4.500 2.500-2.500 5 5M15.500 9.500h.01" /></svg>`;

export function PickButton({ pics, label = 'Добавить картинку', text, cls = 'icon-btn' }) {
  const input = useRef();
  return html`<button type="button" class=${cls} title=${label} aria-label=${label} disabled=${pics.list.length >= pics.max} onClick=${() => input.current.click()}><${PicIcon} />${text}</button>
    <input class="file-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple tabindex="-1" aria-hidden="true" ref=${input} onChange=${(e) => { pics.add([...e.target.files]); e.target.value = ''; }} />`;
}

export const Picked = ({ pics }) => (pics.list.length ? html`<ul class="picked">${pics.list.map((p) => html`<li key=${p.id}><img src=${p.url} alt="Картинка к отправке" />
  <button type="button" class="picked-x" title="Убрать" aria-label="Убрать картинку" onClick=${() => pics.drop(p.id)}><${Cross} /></button></li>`)}</ul>` : null);

/* Просмотр во весь экран */
export function Lightbox({ items, start = 0, onClose }) {
  const ref = useRef();
  const [i, setI] = useState(start);
  const many = items.length > 1;
  const go = (d) => setI((n) => (n + d + items.length) % items.length);
  useEffect(() => { ref.current.showModal(); }, []);
  const it = items[i];
  return html`<dialog class="lightbox" ref=${ref} aria-label="Просмотр картинки" onCancel=${(e) => { e.preventDefault(); onClose(); }}
      onKeyDown=${(e) => { if (many && e.key === 'ArrowRight') go(1); if (many && e.key === 'ArrowLeft') go(-1); }}
      onClick=${(e) => { if (!e.target.closest('img, a, button')) onClose(); }}>
    <div class="lightbox-in"><img key=${it.url} src=${it.url} alt=${it.name || 'Картинка'} />
      <div class="lightbox-bar">${many && html`<span>${i + 1} из ${items.length}</span>`}<a class="act" href=${it.url} target="_blank" rel="noopener noreferrer">${ic('ext')}Открыть оригинал</a></div></div>
    <button class="icon-btn lightbox-x" aria-label="Закрыть" autofocus onClick=${onClose}><${Cross} /></button>
    ${many && html`<button class="icon-btn lightbox-go back" aria-label="Предыдущая" onClick=${() => go(-1)}><${Arrow} /></button><button class="icon-btn lightbox-go" aria-label="Следующая" onClick=${() => go(1)}><${Arrow} /></button>`}
  </dialog>`;
}
const Arrow = () => html`<svg viewBox="0 0 16 16" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg>`;

/* Картинки летописи: лежат в закрытом хранилище, ссылка действует неделю */
export function Pictures({ paths }) {
  const [urls, setUrls] = useState(() => store.knownPictures(paths || []));
  const [open, setOpen] = useState(null);
  const key = (paths || []).join();
  useEffect(() => {
    if (!paths?.length) return undefined;
    let off = false;
    store.pictures(paths).then((u) => { if (!off) setUrls(u); }, () => {});
    return () => { off = true; };
  }, [key]);
  if (!paths?.length) return null;
  const items = paths.map((p) => ({ url: urls[p] })).filter((x) => x.url);
  return html`<div class=${`pics pics-${Math.min(paths.length, 4)}`}>${paths.map((p) => html`<button key=${p} class="pic" aria-label="Открыть картинку" disabled=${!urls[p]} onClick=${() => setOpen(items.findIndex((x) => x.url === urls[p]))}>
      ${urls[p] && html`<img src=${urls[p]} alt="Скриншот" loading="lazy" />`}</button>`)}</div>
    ${open != null && html`<${Lightbox} items=${items} start=${open} onClose=${() => setOpen(null)} />`}`;
}
