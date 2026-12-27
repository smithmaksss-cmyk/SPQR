import { Base, AppError } from './store.js';

// Пример с вымышленными людьми: ?demo. Ничего никуда не отправляет.
export class DemoStore extends Base {
  constructor(access) { super(); this.access = access; }

  async start() {
    const names = ['Маркус', 'Децим', 'Корнелия', 'Тит', 'Луций', 'Валерия', 'Гай Железный', 'Аврелий', 'Флавия', 'Секст', 'Публий', 'Кассия', 'Нерва', 'Квинт', 'Друз', 'Октавия', 'Руф', 'Сабина'];
    const back = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    const discord_roles = [['d0', 'Рекрут', '#2ecc71', 1], ['d5', 'Строитель', '#b24a32', 2], ['d1', 'Гражданин', '#ff0700', 3], ['d2', 'Сенатор', '#9e6bff', 4], ['d4', 'Модератор', '#2ecc71', 5], ['d3', 'Диктатор', '#f1c40f', 6]]
      .map(([id, name, color, position]) => ({ id, name, color, position, dangerous: id === 'd4', editable: position < 6 }));
    const ranks = [{ id: 'r1', name: 'Сенатор', color: '#e0b04a', sort: 0, discord_role_id: 'd2', access: 'viewer' }, { id: 'r2', name: 'Гражданин', color: '#b9a58c', sort: 1, discord_role_id: 'd1', access: 'viewer' }];
    const id = (i) => `1000000000000000${10 + i}`;
    const discord_members = [...names, 'Юлия', 'Гость', 'Марцелл'].map((nick, i) => ({
      id: id(i), nick, username: `user_${i}`, avatar_url: null, joined_at: back(9000 - i * 300),
      roles: i < 4 ? ['d2', 'd1', ...(i === 1 ? ['d4'] : [])] : i < 15 ? ['d1', ...(i % 4 ? [] : ['d5'])] : i === 18 ? ['d0'] : [],
    }));
    const servers = (i) => [
      { id: 's1', name: '[EU] Пример Вайп Четверг x2', hours: 41.5 + i, first: back(2000), last: back(3 + i * 7), online: i === 1 },
      { id: 's2', name: 'Пример Vanilla Main', hours: 210.2, first: back(9000), last: back(200 + i), online: false },
      { id: 's3', name: 'Пример Solo/Duo/Trio', hours: 12.8, first: back(4000), last: back(1500), online: false }];
    const base = (i, nickname, side) => ({
      id: `${side}${i}`, side, steam_id: `765611900000${10007 + i * 731}`, nickname, alias: null, note: null,
      rank_id: null, discord_id: null, discord_nick: null, in_discord: null, bm_id: null, bm_servers: null,
      persona_state: i % 3 ? 1 : 0, game_id: i % 4 === 1 ? '252490' : null, server_addr: i % 4 === 1 ? '203.0.113.7:28015' : null, server_name: i % 4 === 1 ? '[EU] Пример Вайп Четверг x2' : null,
      is_public: i !== 9, rust_hours: i === 9 ? null : 640 + i * 397, steam_hours: i === 9 ? null : 1900 + i * 611, steam_hours_2w: i === 9 ? null : (i * 17) % 90 + 0.5, rust_hours_2w: i === 9 ? null : (i * 13) % 70,
      vac_bans: 0, game_bans: i === 13 ? 1 : 0, days_since_ban: i === 13 ? 1240 : 0, synced_at: back(0), created_at: back(300 - i),
    });
    const players = names.map((n, i) => ({
      ...base(i, n, 'clan'), alias: i === 6 ? 'Железный' : null, rank_id: i < 4 ? 'r1' : i < 15 ? 'r2' : null, note: i === 2 ? 'Отвечает за электрику' : null,
      ...(i % 2 ? {} : { discord_id: id(i), discord_nick: n, in_discord: i !== 10 }),
    }));
    const blacklist = [
      { id: 'e1', steam_id: '76561190000060007', discord_id: null, name: 'Брут', steam_name: 'Brutus', discord_name: 'Брут', avatar_url: null, reason: 'Пример: открыл дверь чужому клану и унёс лут.', banned_at: back(900), banned_by: 'Маркус' },
      { id: 'e2', steam_id: '76561190000060738', discord_id: id(40), name: 'Катилина', steam_name: 'catilina', discord_name: null, avatar_url: null, reason: 'Пример: подговаривал уйти и забрать базу.', banned_at: back(4200), banned_by: 'Децим' }];
    Object.assign(players[1], { bm_id: '101', bm_name: 'Децим', bm_servers: servers(1), bm_synced_at: back(0.1) });
    const buildings = [{ id: 'b1', name: 'Главный дом', created_at: back(70) }, { id: 'b2', name: 'Ферма', created_at: back(50) }, { id: 'b3', name: 'Передовая база', created_at: back(9) }];
    const authorizations = [];
    const put = (b, list) => list.forEach((i, k) => authorizations.push({ building_id: b, player_id: `clan${i}`, created_at: back(69 - k * 2) }));
    put('b1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]); put('b2', [2, 5, 8]); put('b3', [0, 1, 4, 6, 7, 13]);
    const nameOf = Object.fromEntries(buildings.map((b) => [b.id, b.name]));
    const wipe_log = authorizations.map((a) => ({ player_id: a.player_id, building_id: a.building_id, building_name: nameOf[a.building_id], first_at: a.created_at }));
    wipe_log.push({ player_id: 'clan14', building_id: 'b1', building_name: 'Главный дом', first_at: back(66) });
    const wipes = [{ id: 'w1', server_name: 'Пример Vanilla Main', server_addr: '203.0.113.5:28015', started_at: back(830), ended_at: back(72) }, { id: 'w2', server_name: 'Пример Vanilla Long', server_addr: '203.0.113.7:28015', started_at: back(72), ended_at: null }];
    const tally = (i, k) => ({ kill_player: (i * 37 + k * 11) % 64, deaths: 9 + (i * 23 + k) % 41, headshot: (i * 19) % 33, bullet_hit_player: 90 + (i * 71) % 420, bullet_fired: 700 + (i * 977) % 5200, arrow_hit_player: i % 9, wounded: i % 12, wounded_assisted: i % 7,
      harvested_wood: 9000 + (i * 7919) % 88000, harvested_stones: 14000 + (i * 10007) % 120000, 'acquired_metal.ore': 6000 + (i * 6101) % 52000, 'harvest.sulfur_ore': 4000 + (i * 5077) % 61000, acquired_scrap: 300 + (i * 433) % 5200, harvested_cloth: (i * 211) % 1900, destroyed_barrels: (i * 31) % 300,
      placed_blocks: (i * 173) % 1400, upgraded_blocks: (i * 131) % 1100, wires_connected: i === 2 ? 212 : i % 4, blueprint_studied: i % 21, rocket_fired: i % 5 ? 0 : 8 + i, grenades_thrown: i % 14, kill_scientist: (i * 13) % 70, kill_bear: i % 6, kill_boar: i % 8, missions_completed: i % 4, MAP_OPENED: 200 + i * 9 });
    const stats = Object.fromEntries(wipes.map((w, k) => [w.id, names.map((_, i) => ({ wipe_id: w.id, player_id: `clan${i}`, base: {}, last: tally(i, k), since: i === 5 && !w.ended_at ? back(20) : w.started_at, updated_at: back(0.3) })).filter((_, i) => i !== 9 && i !== 16)]));
    [9, 16].forEach((i) => { players[i].stats_hidden = true; });
    players.push({ ...base(18, 'Марцелл', 'guest'), discord_id: id(20), discord_nick: 'Марцелл', in_discord: true });
    const me = { id: 'u1', display_name: 'Ты', access: this.access, manual: true, steam_id: '76561190000010007', created_at: back(400) };
    const profiles = [me, { id: 'u2', display_name: 'Децим', access: 'admin', manual: true, discord_id: id(1), created_at: back(300) }, { id: 'u3', display_name: 'Флавия', access: 'viewer', manual: false, discord_id: id(8), created_at: back(200) }, { id: 'u4', display_name: 'Незнакомец', access: 'pending', manual: false, discord_id: id(19), created_at: back(2) }];
    this.set({
      phase: 'ready', me, players, ranks, buildings, authorizations, wipe_log, profiles, discord_roles, discord_members, blacklist, wipes, stats,
      settings: { id: true, free_players: 4, mid_players: 6, mid_rate: 2, high_rate: 4, max_percent: 300, wipe_started_at: back(72), discord_guild_name: 'Пример', discord_synced_at: back(0.05), discord_error: null, discord_can_edit: true },
      pub: {
        site: { id: true, tagline: 'Клан в Rust', about: 'Здесь будет ваш рассказ о клане: чем живёте, на каких серверах играете и кого ищете.', join_url: null, wipe_time: null },
        news: [{ id: 'n1', title: 'Пример новости: новый вайп в четверг', body: 'Сбор за час до старта. Роли и задачи раздаём в голосовом канале.', published_at: back(20) },
          { id: 'n2', title: 'Пример новости: набор строителей', body: 'Нужны двое, кто умеет быстро поднимать базу.', published_at: back(190) }],
        channels: [{ id: 'c1', url: 'https://www.youtube.com/@example', title: 'Пример канала', avatar_url: null, sort: 0 }],
        videos: ['Рейд на рассвете', 'Как мы держали крышу', 'Первый день вайпа'].map((title, i) => ({ id: `demo${i}`, channel_id: 'c1', title, published_at: back(50 + i * 90) })),
      },
    });
  }

  hit(row, match) { return Object.entries(match).every(([k, v]) => row[k] === v); }
  rows(table) { return table in this.state.pub ? this.state.pub[table] : this.state[table]; }
  put(table, value) {
    if (table in this.state.pub) this.set({ pub: { ...this.state.pub, [table]: value } });
    else this.set({ [table]: value });
  }
  // То, что на настоящем сайте делает база: ранги и доступ по ролям
  recompute() {
    const s = this.state, members = new Map(s.discord_members.map((m) => [m.id, m]));
    const mapped = new Set(s.ranks.filter((r) => r.discord_role_id).map((r) => r.id));
    this.set({
      players: s.players.map((p) => {
        if (!p.discord_id) return p;
        const m = members.get(p.discord_id);
        const rank = s.ranks.find((r) => r.discord_role_id && m?.roles.includes(r.discord_role_id));
        return { ...p, in_discord: !!m, discord_nick: m?.nick ?? p.discord_nick, rank_id: rank ? rank.id : mapped.has(p.rank_id) ? null : p.rank_id };
      }),
      profiles: s.profiles.map((p) => {
        if (p.manual || p.access === 'owner') return p;
        const got = s.ranks.filter((r) => r.discord_role_id && members.get(p.discord_id)?.roles.includes(r.discord_role_id)).map((r) => r.access);
        return { ...p, access: got.includes('admin') ? 'admin' : got.includes('viewer') ? 'viewer' : 'pending' };
      }),
    });
  }
  async loadPublic() {}
  async signIn() { location.href = './'; }
  async signOut() { location.href = './'; }
  async insert(table, row) {
    const now = new Date().toISOString();
    const full = { id: crypto.randomUUID(), created_at: now, ...(table === 'news' ? { published_at: now } : {}), ...row };
    this.put(table, table === 'news' ? [full, ...this.rows(table)] : [...this.rows(table), full]);
    this.recompute();
    return [full];
  }
  async update(table, match, patch) {
    if (table === 'settings') return this.set({ settings: { ...this.state.settings, ...patch } });
    if (table === 'site') return this.put('site', { ...this.state.pub.site, ...patch });
    const rows = this.rows(table).map((r) => (this.hit(r, match) ? { ...r, ...patch } : r));
    this.put(table, table === 'ranks' ? rows.sort((x, y) => x.sort - y.sort) : rows);
    this.recompute();
  }
  async remove(table, match) { this.put(table, this.rows(table).filter((r) => !this.hit(r, match))); }
  async ban(who, reason) {
    const s = this.state, p = s.players.find((x) => x.steam_id === who.steam_id), m = s.discord_members.find((x) => x.id === who.discord_id);
    if (s.blacklist.some((e) => (who.steam_id && e.steam_id === who.steam_id) || (who.discord_id && e.discord_id === who.discord_id))) throw new AppError('Этот человек уже в списке врагов народа');
    this.set({ blacklist: [...s.blacklist, { id: crypto.randomUUID(), steam_id: who.steam_id || null, discord_id: who.discord_id || null, name: who.name, steam_name: p?.nickname, discord_name: m?.nick, avatar_url: null, reason, banned_at: new Date().toISOString(), banned_by: 'Ты' }] });
    if (p) await this.removePlayer(p.id);
  }
  async refreshMe() {
    const now = new Date().toISOString();
    this.set({ mine: { ...this.state.mine, player: { ...this.state.mine.player, synced_at: now, stats_at: now } } });
    return 'open';
  }
  linkSteam() { throw new AppError('В примере Steam не привязывается.'); }
  async loadMine() {
    const s = this.state, p = s.players[0], m = s.discord_members[0];
    this.set({ mine: { player: p, rank: s.ranks[0], member: { ...m, roles: s.discord_roles.filter((r) => m.roles.includes(r.id)).reverse() }, homes: ['Главный дом'], wipe: ['Главный дом', 'Передовая база'] } });
  }
  async addPlayers(ids) {
    const fresh = ids.filter((x) => !this.state.blacklist.some((e) => e.steam_id === x) && !this.state.players.some((p) => p.steam_id === x));
    const guests = this.state.players.filter((p) => p.side === 'guest' && ids.includes(p.steam_id));
    this.set({ players: [...this.state.players.map((p) => (guests.includes(p) ? { ...p, side: 'clan' } : p)), ...fresh.map((steam_id) => ({ id: crypto.randomUUID(), steam_id, side: 'clan', created_at: new Date().toISOString() }))] });
    return [...guests.map((p) => p.steam_id), ...fresh].map((steam_id) => ({ steam_id }));
  }
  async authorize(building_id, player_id) {
    const now = new Date().toISOString(), s = this.state;
    const log = s.wipe_log.some((r) => this.hit(r, { building_id, player_id })) ? s.wipe_log
      : [...s.wipe_log, { building_id, player_id, building_name: s.buildings.find((b) => b.id === building_id).name, first_at: now }];
    this.set({ authorizations: [...s.authorizations, { building_id, player_id, created_at: now }], wipe_log: log });
  }
  async removeBuilding(id) { await this.remove('buildings', { id }); await this.remove('authorizations', { building_id: id }); }
  async removePlayer(id) {
    await this.remove('players', { id });
    await this.remove('authorizations', { player_id: id });
    await this.remove('wipe_log', { player_id: id });
  }
  async startWipe(server) {
    const now = new Date().toISOString(), wid = crypto.randomUUID(), s = this.state;
    const old = s.wipes.find((w) => !w.ended_at);
    this.set({
      buildings: [], authorizations: [], wipe_log: [], settings: { ...s.settings, wipe_started_at: now },
      wipes: [...s.wipes.map((w) => (w.ended_at ? w : { ...w, ended_at: now })), { id: wid, server_name: server?.name || null, server_addr: server?.addr || null, started_at: now, ended_at: null }],
      stats: { ...s.stats, [wid]: s.stats[old.id].map((r) => ({ ...r, wipe_id: wid, base: r.last, since: now, updated_at: now })) },
    });
  }
  async findServers(q) {
    return ['Main', 'Long', 'Medium', 'Small', 'Mondays', 'Low Pop'].map((n, i) => ({ name: `Rustoria Пример ${n}`, addr: `203.0.113.${20 + i}:28010`, players: 320 - i * 48, max: 350 }))
      .filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  }
  async loadStats() {}
  async syncStats() {}
  async setAccess(id, access) {
    await this.update('profiles', { id }, access === 'auto' ? { manual: false } : { access, manual: true });
  }
  async setRole(member, role, on) {
    this.set({ discord_members: this.state.discord_members.map((m) => (m.id !== member ? m : { ...m, roles: on ? [...m.roles, role] : m.roles.filter((r) => r !== role) })) });
    this.recompute();
  }
  async resolveNames() { throw new AppError('В примере работают только SteamID цифрами.'); }
  async syncSteam() { return { skipped: true }; }
  async syncBm() {}
  async syncYoutube() {}
  async syncDiscord() { this.set({ settings: { ...this.state.settings, discord_synced_at: new Date().toISOString() } }); }
}
