import { RUST_APP_ID } from './config.js';

// Надбавка к содержанию в процентах для n уникальных игроков
export function upkeepPercent(n, s) {
  const mid = Math.min(Math.max(n - s.free_players, 0), s.mid_players);
  const high = Math.max(n - s.free_players - s.mid_players, 0);
  return Math.min(mid * s.mid_rate + high * s.high_rate, s.max_percent);
}

const STEAM_BASE = 76561197960265728n;

// Разбирает одну запись: SteamID64, ссылку, STEAM_1:0:123, [U:1:123] или имя из ссылки
export function parseSteam(raw) {
  const t = raw.trim();
  if (!t) return null;
  let m = t.match(/steamcommunity\.com\/profiles\/(7656119\d{10})(?!\d)/i) || t.match(/^(7656119\d{10})$/);
  if (m) return { id: m[1] };
  m = t.match(/^STEAM_[0-5]:([01]):(\d{1,10})$/i);
  if (m) return { id: String(STEAM_BASE + BigInt(m[2]) * 2n + BigInt(m[1])) };
  m = t.match(/^\[?U:1:(\d{1,10})\]?$/i);
  if (m) return { id: String(STEAM_BASE + BigInt(m[1])) };
  m = t.match(/steamcommunity\.com\/id\/([\w-]{2,64})/i);
  if (m) return { name: m[1] };
  return { bad: t };
}

export function parseSteamList(text) {
  const ids = new Set(), names = new Set(), bad = [];
  for (const part of text.split(/[\s,;]+/)) {
    const r = parseSteam(part);
    if (!r) continue;
    if (r.id) ids.add(r.id);
    else if (r.name) names.add(r.name);
    else bad.push(r.bad);
  }
  return { ids: [...ids], names: [...names], bad };
}

export function parseDiscord(raw) {
  const t = raw.trim();
  if (!t) return { id: null };
  const m = t.match(/^(?:https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/users\/)?(\d{15,21})\/?$/);
  return m ? { id: m[1] } : { bad: true };
}

// Имя и аватарка везде с сервера Discord: ники там выставляет клан. У дополнительного аккаунта имя из Steam, чтобы их можно было различить
export const steamName = (p) => p.nickname || p.alias || p.steam_id;
export const playerName = (p) => (p.main_id ? steamName(p) : p.discord_nick || p.alias || p.nickname || p.steam_id);
// Звания республики. Старшинство берём из порядка ролей на сервере Discord: диктатор, консулы, сенатор, гражданин
const TITLE = /^(диктатор|((первый|второй)\s+)?консул|сенатор|гражданин)$/i;
export const topTitle = (roles) => roles.filter((r) => TITLE.test(r.name.trim())).sort((a, b) => (b.position ?? 0) - (a.position ?? 0))[0] || null;
// Telegram база отдаёт только админам
export const tgLine = (tg) => [tg.name, tg.username && `@${tg.username}`].filter(Boolean).join(', ');
/* Несколько Steam у одного человека. Список людей: у каждого основной аккаунт, остальные в more, часы сложены */
const total = (list, k) => { const v = list.map((x) => x[k]).filter((x) => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 10) / 10 : null; };
const groups = new WeakMap();
export function roster(players) {
  if (groups.has(players)) return groups.get(players);
  const more = new Map(), ids = new Set(players.map((p) => p.id));
  for (const p of players) if (p.main_id && ids.has(p.main_id)) more.set(p.main_id, [...(more.get(p.main_id) || []), p]);
  const out = players.filter((p) => !p.main_id || !ids.has(p.main_id)).map((p) => {
    const extra = more.get(p.id);
    if (!extra) return p;
    const all = [p, ...extra];
    // Статус и сервер берём у того аккаунта, с которого играют сейчас
    const live = all.find((x) => x.game_id === '252490') || all.find((x) => x.game_id) || all.find((x) => x.persona_state > 0) || p;
    const banned = all.filter((x) => x.vac_bans || x.game_bans);
    return { ...p, more: extra,
      ...Object.fromEntries(['steam_hours', 'steam_hours_2w', 'rust_hours', 'rust_hours_2w', 'vac_bans', 'game_bans'].map((k) => [k, total(all, k)])),
      days_since_ban: banned.length ? Math.min(...banned.map((x) => x.days_since_ban ?? 0)) : p.days_since_ban,
      // Участникам статус игры база не отдаёт, пустым его тоже не показываем
      ...('persona_state' in p ? { persona_state: live.persona_state, game_id: live.game_id, game_name: live.game_name, server_addr: live.server_addr, server_name: live.server_name } : {}) };
  });
  groups.set(players, out);
  return out;
}
// Основной аккаунт для любого из группы
export const mainOf = (players, p) => (p.main_id && players.find((x) => x.id === p.main_id)) || p;
export const accountsWord = (n) => `${n} ${plural(n, 'аккаунт', 'аккаунта', 'аккаунтов')}`;
// Складывает счётчики нескольких аккаунтов
export function sumStats(list) {
  if (list.length === 1) return list[0];
  const out = {};
  for (const g of list) for (const [k, v] of Object.entries(g)) if (typeof v === 'number') out[k] = (out[k] || 0) + v;
  return out;
}

export const playerAvatar = (p) => (p.discord_id ? p.discord_avatar_url : p.avatar_url);

const norm = (s) => (s || '').toLowerCase().replaceAll('ё', 'е');

export function matchPlayer(p, query) {
  const q = norm(query.trim());
  if (!q) return true;
  const asSteam = parseSteam(query);
  if (asSteam?.id) return p.steam_id === asSteam.id;
  return norm(p.nickname).includes(q) || norm(p.alias).includes(q) || norm(p.discord_nick).includes(q) || p.steam_id.includes(q)
    || (p.discord_id || '').includes(q);
}
// Ищем человека по любому его аккаунту
export const matchPerson = (p, q) => matchPlayer(p, q) || (p.more || []).some((x) => matchPlayer(x, q));

/* Поиск по любым словам и цифрам. Ｓｕｉｃｉｄｅ и Suicide, Ё и Е считаем одинаковыми, порядок слов не важен */
const plain = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[\u200b-\u200d\u2060\ufe0e\ufe0f]/g, '');
export function seek(q) {
  const id = parseSteam(q)?.id || (/battlemetrics/i.test(q) && parseBattlemetrics(q).id);
  // 7656 1199 8128 тоже номер: пробелы внутри цифр убираем
  const words = [...new Set(id ? [id] : /^[\d\s-]{6,}$/.test(q) && !/^\s*\d{4}-\d\d-\d\d\s*$/.test(q) ? [q.replace(/\D/g, '')] : plain(q).split(/\s+/).filter(Boolean))];
  return {
    on: words.length > 0, words,
    fits: (parts) => { const all = plain(parts.filter(Boolean).join('\n')); return words.every((w) => all.includes(w)); },
    touches: (text) => { const t = plain(text); return words.some((w) => t.includes(w)); },
  };
}
/* Куски текста: [кусок, совпал ли]. Сравниваем в упрощённом виде, а показываем как написано */
export function hits(text, words) {
  const src = [...String(text ?? '')], from = [];
  let flat = '';
  src.forEach((c, i) => { const p = plain(c); flat += p; for (let k = 0; k < p.length; k++) from.push(i); });
  const on = new Set();
  for (const w of words) for (let i = flat.indexOf(w); i >= 0; i = flat.indexOf(w, i + 1)) for (let k = 0; k < w.length; k++) on.add(from[i + k]);
  const out = [];
  src.forEach((c, i) => { const h = on.has(i), last = out[out.length - 1]; if (last && last[1] === h) last[0] += c; else out.push([c, h]); });
  return out;
}
/* В строке списка видно две строки заметки: если совпадение дальше, начинаем с него */
export function snippet(text, seekd) {
  if (!seekd.on) return text;
  const before = hits(text, seekd.words), first = before.findIndex(([, h]) => h);
  if (first < 1 || before[0][0].length < 80) return text;
  const cut = before[0][0].length - 40, space = text.indexOf(' ', cut);
  return `…${text.slice(space > 0 && space < cut + 40 ? space + 1 : cut)}`;
}

export function parseBattlemetrics(raw) {
  const t = raw.trim();
  if (!t) return { id: null };
  const m = t.match(/^(?:https?:\/\/)?(?:www\.)?battlemetrics\.com\/(?:rcon\/)?players\/(\d{1,15})(?:[/?#].*)?$/i) || t.match(/^(\d{1,15})$/);
  return m ? { id: m[1] } : { bad: true };
}

export function parseChannel(raw) {
  const m = raw.trim().match(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(@[^/\s?#]+|channel\/UC[\w-]{22})(?:[/?#].*)?$/i);
  if (m) return `https://www.youtube.com/${m[1]}`;
  return /^@[^/\s?#]+$/.test(raw.trim()) ? `https://www.youtube.com/${raw.trim()}` : null;
}

export function ago(d) {
  const min = Math.max(0, Math.round((Date.now() - new Date(d)) / 60_000));
  if (min < 2) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч назад`;
  const days = Math.round(h / 24);
  if (days < 60) return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`;
  const mon = Math.round(days / 30.4);
  if (mon < 24) return `${mon} мес. назад`;
  const y = Math.round(days / 365);
  return `${y} ${plural(y, 'год', 'года', 'лет')} назад`;
}

// Где человек играет или играл последним: сначала Steam, потом BattleMetrics
export function whereabouts(p) {
  if (p.server_addr) return { now: true, name: p.server_name || p.server_addr };
  const s = p.bm_servers?.[0];
  if (!s) return null;
  return s.online ? { now: true, name: s.name } : { now: false, name: s.name, when: s.last ? ago(s.last) : '' };
}

export function steamStatus(p) {
  if (!p.synced_at) return { kind: 'none', text: 'Нет данных Steam' };
  if (p.game_id === RUST_APP_ID) return { kind: 'rust', text: 'В Rust' };
  if (p.game_name || p.game_id) return { kind: 'game', text: p.game_name || 'В другой игре' };
  if (p.persona_state > 0) return { kind: 'on', text: 'В сети' };
  if (p.is_public === false) return { kind: 'none', text: 'Профиль скрыт' };
  return { kind: 'off', text: 'Не в сети' };
}

export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b > 1 && b < 5) return few;
  return many;
}
export const people = (n) => `${n} ${plural(n, 'человек', 'человека', 'человек')}`;
export const fmt = (n) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
export const fmtDay = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(' г.', '\u00a0г.');
export const fmtFull = (d) => new Date(d).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(' г. в ', '\u00a0г. в\u00a0');
export const fmtDate = (d) => new Date(d).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/* Глобальный вайп: первый четверг месяца. Обновление Facepunch выходит в 19:00 по Лондону,
   летом это 21:00 МСК, зимой 22:00. mskTime ('21:00') заменяет это время на своё. */
function wipeOf(year, month, mskTime) {
  const first = new Date(Date.UTC(year, month, 1));
  const day = 1 + ((4 - first.getUTCDay() + 7) % 7);
  if (mskTime) { const [h, m] = mskTime.split(':').map(Number); return Date.UTC(year, month, day, h - 3, m); }
  const summer = first.getUTCMonth() >= 3 && first.getUTCMonth() <= 9;
  return Date.UTC(year, month, day, summer ? 18 : 19);
}
export function forceWipes(mskTime, now = Date.now()) {
  const d = new Date(now);
  const all = [-1, 0, 1, 2].map((i) => wipeOf(d.getUTCFullYear(), d.getUTCMonth() + i, mskTime));
  return { next: all.find((t) => t > now), last: all.filter((t) => t <= now).pop() };
}
// Сколько прошло: [[2, 'дня'], [13, 'часов'], …]
export function lasted(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return [[d, plural(d, 'день', 'дня', 'дней')], [h, plural(h, 'час', 'часа', 'часов')], [m, plural(m, 'минута', 'минуты', 'минут')], [s % 60, plural(s % 60, 'секунда', 'секунды', 'секунд')]];
}
export const fmtMsk = (t) => `${new Date(t).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(' в ', ', ')} МСК`;

/* Показатели Steam. Каждый показатель: сумма счётчиков; «a|b» значит, что в разное время
   Rust писал одно и то же под разными именами, берём больший. */
export const STAT_GROUPS = [
  ['pvp', 'PvP', [
    ['Убийства', 'kill_player'], ['Смерти', 'deaths'], ['К/Д', 'kd'], ['В голову', 'headshot|headshots'],
    ['Попал пулей', 'bullet_hit_player'], ['Выстрелил', 'bullet_fired'],
    ['Попал дробью', 'shotgun_hit_player'], ['Выстрелил из дробовика', 'shotgun_fired'], ['Попал стрелой', 'arrow_hit_player'], ['Выпустил стрел', 'arrow_fired|arrows_shot'],
    ['Ударов вблизи', 'melee_strikes'], ['Бросков оружия', 'melee_thrown'], ['Был ранен', 'wounded'], ['Поднял раненых', 'wounded_assisted'], ['Подняли его', 'wounded_healed'],
    ['Самоубийства', 'death_suicide'], ['Погиб сам от себя', 'death_selfinflicted'], ['Разбился', 'death_fall']]],
  ['res', 'Добыча', [
    ['Дерево', 'harvested_wood|harvest.wood'], ['Камень', 'harvested_stones|harvest.stones'], ['Металл', 'acquired_metal.ore|harvest.metal_ore'],
    ['Скрап', 'acquired_scrap'], ['Топливо', 'acquired_lowgradefuel'], ['Ткань', 'harvested_cloth|harvest.cloth'],
    ['Кожа', 'harvested_leather'], ['Сера', 'harvest.sulfur_ore'], ['Жир', 'harvest.fat_animal'], ['Кости', 'harvest.bone_fragments'],
    ['Разбил бочек', 'destroyed_barrels'], ['Ударов по руде', 'ORE_HIT'], ['Ударов по деревьям', 'TREE_HIT']]],
  ['build', 'Стройка', [
    ['Поставил блоков', 'placed_blocks'], ['Улучшил блоков', 'upgraded_blocks'], ['Провода', 'wires_connected'], ['Трубы', 'pipes_connected'],
    ['Шланги', 'hoses_connected'], ['Изучил чертежей', 'blueprint_studied'],
    ['Растяжки с банками', 'tincanalarms_wired'], ['Открывал шкаф', 'CUPBOARD_OPENED'], ['Открывал крафт', 'CRAFTING_OPENED']]],
  ['raid', 'Рейды', [
    ['Ракеты', 'rocket_fired'], ['Гранаты', 'grenades_thrown'], ['Убийства MLRS', 'mlrs_kills'], ['Пуль в постройки', 'bullet_hit_building'],
    ['Дроби в постройки', 'shotgun_hit_building'], ['Стрел в постройки', 'arrow_hit_building'], ['Рисовал на чужих базах', 'sprayed_enemy_base']]],
  ['pve', 'PvE', [
    ['Учёные', 'kill_scientist'], ['Медведи', 'kill_bear'], ['Волки', 'kill_wolf'], ['Кабаны', 'kill_boar'], ['Олени', 'kill_stag'], ['Задания', 'missions_completed'],
    ['Куры', 'kill_chicken'], ['Лошади', 'kill_horse'], ['Погиб от медведя', 'death_bear'], ['Погиб от волка', 'death_wolf'],
    ['Поймал рыбы', 'caught_anchovy+caught_herring+caught_sardine+caught_small_trout+caught_yellow_perch+caught_orange_roughy+caught_small_shark+caught_salmon+caught_catfish'],
    ['Запускал экскаватор', 'excavator_activated'], ['Был на мостике карго', 'cargoship_bridge_visits'], ['Садился на вертолётную площадку', 'helipad_landings'],
    ['Сдал машин в шредер', 'cars_shredded'], ['Выиграл в покер', 'won_hand_texas_holdem']]],
];
const NAMED = new Set(STAT_GROUPS.flatMap(([, , list]) => list).flatMap(([, k]) => k.split(/[|+]/)));

// Столбцы топа во вкладке «Вайп»
export const TOP = [['Убийства', 'kill_player'], ['Смерти', 'deaths'], ['К/Д', 'kd'],
  ['Дерево', 'harvested_wood|harvest.wood'], ['Камень', 'harvested_stones|harvest.stones'], ['Металл', 'acquired_metal.ore|harvest.metal_ore'],
  ['Сера', 'harvest.sulfur_ore'], ['Ткань', 'harvested_cloth|harvest.cloth'], ['Часы', 'hours']];

// Остальные счётчики Steam. Официальных русских названий нет, переводы примерные
const TARGETS = { bear: 'в медведя', boar: 'в кабана', stag: 'в оленя', wolf: 'в волка', horse: 'в лошадь', chicken: 'в курицу', corpse: 'в труп животного', playercorpse: 'в труп игрока', entity: 'в прочие объекты', sign: 'в табличку' };
const OTHER = {
  INVENTORY_OPENED: 'Открывал инвентарь', MAP_OPENED: 'Открывал карту', ITEM_EXAMINED: 'Осматривал предметы', item_drop: 'Выбросил предметов', bags_unclaimed: 'Убрал спальников',
  calories_consumed: 'Съел калорий', water_consumed: 'Выпил воды', pickup_category_food: 'Подобрал еды', pickup_category_food_Old: 'Подобрал еды (старый счёт)', STAT_EAT_COCONUT: 'Съел кокосов',
  comfort_duration: 'Время в уюте', cold_exposure_duration: 'Мёрз', hot_exposure_duration: 'Перегревался', radiation_exposure_duration: 'Время под радиацией',
  topology_road_duration: 'Время на дорогах', seconds_speaking: 'Говорил в голосовом чате',
  death_entity: 'Погиб от объектов и ловушек', bee_attacks_count: 'Атаки пчёл', snake_hazard_failed_count: 'Укусы змей', dweller_kills_while_moving: 'Убил обитателей туннелей на ходу', shark_speargun_kills: 'Убил акул из гарпуна',
  horse_mounted_count: 'Садился на лошадь', horse_distance_ridden: 'Проехал на лошади, м', horse_distance_ridden_km: 'Проехал на лошади, км', car_mounted_count: 'Садился в машину',
  boat_steering_wheel_mounted_count: 'Вставал за штурвал лодки', boat_steering_wheel_placed_count: 'Поставил штурвалов', kayak_distance_travelled: 'Проплыл на каяке, м',
  distance_in_water_mainland: 'Проплыл у материка, м', distance_in_water_deepsea: 'Проплыл в открытом море, м', STAT_LOOT_MAINLAND: 'Лутал на материке', STAT_LOOT_DEEPSEA: 'Лутал в открытом море',
  gesture_wave_count: 'Помахал рукой', waved_at_players: 'Помахал игрокам', recycled_cans: 'Переработал банок', scope_zoom_changed: 'Менял приближение прицела',
  spotlight_deployed_count: 'Поставил прожекторов', u_and_l_stairs_placed_count: 'Поставил угловых лестниц', projectile_fired: 'Всего выстрелов',
  InstrumentNotesPlayed: 'Сыграл нот', InstrumentNotesPlayedBinds: 'Сыграл нот с клавиш', InstrumentFullKeyboardMode: 'Играл на всей клавиатуре', notesplayed: 'Сыграл нот (старый счёт)',
  notesplayed_bass: 'Ноты на басу', notesplayed_cowbell: 'Ноты на колокольчике', notesplayed_drumkit: 'Ноты на барабанах', notesplayed_flute: 'Ноты на флейте', notesplayed_acousticguitar: 'Ноты на гитаре',
  notesplayed_jerrycanguitar: 'Ноты на гитаре из канистры', notesplayed_piano: 'Ноты на пианино', notesplayed_tambourine: 'Ноты на бубне', notesplayed_trumpet: 'Ноты на трубе', notesplayed_tuba: 'Ноты на тубе', notesplayed_xylophone: 'Ноты на ксилофоне',
  'harvest.humanmeat_raw': 'Человечина', 'harvest.wolfmeat_raw': 'Волчье мясо', 'harvest.skull_human': 'Черепа людей', 'harvest.skull_wolf': 'Черепа волков',
};
const HITS = { bullet: 'Попал пулей', arrow: 'Попал стрелой', shotgun: 'Попал дробью' };
export function statLabel(key) {
  if (OTHER[key]) return OTHER[key];
  const m = key.match(/^(bullet|arrow|shotgun)_hit_(\w+)$/);
  return m && TARGETS[m[2]] ? `${HITS[m[1]]} ${TARGETS[m[2]]}` : key.replace(/[_.]+/g, ' ').toLowerCase();
}
// Счётчики времени Steam ведёт в секундах
export const isTime = (key) => /_duration$|^seconds_/.test(key);

// Прирост с начала вайпа по каждому счётчику
export function gain(row) {
  const out = {};
  for (const [k, v] of Object.entries(row?.last || {})) out[k] = Math.max(0, v - (row.base?.[k] || 0));
  return out;
}
export function statOf(g, key) {
  if (key === 'hours') return g.rust_minutes == null ? null : g.rust_minutes / 60;
  if (key === 'kd') { const k = g.kill_player || 0, d = g.deaths || 0; return d ? k / d : k; }
  return key.split('+').reduce((sum, part) => sum + Math.max(...part.split('|').map((k) => g[k] || 0)), 0);
}
export const otherStats = (g) => Object.entries(g).filter(([k, v]) => v > 0 && k !== 'rust_minutes' && !NAMED.has(k))
  .map(([k, v]) => [statLabel(k), v, k]).sort(([a], [b]) => a.localeCompare(b, 'ru'));

export const OPEN_STATS = 'Чтобы открыть: Steam → «Редактировать профиль» → «Приватность» → «Доступ к игровой информации»: «Открытый».';
// Список игр Steam показывает, а Rust в нём нет: настройки приватности профиля тут ни при чём
export const noRust = (p) => p.steam_hours != null && p.rust_hours == null;
export const NO_RUST = 'Steam показывает другие игры этого аккаунта, но Rust среди них нет. Обычно Rust отмечен как приватная игра, взят через «Семью Steam» или лежит на другом аккаунте.';

const PRIVATE_STEP = 'Rust отмечен как приватная игра. В библиотеке Steam: правая кнопка на Rust → «Управление» → убрать отметку приватности.';
// Что мешает и что делать, по ответу проверки Steam
export function steamVerdict(r) {
  const make = (title, steps, letter) => ({ ok: false, title, steps, letter: letter && `Привет! Сайт клана не видит твою статистику Rust. ${letter}\nПотом открой свой профиль на сайте и нажми «Обновить данные Steam».` });
  if (r.games.state === 'hidden') return make(r.open ? 'Игровая информация закрыта' : 'Профиль Steam закрыт', [`${r.open ? '' : 'Сначала открыть сам профиль. '}${OPEN_STATS}`], `${r.open ? '' : 'Сначала открой сам профиль. '}${OPEN_STATS}`);
  if (!r.rust.listed) return make('Список игр открыт, но Rust в нём нет', [PRIVATE_STEP,
    'Rust взят у родственника через «Семью Steam». Тогда часы считаются, но в список игр аккаунта Rust не попадает, и сайт их не получит.',
    'Rust куплен на другом аккаунте. Тогда отвязать этот Steam, и пусть игрок привяжет тот, на котором играет.'],
    'Профиль открыт, но самого Rust в списке игр нет. Проверь в библиотеке Steam: правая кнопка на Rust → «Управление» → убрать отметку приватности. Если Rust на другом аккаунте или взят через «Семью Steam», напиши мне.');
  if (r.games.state === 'no_hours') return make('Игры видны, но часы скрыты', ['Steam → «Редактировать профиль» → «Приватность»: под «Доступом к игровой информации» снять галочку, которая всегда скрывает время в игре.'], 'Steam → «Редактировать профиль» → «Приватность»: под «Доступом к игровой информации» сними галочку, которая всегда скрывает время в игре.');
  if (r.stats.state === 'closed') return make('Часы видны, но статистику Rust Steam не отдаёт', [OPEN_STATS], OPEN_STATS);
  if (r.stats.state === 'empty') return make('Часы видны, но счётчиков Rust у аккаунта пока нет', ['Они появятся, когда игрок поиграет в Rust на этом аккаунте.']);
  if (r.stats.state === 'error') return make('Steam сейчас не ответил по статистике', ['Это сбой на стороне Steam. Проверить ещё раз через несколько минут.']);
  return { ok: true, title: 'Всё в порядке, данные обновлены', steps: ['Steam отдаёт и часы, и статистику Rust.'] };
}
