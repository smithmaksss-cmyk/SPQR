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

export const playerName = (p) => p.alias || p.nickname || p.discord_nick || p.steam_id;
export const playerAvatar = (p) => p.avatar_url || p.discord_avatar_url;

const norm = (s) => (s || '').toLowerCase().replaceAll('ё', 'е');

export function matchPlayer(p, query) {
  const q = norm(query.trim());
  if (!q) return true;
  const asSteam = parseSteam(query);
  if (asSteam?.id) return p.steam_id === asSteam.id;
  return norm(p.nickname).includes(q) || norm(p.alias).includes(q) || norm(p.discord_nick).includes(q) || p.steam_id.includes(q)
    || (p.discord_id || '').includes(q) || norm(p.enemy_clan).includes(q);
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
  if (p.game_name || p.game_id) return { kind: 'on', text: p.game_name ? `Играет в ${p.game_name}` : 'В другой игре' };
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
export const fmtDay = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
export const fmtDate = (d) => new Date(d).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
