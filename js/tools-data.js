/* Переработчик и коды камер. Сверено по двум-трём независимым источникам.
   После обновления Rust проверить и поменять CHECKED */
export const CHECKED = '28 декабря 2026';

const cdn = (id) => `https://files.facepunch.com/rust/item/${id}_512.png`;

export const OUT = {
  scrap: ['Скрап', cdn('scrap')], metal: ['Фрагменты металла', cdn('metal.fragments')], hqm: ['МВК', cdn('metal.refined')],
  cloth: ['Ткань', cdn('cloth')], tech: ['Старые микросхемы', cdn('techparts')], rope: ['Верёвка', cdn('rope')],
};
// Сколько даёт одна штука при выходе 100%. Дробь это шанс получить ещё одну
export const PARTS = [
  ['riflebody', 'Корпус винтовки', { scrap: 50, hqm: 3 }],
  ['techparts', 'Старые микросхемы', { scrap: 40, hqm: 2 }],
  ['fuse', 'Предохранитель', { scrap: 40 }],
  ['semibody', 'Корпус полуавтоматической винтовки', { scrap: 30, metal: 150, hqm: 3 }],
  ['smgbody', 'Корпус пистолета-пулемёта', { scrap: 30, hqm: 3 }],
  ['gears', 'Шестерни', { scrap: 20, metal: 25 }],
  ['metalspring', 'Металлическая пружина', { scrap: 20, hqm: 2 }],
  ['sheetmetal', 'Листовой металл', { scrap: 16, metal: 200, hqm: 2 }],
  ['metalpipe', 'Металлическая труба', { scrap: 10, hqm: 2 }],
  ['roadsigns', 'Дорожные знаки', { scrap: 10, hqm: 2 }],
  ['metalblade', 'Металлическое лезвие', { scrap: 4, metal: 30 }],
  ['propanetank', 'Пустой баллон', { scrap: 2, metal: 100 }],
  ['targeting.computer', 'Компьютер наведения', { metal: 100, hqm: 2, tech: 5 }],
  ['cctv.camera', 'Камера видеонаблюдения', { hqm: 3, tech: 3 }],
  ['sewingkit', 'Швейный набор', { cloth: 20, rope: 3 }],
  ['rope', 'Верёвка', { cloth: 30 }],
  ['tarp', 'Брезент', { cloth: 100 }],
].map(([id, name, gives]) => ({ id, name, gives, img: cdn(id) }));
const AGAIN = { tech: 'techparts', rope: 'rope' };

export const RECYCLERS = [
  { id: 'safe', name: 'Мирная зона', rate: 40, note: 'Жёлтый: Аванпост и Лагерь бандитов. 8 секунд на цикл.' },
  { id: 'green', name: 'Обычный', rate: 50, note: 'Зелёный на монументах, электростанция не запущена. 5 секунд на цикл.' },
  { id: 'power', name: 'С питанием', rate: 60, note: 'Зелёный на монументах, когда в электростанции стоит хотя бы 4 больших предохранителя. 5 секунд на цикл, с 18 предохранителями 4,5.' },
  { id: 'red', name: 'Электростанция', rate: 75, note: 'Красный, стоит в самой электростанции и работает, только когда в ней все 18 больших предохранителей. 4 секунды на цикл.' },
];

/* list: { id компонента: сколько }. again: полученные микросхемы и верёвку тоже в переработчик */
export function recycle(list, rate, again) {
  const sum = {};
  const put = (id, n) => {
    for (const [k, v] of Object.entries(PARTS.find((p) => p.id === id).gives)) {
      const got = (n * v * rate) / 100;
      if (again && AGAIN[k]) put(AGAIN[k], got); else sum[k] = (sum[k] || 0) + got;
    }
  };
  for (const [id, n] of Object.entries(list)) if (n > 0) put(id, n);
  return sum;
}

export const CAMS = [
  ['Большая нефтевышка', [['OILRIG2HELI', 'Вертолётная площадка'], ['OILRIG2DOCK', 'Причал'], ['OILRIG2EXHAUST', 'Выхлопная труба'], ['OILRIG2L1', 'Уровень 1'], ['OILRIG2L2', 'Уровень 2'], ['OILRIG2L3A', 'Уровень 3, A'], ['OILRIG2L3B', 'Уровень 3, B'], ['OILRIG2L4', 'Уровень 4'], ['OILRIG2L5', 'Уровень 5'], ['OILRIG2L6A', 'Уровень 6, A'], ['OILRIG2L6B', 'Уровень 6, B'], ['OILRIG2L6C', 'Уровень 6, C'], ['OILRIG2L6D', 'Уровень 6, D']]],
  ['Малая нефтевышка', [['OILRIG1HELI', 'Вертолётная площадка'], ['OILRIG1DOCK', 'Причал'], ['OILRIG1L1', 'Уровень 1'], ['OILRIG1L2', 'Уровень 2'], ['OILRIG1L3', 'Уровень 3'], ['OILRIG1L4', 'Уровень 4']]],
  ['Грузовой корабль', [['CARGODECK', 'Палуба'], ['CARGOBRIDGE', 'Мостик'], ['CARGOSTERN', 'Корма'], ['CARGOHOLD1', 'Трюм 1'], ['CARGOHOLD2', 'Трюм 2']]],
  ['Ракетная шахта', [['SILOTOWER', 'Башня'], ['SILOEXIT1', 'Выход 1'], ['SILOEXIT2', 'Выход 2'], ['SILOSHIPPING', 'Погрузка'], ['SILOMISSILE', 'Ракета']]],
  ['Паромный терминал', [['FERRYDOCK', 'Причал'], ['FERRYPARKING', 'Парковка'], ['FERRYUTILITIES', 'Подсобки'], ['FERRYLOGISTICS', 'Склад']]],
  ['Аванпост', [['COMPOUNDSTREET', 'Улица'], ['COMPOUNDMUSIC', ''], ['COMPOUNDCRUDE', ''], ['COMPOUNDCHILL', '']]],
  ['Радтаун', [['RADTOWNHOUSE', 'Дом'], ['RADTOWNSBL', ''], ['RADTOWNAPARTMENTS', 'Квартиры']]],
  ['Лагерь бандитов', [['CASINO', 'Казино'], ['TOWNWEAPONS', 'Магазин оружия']]],
  ['Купол', [['DOME1', ''], ['DOMETOP', 'Вершина']]],
  ['Аэродром', [['AIRFIELDHELIPAD', 'Вертолётная площадка']]],
];
export const LAB = ['AUXPOWER', 'BRIG', 'CANTINA', 'CAPTAINQUARTER', 'CLASSIFIED', 'CREWQUARTERS', 'HALLWAY', 'INFIRMARY', 'LAB', 'LOCKERROOM', 'OPERATIONS', 'SECURITYHALL', 'TECHCABINET'];
