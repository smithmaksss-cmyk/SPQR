import { TARGETS, targetOf, BOOMS, planCost, planWith, boomOf } from './raid-data.js';

const cdn = (id) => `https://files.facepunch.com/rust/item/${id}_512.png`;
export const GROUPS = [
  ['Взрывчатка', [['c4', 'C4', 'explosive.timed'], ['rocket', 'Ракеты', 'ammo.rocket.basic'], ['satchel', 'Сатчели', 'explosive.satchel'], ['ammo', 'Разрывные патроны', 'ammo.rifle.explosive'], ['beancan', 'Бобовки', 'grenade.beancan']]],
  ['Сырьё', [['sulfur', 'Сера', 'sulfur'], ['powder', 'Порох', 'gunpowder'], ['coal', 'Уголь', 'charcoal'], ['expl', 'Взрывчатое вещество', 'explosives'], ['metal', 'Фрагменты металла', 'metal.fragments'], ['fuel', 'Топливо', 'lowgradefuel']]],
  ['Прочее', [['pipe', 'Трубы', 'metalpipe'], ['tech', 'Старые микросхемы', 'techparts'], ['cloth', 'Ткань', 'cloth'], ['rope', 'Верёвка', 'rope'], ['scrap', 'Скрап', 'scrap'], ['hqm', 'МВК', 'metal.refined']]],
];
export const ITEMS = new Map(GROUPS.flatMap(([, l]) => l).map(([id, name, img]) => [id, { id, name, img: cdn(img) }]));
export const KITS = [['cheap', 'Самый дешёвый набор'], ...BOOMS.map((b) => [b.id, `Только ${b.many === 'C4' ? 'C4' : b.many.toLowerCase()}`])];
export const cleanPlan = (p) => (Array.isArray(p) ? p.filter(([id, n]) => targetOf(id) && n > 0) : []);

// Сколько какой взрывчатки нужно на цель
export function goalNeed(plan, kit) {
  if (kit !== 'cheap') return { [kit]: planWith(plan, boomOf(kit)) };
  return Object.fromEntries(planCost(plan).parts.map(([b, n]) => [b.id, n]));
}
/* Чего не хватает: сначала готовая взрывчатка, потом полуфабрикаты, потом сырьё.
   Рецепты: порох 20 серы и 30 угля на 10 штук, взрывчатое вещество 50 пороха, 10 серы, 10 металла и 3 топлива */
export function toCraft(need, stock = {}) {
  const have = (k) => stock[k] || 0, miss = {};
  for (const [k, n] of Object.entries(need)) miss[k] = Math.max(0, n - have(k));
  const m = (k) => miss[k] || 0, ammo = Math.ceil(m('ammo') / 2) * 2;
  const expl = Math.max(0, 20 * m('c4') + 10 * m('rocket') - have('expl'));
  const powder = Math.max(0, 50 * expl + 150 * m('rocket') + 240 * m('satchel') + 10 * ammo + 60 * m('beancan') - have('powder'));
  const all = { sulfur: 10 * expl + 5 * ammo + 2 * powder, coal: 3 * powder, metal: 10 * expl + 80 * m('satchel') + 5 * ammo + 20 * m('beancan'), fuel: 3 * expl,
    pipe: 2 * m('rocket'), tech: 2 * m('c4'), cloth: 5 * m('c4') + 10 * m('satchel'), rope: m('satchel') };
  const lack = Object.entries(all).filter(([, n]) => n > 0).map(([id, n]) => ({ id, need: n, have: have(id), lack: Math.max(0, n - have(id)) }));
  return { miss, lack };
}
// Готовность по сере: она в рейде самое дорогое
export function progress(need, stock) {
  const total = toCraft(need).lack.find((x) => x.id === 'sulfur')?.need || 0, left = toCraft(need, stock).lack.find((x) => x.id === 'sulfur')?.lack || 0;
  return total ? Math.max(0, Math.min(100, Math.floor((1 - left / total) * 100))) : 100;
}
export { TARGETS, targetOf };
