import { useState, useRef, useEffect } from '../vendor/preact-htm.js';

/* Перетаскивание карточек между столбцами: мышью и пальцем.
   Столбец помечен data-list, карточка data-item. onDrop(id, столбец, перед какой карточкой или null) */
export function useDrag(onDrop) {
  const [held, setHeld] = useState(null);
  const run = useRef(null), drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => () => run.current?.stop(), []);
  const grab = (id, handle) => ({
    onPointerDown: (e) => {
      if (e.button || run.current || (!handle && (e.pointerType === 'touch' || e.target.closest('a, button, input, select, textarea')))) return;
      const el = e.currentTarget.closest('[data-item]'), box = el.getBoundingClientRect(), from = { x: e.clientX, y: e.clientY };
      if (handle) e.preventDefault();
      let ghost = null, at = null, x = from.x, y = from.y, roll = 0;
      const look = () => {
        const lists = [...document.querySelectorAll('[data-list]')].map((l) => ({ l, r: l.getBoundingClientRect() }));
        const far = ({ r }) => Math.max(r.left - x, 0, x - r.right) * 3 + Math.max(r.top - y, 0, y - r.bottom);
        const { l } = lists.sort((a, b) => far(a) - far(b))[0];
        const next = [...l.querySelectorAll('[data-item]')].filter((i) => i.dataset.item !== id).find((i) => { const r = i.getBoundingClientRect(); return y < r.top + r.height / 2; });
        const now = { id, to: l.dataset.list, before: next?.dataset.item || null, h: box.height };
        if (!at || at.to !== now.to || at.before !== now.before) { at = now; setHeld(now); }
      };
      const tick = () => {
        const v = y < 70 ? -12 : y > innerHeight - 70 ? 12 : 0, side = el.isConnected && document.querySelector('[data-scroll]');
        if (v) scrollBy(0, v);
        if (side) { const r = side.getBoundingClientRect(); side.scrollLeft += x < r.left + 50 ? -12 : x > r.right - 50 ? 12 : 0; }
        if (v || side) look();
        roll = requestAnimationFrame(tick);
      };
      const move = (m) => {
        if (m.pointerId !== e.pointerId) return;
        x = m.clientX; y = m.clientY;
        if (!ghost) {
          if (Math.hypot(x - from.x, y - from.y) < 6) return;
          ghost = el.cloneNode(true);
          ghost.removeAttribute('data-item');
          ghost.classList.add('drag-ghost');
          Object.assign(ghost.style, { width: `${box.width}px`, left: `${box.left}px`, top: `${box.top}px` });
          document.body.append(ghost);
          document.documentElement.classList.add('dragging');
          roll = requestAnimationFrame(tick);
        }
        ghost.style.transform = `translate(${x - from.x}px, ${y - from.y}px) rotate(1.2deg)`;
        look();
      };
      const stop = () => {
        removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true);
        cancelAnimationFrame(roll); ghost?.remove(); document.documentElement.classList.remove('dragging');
        run.current = null; setHeld(null);
      };
      const up = (u) => {
        if (u.pointerId !== e.pointerId) return;
        const put = ghost && at;
        stop();
        if (!put) return;
        // Отпускание мыши над карточкой не должно ещё и открыть её
        const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
        addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', eat, true), 0);
        drop.current(put.id, put.to, put.before);
      };
      const esc = (k) => { if (k.key === 'Escape') { k.stopPropagation(); stop(); } };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
      run.current = { stop };
    },
  });
  // Список карточек столбца с учётом той, что сейчас в руке
  const view = (key, ids) => {
    if (!held) return ids;
    const rest = ids.filter((i) => i !== held.id);
    if (held.to !== key) return rest;
    const i = held.before ? rest.indexOf(held.before) : -1;
    rest.splice(i < 0 ? rest.length : i, 0, held.id);
    return rest;
  };
  return { held: held?.id, grab, view };
}
// Переставляет карточку в наборе столбцов { столбец: [карточки] }
export function shift(lists, id, to, before) {
  const out = Object.fromEntries(Object.entries(lists).map(([k, l]) => [k, l.filter((x) => x !== id)]));
  const i = before ? out[to].indexOf(before) : -1;
  out[to].splice(i < 0 ? out[to].length : i, 0, id);
  return out;
}
