/* Цифры рейда. Урон и защита из файлов сервера Rust, сборка от 22 сентября 2026.
   После обновления игры сверить и поменять CHECKED */
export const CHECKED = '28 декабря 2026';

const cdn = (id) => `https://files.facepunch.com/rust/item/${id}_512.png`;
const own = (id) => `img/raid/${id}.svg`;

/* Доля урона, которую цель гасит. bullet: сколько прочности снимает один разрывной патрон вблизи */
const MATERIAL = {
  wood: { expl: .1, blunt: .98, stab: .9, slash: .8, bullet: 5.23, burns: true },
  stone: { expl: .5, blunt: .98, stab: .95, slash: .98, bullet: 2.755 },
  metal: { expl: .5, blunt: .99, stab: .98, slash: .99, bullet: 2.508 },
  bars: { expl: .5, blunt: .99, stab: .98, slash: .99, bullet: 2.504 },
  metalDoor: { expl: .2, blunt: .95, stab: 1, slash: 1, bullet: 4.001 },
  woodDoor: { expl: -1, blunt: .95, stab: .95, slash: .85, bullet: 11.2, burns: true },
};

// soft: у цели есть мягкая сторона. Огонь и таран записаны готовыми числами из проверок
export const TARGETS = [
  { id: 'wall-wood', group: 'Стены, полы, фундаменты', name: 'Деревянная стена', hp: 250, mat: 'wood', img: own('wall-wood'), soft: true, ram: [3, 14], molotov: [4, '8–10', 180], rocket: ['1–2', 80], arrows: 125, flame: [206, 736], shells: 47 },
  { id: 'wall-stone', group: 'Стены, полы, фундаменты', name: 'Каменная стена', hp: 500, mat: 'stone', img: own('wall-stone'), soft: true, ram: [10, 45], shells: 278 },
  { id: 'wall-metal', group: 'Стены, полы, фундаменты', name: 'Металлическая стена', hp: 1000, mat: 'metal', img: own('wall-metal'), soft: true },
  { id: 'wall-armored', group: 'Стены, полы, фундаменты', name: 'МВК-стена', hp: 2000, mat: 'metal', img: own('wall-armored'), soft: true },
  { id: 'door-wood', group: 'Двери и люки', name: 'Деревянная дверь', hp: 200, mat: 'woodDoor', img: cdn('door.hinged.wood'), ram: [1], molotov: [2, '3–4', 55], rocket: ['1', 30], arrows: 50, flame: [83, 295], shells: 45 },
  { id: 'door-metal', group: 'Двери и люки', name: 'Металлическая дверь', hp: 250, mat: 'metalDoor', img: cdn('door.hinged.metal'), ram: [4, 18] },
  { id: 'door-garage', group: 'Двери и люки', name: 'Гаражная дверь', hp: 600, mat: 'metalDoor', img: cdn('wall.frame.garagedoor'), ram: [8, 36] },
  { id: 'door-armored', group: 'Двери и люки', name: 'МВК-дверь', hp: 1000, mat: 'metalDoor', img: cdn('door.hinged.toptier'), ram: [13, 58] },
  { id: 'hatch', group: 'Двери и люки', name: 'Люк с лестницей', hp: 250, mat: 'metalDoor', img: cdn('floor.ladder.hatch'), ram: [4] },
  { id: 'high-wood', group: 'Заборы, окна, шкаф', name: 'Высокий деревянный забор', hp: 500, mat: 'wood', img: cdn('wall.external.high'), ram: [6], molotov: [7, '13–19', 300], rocket: ['3–4', 360], arrows: 250, flame: [412, 1471], shells: 186 },
  { id: 'high-stone', group: 'Заборы, окна, шкаф', name: 'Высокий каменный забор', hp: 500, mat: 'stone', img: cdn('wall.external.high.stone'), ram: [10], shells: 556 },
  { id: 'bars-wood', group: 'Заборы, окна, шкаф', name: 'Деревянная решётка', hp: 250, mat: 'wood', img: cdn('wall.window.bars.wood'), ram: [3], molotov: [4], arrows: 125, flame: [206, 736], shells: 93 },
  { id: 'bars-metal', group: 'Заборы, окна, шкаф', name: 'Металлическая решётка', hp: 500, mat: 'bars', img: cdn('wall.window.bars.metal'), ram: [10] },
  { id: 'glass', group: 'Заборы, окна, шкаф', name: 'Укреплённое стекло', hp: 350, mat: 'bars', img: cdn('wall.window.glass.reinforced'), ram: [7] },
  { id: 'cupboard', group: 'Заборы, окна, шкаф', name: 'Шкаф', hp: 100, mat: 'woodDoor', img: cdn('cupboard.tool'), ram: [1], molotov: [1, '2–3', 40], flame: [42, 148], shells: 23 },
];
export const targetOf = (id) => TARGETS.find((t) => t.id === id);

/* sticks: заряд крепится к цели, и наружная сторона его не ослабляет. powder: порох на штуку */
export const BOOMS = [
  { id: 'c4', name: 'C4', many: 'C4', img: cdn('explosive.timed'), sulfur: 2200, powder: 1000, expl: 550, blunt: 0, stab: 0, sticks: true },
  { id: 'rocket', name: 'Ракета', many: 'Ракеты', img: cdn('ammo.rocket.basic'), sulfur: 1400, powder: 650, expl: 275, blunt: 75, stab: 0 },
  { id: 'satchel', name: 'Сатчель', many: 'Сатчели', img: cdn('explosive.satchel'), sulfur: 480, powder: 240, expl: 75, blunt: 200, stab: 200, sticks: true },
  { id: 'ammo', name: 'Разрывной патрон', many: 'Разрывные патроны', img: cdn('ammo.rifle.explosive'), sulfur: 25, powder: 10 },
  { id: 'beancan', name: 'Бобовка', many: 'Бобовки', img: cdn('grenade.beancan'), sulfur: 120, powder: 60, expl: 15, blunt: 50, stab: 50 },
];
export const boomOf = (id) => BOOMS.find((b) => b.id === id);

const need = (hp, dmg) => Math.max(0, Math.ceil(hp / dmg - 1e-6));
export function boomDamage(t, b) {
  const m = MATERIAL[t.mat];
  if (b.id === 'ammo') return m.bullet;
  return b.expl * (1 - m.expl) + (b.blunt * (1 - m.blunt) + b.stab * (1 - m.stab)) * (b.sticks ? 1 : .1);
}
export const boomCount = (t, b) => need(t.hp, boomDamage(t, b));

/* Самый дешёвый по сере набор: не больше двух видов взрывчатки на цель */
export function cheapest(t, allowed = BOOMS) {
  let best = null;
  const offer = (parts) => {
    const list = parts.filter(([, n]) => n > 0);
    const sulfur = list.reduce((s, [b, n]) => s + b.sulfur * n, 0), items = list.reduce((s, [, n]) => s + n, 0);
    if (!best || sulfur < best.sulfur || (sulfur === best.sulfur && items < best.items)) best = { parts: list, sulfur, items };
  };
  allowed.forEach((a) => {
    const da = boomDamage(t, a), top = need(t.hp, da);
    offer([[a, top]]);
    allowed.forEach((b) => {
      if (b === a) return;
      for (let n = 1; n < top; n += 1) offer([[a, n], [b, need(t.hp - n * da, boomDamage(t, b))]]);
    });
  });
  return best;
}

/* План: список [id цели, сколько штук] */
export function planCost(plan, allowed) {
  const sum = new Map();
  plan.forEach(([id, n]) => cheapest(targetOf(id), allowed).parts.forEach(([b, k]) => sum.set(b, (sum.get(b) || 0) + k * n)));
  return tally([...sum]);
}
export const planWith = (plan, b) => plan.reduce((s, [id, n]) => s + boomCount(targetOf(id), b) * n, 0);
function tally(parts) {
  const powder = parts.reduce((s, [b, n]) => s + b.powder * n, 0);
  return { parts: BOOMS.map((b) => parts.find(([x]) => x === b)).filter(Boolean), sulfur: parts.reduce((s, [b, n]) => s + b.sulfur * n, 0), powder, coal: powder * 3 };
}

/* Инструменты: урон за удар по видам, секунд на удар, ударов до поломки. on: по каким стенам инструмент живёт иначе */
export const TOOLS = [
  { id: 'jackhammer', name: 'Отбойный молоток', img: cdn('jackhammer'), stab: 15, rate: .15, lasts: 76, cost: 'Только находят, скрафтить нельзя' },
  { id: 'icepick', name: 'Самодельный ледоруб', img: cdn('icepick.salvaged'), stab: 20, slash: 20, rate: 1.25, lasts: 57, cost: [['труба', 1], ['лезвия', 5]] },
  { id: 'pickaxe', name: 'Кирка', img: cdn('pickaxe'), stab: 20, slash: 10, rate: 1.5, lasts: 58, on: { wood: 63, stone: 60 }, cost: [['дерево', 100], ['металл', 125]] },
  { id: 'axe', name: 'Самодельный топор', img: cdn('axe.salvaged'), stab: 5, slash: 35, rate: 1.25, lasts: 57, cost: [['труба', 1], ['лезвия', 5]] },
  { id: 'hatchet', name: 'Топор', img: cdn('hatchet'), slash: 15, blunt: 10, rate: .9, lasts: 68, cost: [['дерево', 100], ['металл', 75]] },
  { id: 'spear-stone', name: 'Каменное копьё', img: cdn('spear.stone'), stab: 35, rate: 1.5, lasts: 11, cost: [['дерево', 300], ['камень', 20]] },
  { id: 'spear-wood', name: 'Деревянное копьё', img: cdn('spear.wooden'), stab: 25, rate: 1.5, lasts: 17, on: { stone: 17.4 }, cost: [['дерево', 300]] },
  { id: 'hammer', name: 'Самодельный молот', img: cdn('hammer.salvaged'), blunt: 40, rate: 1, lasts: 56, on: { wood: 57, stone: 57, metal: 57 }, cost: [['труба', 1], ['металл', 50]] },
];

/* Инструменты против цели. Стены бьют изнутри, у остального мягкой стороны нет */
export function melee(t, n = 1) {
  const m = MATERIAL[t.mat], k = t.soft ? 1 : .1;
  return TOOLS.map((tool) => {
    const dmg = ((tool.blunt || 0) * (1 - m.blunt) + (tool.stab || 0) * (1 - m.stab) + (tool.slash || 0) * (1 - m.slash)) * k;
    if (dmg < 1e-6) return null;
    const hits = need(t.hp, dmg) * n;
    const count = Math.ceil(hits / ((t.soft && tool.on?.[t.mat]) || tool.lasts) - 1e-6);
    return { tool, hits, count, time: hits * tool.rate };
  }).filter((x) => x && !(t.mat === 'metalDoor' && x.tool.id !== 'hammer')).sort((a, b) => a.time - b.time);
}

export const ECO_IMG = {
  molotov: cdn('grenade.molotov'), rocket: cdn('ammo.rocket.fire'), arrows: cdn('arrow.fire'), flame: cdn('flamethrower'), shells: cdn('ammo.handmade.shell'), ram: own('ram'),
};
export const RES = { sulfur: cdn('sulfur'), powder: cdn('gunpowder'), coal: cdn('charcoal') };
