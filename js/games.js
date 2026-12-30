import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { store, fail, PageHead, smooth } from './ui.js';
import { fmt, plural, playerName, people, OPEN_STATS, roster, sumStats, accountsWord } from './logic.js';
import { Board } from './board.js';
import { PlayerStats } from './wipe.js';
import { DotaGuide, DotaHelp } from './dota.js';

export const TOPS = [['wipe', 'Rust'], ['wipe/cs', 'CS2'], ['wipe/dota', 'Dota 2'], ['wipe/all', 'Все игры'], ['wipe/recap', 'Итоги вайпа']];

const whole = (n) => Math.round(n).toLocaleString('ru-RU');
const pct = (a, b) => (b ? (100 * a) / b : null);
const per = (a, b) => (b ? a / b : a || 0);
const hrs = (min) => (min == null ? null : min / 60);
const share = (n) => `${Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
const inHours = (min) => `${min < 600 ? fmt(Math.round(min / 6) / 10) : whole(min / 60)} ч`;

// Звания Dota 2 приходят числом: десятки это звание, единицы звёзды
const MEDALS = ['', 'Рекрут', 'Страж', 'Рыцарь', 'Герой', 'Легенда', 'Властелин', 'Божество', 'Титан'];
export function medal(rank) {
  const name = MEDALS[Math.floor(rank / 10)];
  return !name ? 'Без звания' : rank >= 80 || !(rank % 10) ? name : `${name} ${rank % 10}`;
}

const CS_COLS = [['Убийства', 'kills'], ['К/Д', 'kd'], ['В голову', 'hs'], ['Точность', 'acc'], ['Матчи', 'matches'], ['Победы', 'won'], ['MVP', 'mvps'], ['Часы', 'hours']];
const DOTA_COLS = [['Звание', 'rank'], ['Матчи', 'matches'], ['Победы', 'won'], ['KDA', 'kda'], ['Убийства', 'k'], ['Смерти', 'd'], ['Помощь', 'a'], ['GPM', 'gpm'], ['XPM', 'xpm'], ['Часы в матчах', 'hours']];
const ALL_COLS = [['Всего часов', 'total'], ['За 2 недели', 'recent'], ['Rust', 'rust'], ['CS2', 'cs'], ['Dota 2', 'dota'], ['Запускал игр', 'played']];

const csOf = (s, min) => ({
  kills: s?.total_kills, kd: s && per(s.total_kills || 0, s.total_deaths), hs: s && pct(s.total_kills_headshot || 0, s.total_kills), acc: s && pct(s.total_shots_hit || 0, s.total_shots_fired),
  matches: s && (s.total_matches_played || 0), won: s && pct(s.total_matches_won || 0, s.total_matches_played), mvps: s && (s.total_mvps || 0), hours: hrs(min),
});
// Часы берём из матчей: Steam часы Dota 2 не отдаёт
const dotaOf = (s) => {
  // Бывает видно только звание, а матчи закрыты
  const a = s?.avg || {}, n = s?.win == null ? null : s.win + s.lose;
  return { rank: s && (s.rank || 0), place: s?.place, matches: n, won: n == null ? null : pct(s.win, n), kda: s && a.kills != null ? per(a.kills + a.assists, a.deaths) : null, k: a.kills, d: a.deaths, a: a.assists, gpm: a.gold_per_min, xpm: a.xp_per_min, hours: (s?.sum?.duration ?? s?.duration) / 3600 || null };
};
const allOf = (l) => ({ total: hrs(l.total_minutes), recent: hrs(l.recent_minutes), rust: hrs(l.rust_minutes), cs: hrs(l.cs_minutes), dota: hrs(l.dota_minutes), played: l.played });

const PCT = new Set(['hs', 'acc', 'won']), TENTH = new Set(['k', 'd', 'a', 'recent']);
const show = (k, v) => (k === 'rank' ? medal(v) : PCT.has(k) ? share(v) : k === 'kd' || k === 'kda' ? fmt(v) : TENTH.has(k) ? Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : whole(v));

const DOTA_OPEN = 'Чтобы открыть: Dota 2 → шестерёнка → «Настройки» → «Сообщество» → «Общедоступная история матчей».';
const PAGES = {
  cs: { title: 'Топ по CS2', lead: 'Статистика за всё время из Steam.', cols: CS_COLS, start: 'kills', of: csOf, min: 'cs_minutes', name: 'CS2', foot: 'Steam складывает все режимы вместе, включая бой насмерть и CS:GO, поэтому цифры отличаются от сайтов, которые считают только рейтинговые матчи.', hidden: OPEN_STATS },
  dota: { title: 'Топ по Dota 2', lead: 'Звание, победы и средние цифры за матч.', cols: DOTA_COLS, start: 'rank', of: dotaOf, min: 'dota_minutes', name: 'Dota 2', foot: 'Матчи считает OpenDota: Steam статистику Dota 2 не отдаёт. Входят все режимы, и Turbo тоже: там золото и опыт идут быстрее, поэтому GPM и XPM выше.', hidden: DOTA_OPEN },
  all: { title: 'Топ по часам', lead: 'Сколько каждый наиграл во всех играх Steam.', cols: ALL_COLS, start: 'total' },
};

const together = (l) => (l.length === 1 ? l[0] : { ...sumStats(l), played: Math.max(...l.map((x) => x.played || 0)) });

export function GamesTop({ st, kind, open }) {
  const page = PAGES[kind];
  useEffect(() => { store.loadGamesTop().catch(fail); store.syncGames().catch(() => {}); }, []);
  const data = st.gamesTop;
  const libs = new Map((data?.libs || []).map((l) => [l.player_id, l]));
  const stats = new Map((data?.[kind] || []).map((r) => [r.player_id, r]));
  const crew = roster(st.players).map((p) => { const own = [p, ...(p.more || [])], l = own.map((x) => libs.get(x.id)).filter((x) => x && !x.hidden); return { p, own, lib: l.length ? together(l) : null }; });
  // Dota 2 бывает не видна в списке игр Steam, а матчи у OpenDota есть
  const list = crew.filter((x) => (kind === 'all' ? x.lib : x.lib?.[page.min] > 0 || x.own.some((o) => { const s = stats.get(o.id); return s?.status === 'ok' || s?.stats?.rank; }))).map(({ p, own, lib }) => {
    const sub = own.length > 1 && accountsWord(own.length);
    if (kind === 'all') return { p, sub, g: allOf(lib) };
    const rows = own.map((x) => stats.get(x.id)).filter(Boolean), ok = rows.filter((r) => r.status === 'ok').map((r) => r.stats);
    // Счётчики CS2 складываются, а звание и средние Dota 2 берём с аккаунта, где больше матчей
    const rank = kind === 'dota' && rows.find((r) => r.stats?.rank)?.stats, best = !ok.length ? rank || null : kind === 'cs' ? sumStats(ok) : ok.reduce((a, b) => (b.win + b.lose > a.win + a.lose ? b : a));
    return { p, sub: sub || (!ok.length && rank && 'Матчи закрыты'), closed: !ok.length && rows.some((r) => r.status === 'hidden'), g: page.of(best, lib?.[page.min]) };
  });
  const closed = list.filter((x) => x.closed);
  // Матчей не видно совсем: играет ли человек, узнать нельзя
  const unseen = kind === 'dota' && data ? crew.filter((x) => !list.some((y) => y.p === x.p)) : [];
  const self = st.me.steam_id && crew.find((x) => x.own.some((o) => o.steam_id === st.me.steam_id)), out = kind === 'dota' && data && (!self || unseen.includes(self) || closed.some((x) => x.p === self.p));
  // Подсказка остаётся на экране и после удачной проверки, чтобы человек увидел ответ
  const [guide, setGuide] = useState(false), [help, setHelp] = useState(false);
  useEffect(() => { if (out) setGuide(true); }, [out]);
  const noHours = crew.filter((x) => !x.lib && x.own.some((o) => libs.get(o.id)?.hidden)).map((x) => x.p);
  return html`<section>
    <${PageHead} title=${page.title} lead=${page.lead} nav=${TOPS} current=${`wipe/${kind}`}>${kind === 'dota' && html`<button type="button" class="btn" onClick=${() => setHelp(true)}>Как попасть в топ</button>`}</${PageHead}>
    ${kind === 'dota' && (guide || out) && html`<${DotaGuide} own=${self?.own || []} />`}
    ${help && html`<${DotaHelp} onClose=${() => setHelp(false)} />`}
    <${Board} key=${kind} all=${list} cols=${page.cols} valueOf=${(g, k) => g[k]} show=${show} start=${page.start} open=${open} unknown="Данные закрыты"
      empty=${!data ? 'Загрузка…' : kind === 'all' ? 'Пока никого. Часы появятся, когда в Steam откроют игровую информацию.' : `Пока никто из списка не играл в ${page.name}, или часы скрыты в Steam.`} />
    <div class="stats-foot">
      <p class="muted">${page.foot ? `${page.foot} ` : ''}Обновляется несколько раз в день.</p>
      ${closed.length > 0 && html`<p><strong>Статистика ${page.name} закрыта: ${people(closed.length)}.</strong> ${closed.slice(0, 30).map((x) => playerName(x.p)).join(', ')}. ${page.hidden}</p>`}
      ${unseen.length > 0 && html`<p><strong>Матчей не видно: ${people(unseen.length)}.</strong> ${unseen.slice(0, 30).map((x) => playerName(x.p)).join(', ')}. Либо человек не играет в Dota 2 с этого Steam, либо закрыл историю матчей. ${closed.length ? '' : page.hidden}</p>`}
      ${kind === 'all' && noHours.length > 0 && html`<p><strong>Нет в топе, часы скрыты: ${people(noHours.length)}.</strong> ${noHours.slice(0, 30).map(playerName).join(', ')}. ${OPEN_STATS}</p>`}
    </div>
  </section>`;
}

/* Профиль: Rust, CS2, Dota 2 и все игры */
const Figures = ({ list }) => html`<dl class="figures">${list.filter(([, v]) => v != null).map(([label, v]) => html`<div key=${label}><dd>${v}</dd><dt>${label}</dt></div>`)}</dl>`;
const Group = ({ title, list }) => {
  const rows = list.filter(([, v]) => v != null && v !== 0 && v !== '0');
  return rows.length ? html`<section><h4>${title}</h4><dl>${rows.map(([label, v]) => html`<div key=${label}><dt>${label}</dt><dd>${typeof v === 'number' ? whole(v) : v}</dd></div>`)}</dl></section>` : null;
};

const GUNS = { ak47: 'AK-47', m4a1: 'M4A4 и M4A1-S', awp: 'AWP', deagle: 'Desert Eagle', hkp2000: 'USP-S и P2000', glock: 'Glock-18', famas: 'FAMAS', galilar: 'Galil AR', aug: 'AUG', sg556: 'SG 553', ssg08: 'SSG 08', scar20: 'SCAR-20', g3sg1: 'G3SG1', p90: 'P90', mp7: 'MP7', mp9: 'MP9', mac10: 'MAC-10', ump45: 'UMP-45', bizon: 'ПП-19 Бизон', nova: 'Nova', xm1014: 'XM1014', mag7: 'MAG-7', sawedoff: 'Sawed-Off', negev: 'Negev', m249: 'M249', p250: 'P250', elite: 'Dual Berettas', fiveseven: 'Five-SeveN', tec9: 'Tec-9', knife: 'Нож', hegrenade: 'Осколочная граната', molotov: 'Молотов', taser: 'Zeus x27' };
const mapName = (k) => k.replace(/^(de|cs|ar)_/, '').replace(/^./, (c) => c.toUpperCase()).replace('Dust2', 'Dust II').replace('Cbble', 'Cobblestone');

function Cs({ s, min }) {
  const g = csOf(s, min);
  const guns = Object.entries(GUNS).map(([k, label]) => [label, s[`total_kills_${k}`] || 0]).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maps = Object.keys(s).filter((k) => /^total_rounds_map_(de|cs)_/.test(k)).map((k) => k.slice(17)).map((m) => [m, s[`total_rounds_map_${m}`], s[`total_wins_map_${m}`] || 0])
    .filter(([, n]) => n >= 30).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return html`<${Figures} list=${[['Часы', whole(g.hours)], ['К/Д', fmt(g.kd)], ['Убийств в голову', g.hs != null && share(g.hs)], ['Побед в матчах', g.won != null && share(g.won)]]} />
    <div class="stat-cols">
      <${Group} title="Бой" list=${[['Убийства', s.total_kills], ['Смерти', s.total_deaths], ['Убийств в голову', s.total_kills_headshot], ['Точность', g.acc && share(g.acc)], ['Выстрелил', s.total_shots_fired], ['Попал', s.total_shots_hit], ['Урон', s.total_damage_done], ['Убил ослеплённых', s.total_kills_enemy_blinded], ['Убил чужим оружием', s.total_kills_enemy_weapon]]} />
      <${Group} title="Матчи" list=${[['Сыграл', s.total_matches_played], ['Выиграл', s.total_matches_won], ['Раунды', s.total_rounds_played], ['Выиграл раундов', s.total_wins], ['Пистолетных побед', s.total_wins_pistolround], ['MVP', s.total_mvps]]} />
      <${Group} title="Команда" list=${[['Заложил бомб', s.total_planted_bombs], ['Обезвредил бомб', s.total_defused_bombs], ['Спас заложников', s.total_rescued_hostages], ['Подарил оружие', s.total_weapons_donated], ['Заработал, $', s.total_money_earned]]} />
      <${Group} title="Убийства по оружию" list=${guns} />
      <${Group} title="Карты: раунды и победы" list=${maps.map(([m, n, w]) => [mapName(m), `${whole(n)}, ${share(pct(w, n))}`])} />
    </div>
    <p class="muted games-note">${PAGES.cs.foot}</p>`;
}

function Dota({ s }) {
  const g = dotaOf(s), a = s.avg || {};
  const one = (v) => v != null && Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  return html`<${Figures} list=${[['Звание', s.rank ? medal(s.rank) : 'Нет'], ['Побед', share(g.won)], ['KDA', g.kda != null && fmt(g.kda)], ['Часов в матчах', g.hours && whole(g.hours)]]} />
    <div class="stat-cols">
      <${Group} title="Матчи" list=${[['Всего', g.matches], ['Победы', s.win], ['Поражения', s.lose], ['Место в таблице лидеров', s.place], ['Средняя длина', a.duration && `${Math.round(a.duration / 60)} мин`]]} />
      <${Group} title="В среднем за матч" list=${[['Убийства', one(a.kills)], ['Смерти', one(a.deaths)], ['Помощь', one(a.assists)], ['Золото в минуту (GPM)', a.gold_per_min], ['Опыт в минуту (XPM)', a.xp_per_min], ['Добито крипов', a.last_hits], ['Не отдано крипов', one(a.denies)], ['Уровень', one(a.level)]]} />
      <${Group} title="Урон за матч" list=${[['По героям', a.hero_damage], ['По постройкам', a.tower_damage], ['Лечение', a.hero_healing]]} />
      <${Group} title="Любимые герои" list=${(s.heroes || []).map((h) => [h.name, `${whole(h.games)}, побед ${Math.round(pct(h.win, h.games))}%`])} />
    </div>
    <p class="muted games-note">${PAGES.dota.foot}</p>`;
}

const SHOWN = 15;
function Thumb({ id }) {
  const [broken, setBroken] = useState(false);
  return html`<span class="game-pic">${!broken && html`<img src=${`https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/capsule_184x69.jpg`} alt="" loading="lazy" width="92" height="35" onError=${() => setBroken(true)} />`}</span>`;
}
function Library({ lib }) {
  const [more, setMore] = useState(false);
  const top = lib.games[0]?.min || 1;
  return html`<${Figures} list=${[['Всего часов', whole(lib.total_minutes / 60)], ['Суток подряд', whole(lib.total_minutes / 1440)], ['За 2 недели', inHours(lib.recent_minutes || 0)], [`${plural(lib.played, 'Игра', 'Игры', 'Игр')} запускал`, whole(lib.played)]]} />
    <ol class="library">${lib.games.slice(0, more ? undefined : SHOWN).map((g) => html`<li key=${g.id}><${Thumb} id=${g.id} />
      <span class="game-text"><span class="game-name">${g.name}</span><span class="game-bar"><i style=${{ width: `${Math.max(.5, (100 * g.min) / top)}%` }}></i></span></span>
      <span class="game-hours"><b>${inHours(g.min)}</b><small>${g.two > 0 ? `за 2 недели ${inHours(g.two)}` : g.last > 0 ? `играл ${new Date(g.last * 1000).toLocaleDateString('ru-RU')}` : ''}</small></span></li>`)}</ol>
    ${lib.games.length > SHOWN && !more && html`<button class="btn" onClick=${() => setMore(true)}>Показать все игры (${lib.games.length})</button>`}`;
}

const KINDS = [['rust', 'Rust'], ['cs', 'CS2'], ['dota', 'Dota 2'], ['all', 'Все игры']];
export function PlayerGames({ st, p }) {
  const [kind, setKind] = useState('rust');
  useEffect(() => { store.loadPlayerGames(p.id).catch(fail); }, [p.id]);
  const data = st.playerGames[p.id];
  const lib = data?.lib, stat = data?.[kind];
  let body;
  if (kind === 'rust') body = html`<${PlayerStats} st=${st} p=${p} />`;
  else if (!data) body = html`<p class="muted">Загрузка…</p>`;
  else if (!lib) body = html`<p class="muted">Данные ещё не загружены. Обычно это занимает до 15 минут.</p>`;
  else if (kind === 'dota' && stat?.status === 'ok') body = html`<${Dota} s=${stat.stats} />`;
  else if (kind === 'dota' && stat?.stats?.rank) body = html`<${Figures} list=${[['Звание', medal(stat.stats.rank)]]} /><p class="muted">Видно только звание, история матчей закрыта. ${DOTA_OPEN}</p>`;
  else if (lib.hidden) body = html`<p class="muted">Steam не показывает часы и игры. ${OPEN_STATS}</p>`;
  else if (kind === 'all') body = html`<${Library} lib=${lib} />`;
  else {
    const page = PAGES[kind], min = lib[page.min];
    body = !min ? html`<p class="muted">${kind === 'dota' ? `Матчей Dota 2 на этом аккаунте не видно. Если они есть, их нужно открыть. ${page.hidden}` : `На этом аккаунте Steam в ${page.name} не играл.`}</p>`
      : stat?.status === 'ok' ? html`<${kind === 'cs' ? Cs : Dota} s=${stat.stats} min=${min} />`
      : html`<${Figures} list=${[['Часы', whole(min / 60)]]} /><p class="muted">${stat ? `Подробная статистика ${page.name} закрыта. ${page.hidden}` : 'Подробная статистика ещё загружается.'}</p>`;
  }
  return html`<div class="player-games"><div class="segments" role="group" aria-label="Игра">${KINDS.map(([k, label]) => html`<button type="button" key=${k} aria-pressed=${kind === k} onClick=${() => smooth(() => setKind(k))}>${label}</button>`)}</div><div class="games-body" key=${kind}>${body}</div></div>`;
}
