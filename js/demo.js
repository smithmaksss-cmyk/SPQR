import { Base, AppError, moved } from './store.js';

// Пример с вымышленными людьми: ?demo. Ничего никуда не отправляет.
export class DemoStore extends Base {
  // role: кем смотрим. no-steam: свой человек без Steam, no-steam-out: чужой
  constructor(role) {
    super();
    const m = /^no-(google|discord|steam|telegram)(-out)?$/.exec(role || '');
    this.miss = m?.[1] || (role === 'nogoogle' ? 'google' : null); this.out = !!m?.[2]; this.role = role;
    this.access = m || role === 'noclan' ? 'half' : ['guest', 'terms', 'senator'].includes(role) ? 'viewer' : ['viewer', 'admin', 'recruit', 'reserve', 'new', 'half', 'nogoogle'].includes(role) ? role : 'owner';
  }

  async start() {
    const names = ['Маркус', 'Децим', 'Корнелия', 'Тит', 'Луций', 'Валерия', 'Гай Железный', 'Аврелий', 'Флавия', 'Секст', 'Публий', 'Кассия', 'Нерва', 'Квинт', 'Друз', 'Октавия', 'Руф', 'Сабина'];
    const back = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    const discord_roles = [['d0', 'Рекрут', '#2ecc71', 1], ['d5', 'Строитель', '#b24a32', 2], ['d7', 'Резерв', '#8d93a1', 2.5], ['d1', 'Гражданин', '#ff0700', 3], ['d2', 'Сенатор', '#9e6bff', 4], ['d4', 'Модератор', '#2ecc71', 5], ['d3', 'Диктатор', '#f1c40f', 6]]
      .map(([id, name, color, position]) => ({ id, name, color, position, dangerous: id === 'd4', editable: position < 6 }));
    const ranks = [{ id: 'r1', name: 'Сенатор', color: '#e0b04a', sort: 0, discord_role_id: 'd2', access: 'viewer' }, { id: 'r2', name: 'Гражданин', color: '#b9a58c', sort: 1, discord_role_id: 'd1', access: 'viewer' }, { id: 'r3', name: 'Рекрут', color: '#8fa36b', sort: 3, discord_role_id: 'd0', access: null }, { id: 'r4', name: 'Резерв', color: '#8d93a1', sort: 4, discord_role_id: 'd7', access: null }];
    const id = (i) => `1000000000000000${10 + i}`;
    const discord_members = [...names, 'Юлия', 'Гость', 'Марцелл'].map((nick, i) => ({
      id: id(i), nick, username: `user_${i}`, avatar_url: null, joined_at: back(9000 - i * 300),
      roles: i < 4 ? ['d2', 'd1', ...(i === 1 ? ['d4'] : [])] : i < 15 ? ['d1', ...(i % 4 ? [] : ['d5'])] : i === 18 ? ['d0'] : i === 16 || i === 15 ? ['d7'] : [],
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
      vac_bans: 0, game_bans: i === 13 ? 1 : 0, days_since_ban: i === 13 ? 1240 : 0, synced_at: back(11), hours_synced_at: back(3), created_at: back(300 - i),
    });
    const players = names.map((n, i) => ({
      ...base(i, n, 'clan'), alias: i === 6 ? 'Железный' : null, rank_id: i < 4 ? 'r1' : i < 15 ? 'r2' : null, note: i === 2 ? 'Отвечает за электрику' : null,
      ...(i % 2 ? {} : { discord_id: id(i), discord_nick: n, in_discord: i !== 10 }),
    }));
    const blacklist = [
      { id: 'e1', steam_id: '76561190000060007', discord_id: null, name: 'Брут', steam_name: 'Brutus', discord_name: 'Брут', avatar_url: null, bm_id: '1000001', accounts: [{ steam_id: '76561190000070001', bm_id: '1000002' }, { bm_id: '1000003' }], nicks: ['Старый Брут', 'brutus_2'], kind: 'enemy', reason: 'Пример: открыл дверь чужому клану и унёс лут. Видео: https://www.youtube.com/watch?v=example', banned_at: back(900), banned_by: 'Маркус' },
      { id: 'e2', steam_id: '76561190000060738', discord_id: id(40), name: 'Катилина', steam_name: 'catilina', discord_name: null, avatar_url: null, bm_id: null, accounts: [], nicks: [], kind: 'doubt', reason: 'Пример: подговаривал уйти и забрать базу.', banned_at: back(4200), banned_by: 'Децим' }];
    Object.assign(players[1], { bm_id: '101', bm_name: 'Децим', bm_servers: servers(1), bm_synced_at: back(0.1) });
    const buildings = [{ id: 'b1', name: 'Главный дом', created_at: back(70) }, { id: 'b2', name: 'Ферма', created_at: back(50) }, { id: 'b3', name: 'Передовая база', created_at: back(9) }];
    const authorizations = [];
    const put = (b, list) => list.forEach((i, k) => authorizations.push({ building_id: b, player_id: `clan${i}`, created_at: back(69 - k * 2) }));
    put('b1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]); put('b2', [2, 5, 8]); put('b3', [0, 1, 4, 6, 7, 13]);
    const nameOf = Object.fromEntries(buildings.map((b) => [b.id, b.name]));
    const wipe_log = authorizations.map((a) => ({ player_id: a.player_id, building_id: a.building_id, building_name: nameOf[a.building_id], first_at: a.created_at }));
    wipe_log.push({ player_id: 'clan14', building_id: 'b1', building_name: 'Главный дом', first_at: back(66) });
    const wipes = [{ id: 'w1', started_at: back(830), ended_at: back(72) }, { id: 'w2', started_at: back(72), ended_at: null }];
    const tally = (i, k) => ({ kill_player: (i * 37 + k * 11) % 64, deaths: 9 + (i * 23 + k) % 41, headshot: (i * 19) % 33, bullet_hit_player: 90 + (i * 71) % 420, bullet_fired: 700 + (i * 977) % 5200, arrow_hit_player: i % 9, wounded: i % 12, wounded_assisted: i % 7,
      harvested_wood: 9000 + (i * 7919) % 88000, harvested_stones: 14000 + (i * 10007) % 120000, 'acquired_metal.ore': 6000 + (i * 6101) % 52000, acquired_scrap: 300 + (i * 433) % 5200, harvested_cloth: (i * 211) % 1900, destroyed_barrels: (i * 31) % 300,
      placed_blocks: (i * 173) % 1400, upgraded_blocks: (i * 131) % 1100, wires_connected: i === 2 ? 212 : i % 4, blueprint_studied: i % 21, rocket_fired: i % 5 ? 0 : 8 + i, grenades_thrown: i % 14, kill_scientist: (i * 13) % 70, kill_bear: i % 6, kill_boar: i % 8, missions_completed: i % 4, MAP_OPENED: 200 + i * 9, bullet_hit_bear: i * 3, cold_exposure_duration: 900 + i * 4000, seconds_speaking: i * 37, ...(i === 7 ? {} : { rust_minutes: 300 + (i * 611) % 3400 }) });
    const stats = Object.fromEntries(wipes.map((w, k) => [w.id, names.map((_, i) => ({ wipe_id: w.id, player_id: `clan${i}`, base: tally(i, k + 3), last: Object.fromEntries(Object.entries(tally(i, k + 3)).map(([c, v]) => [c, v + (tally(i, k)[c] || 0)])), since: i === 5 && !w.ended_at ? back(20) : w.started_at, updated_at: back(0.3) })).filter((_, i) => i !== 9 && i !== 16)]));
    [9, 16].forEach((i) => { players[i].stats_hidden = true; });
    Object.assign(players[16], { rust_hours: null, rust_hours_2w: null });
    players.push({ ...base(21, 'Маркус второй', 'clan'), main_id: players[0].id, discord_id: players[0].discord_id, rank_id: 'r1' });
    for (const w of wipes) stats[w.id].push({ wipe_id: w.id, player_id: players[players.length - 1].id, base: tally(21, 2), last: Object.fromEntries(Object.entries(tally(21, 2)).map(([c, v]) => [c, v + 5])), since: w.started_at, updated_at: back(0.3) });
    players.push({ ...base(18, 'Марцелл', 'guest'), discord_id: id(20), discord_nick: 'Марцелл', in_discord: true });
    const chats = [{ id: 'c1', channel_id: '200000000000000001', name: 'Гражданский чат', role_ids: ['d1'], sort: 0 }, { id: 'c2', channel_id: '200000000000000002', name: 'Штаб', role_ids: ['d1'], sort: 1, tab: false }, { id: 'c3', channel_id: '200000000000000003', name: 'Сенат', role_ids: ['d2'], sort: 2 }, { id: 'c4', channel_id: '200000000000000005', name: 'Рекруты', role_ids: ['d0', 'd1'], sort: 3 }, { id: 'c5', channel_id: '200000000000000006', name: 'Резерв', role_ids: ['d7', 'd1'], sort: 4 }];
    const applications = [{ id: 'a1', created_at: back(5), status: 'new', steam_id: '76561190000080001', profile_id: 'u4', answers: { full_name: 'Пример Примеров', invited: 'Децим', phone: '+7 000 000-00-00', age: '25', hours: '3200', servers: 'Официальные', clans: 'Да, в двух', loot: 'Приятный тиммейт', daily: '4 часа', nick: 'Траян', zone: '+0', steam_url: 'https://steamcommunity.com/profiles/76561190000080001' } }];
    const chronicle = [
      { id: 'h1', title: 'Пример: вайп, на котором мы держали карьер', body: 'Стартовали ввосьмером и к вечеру поставили главный дом у карьера. Первую ночь отбивались от соседей с востока, утром сделали вылазку и забрали их ферму.\n\nНа третий день пришёл соседний клан, двенадцать человек. Крышу держали Децим и Кассия, остальные чинили стены. Отбились, потеряв только внешнее кольцо.\n\nЗапомнилось: печь, забытая у чужой двери, работала на нас ещё два дня.', pictures: ['img/testudo.webp', 'img/testudo-m.webp'], author_id: 'u2', author_name: 'Децим', author_avatar: null, created_at: back(60), edited_at: null },
      { id: 'h2', title: 'Пример: короткий вайп перед праздниками', body: 'Играли вчетвером, без спешки. Поставили маленькую базу у маяка, выбили чертежи и проверили новую схему ловушек.\n\nСхема сработала дважды.', author_id: 'u1', author_name: 'Ты', author_avatar: null, created_at: back(780), edited_at: null }].reverse();
    const chronicle_comments = [['h1', 'u3', 'Флавия', 'Крыша без Кассии бы не выстояла.', 55], ['h1', 'u5', 'Тит', 'Печь у двери: лучшая инвестиция вайпа.', 52], ['h1', 'u6', 'Секст', 'В следующий раз ставим два внешних кольца сразу.', 50], ['h1', 'u1', 'Ты', 'Согласен, камня хватало.', 48], ['h2', 'u2', 'Децим', 'Ловушки оставляем в общей схеме.', 700]]
      .map(([entry_id, author_id, author_name, body, h], i) => ({ id: `k${i}`, entry_id, author_id, author_name, author_avatar: null, body, created_at: back(h) })).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const me = { id: 'u1', display_name: 'Ты', agreed_at: back(400), agreed_version: '2026-12-31', access: this.access, manual: true, steam_id: '76561190000010007', created_at: back(400) };
    const profiles = [me, { id: 'u2', display_name: 'Децим', access: 'admin', manual: true, discord_id: id(1), created_at: back(300) }, { id: 'u3', display_name: 'Флавия', access: 'viewer', manual: false, steam_id: players[16].steam_id, discord_id: id(8), created_at: back(200) }, { id: 'u4', display_name: 'Незнакомец', access: 'pending', manual: false, discord_id: id(19), created_at: back(2) }, { id: 'u8', display_name: 'Агриппа', access: 'pending', manual: false, created_at: back(1) }];
    this.set({
      phase: 'ready', me, players: this.access === 'viewer' ? players.map(({ persona_state, game_id, server_addr, server_name, bm_servers, ...p }) => p) : players, ranks, buildings, authorizations, wipe_log, profiles, discord_roles, discord_members, blacklist: this.access === 'viewer' ? [] : blacklist, wipes, stats, chats, applications: this.access === 'owner' ? applications : [],
      settings: { id: true, free_players: 4, mid_players: 6, mid_rate: 2, high_rate: 4, max_percent: 300, wipe_started_at: back(72), discord_guild_name: 'Пример', discord_synced_at: back(0.05), discord_error: null, discord_can_edit: true, discord_can_ban: true, citizen_role_id: 'd1', reserve_role_id: 'd7', recruit_role_id: 'd0', senate_role_id: 'd2' },
      links: this.access === 'viewer' ? { tg_clan: 'https://t.me/example', tg_reserve: null, tg_senate: null } : { tg_clan: 'https://t.me/example', tg_reserve: 'https://t.me/example2', tg_senate: 'https://t.me/example3' }, actions: [], chronicle, chronicle_comments,
      pub: {
        site: { id: true, tagline: 'Клан в Rust', about: 'Здесь будет ваш рассказ о клане: чем живёте, на каких серверах играете и кого ищете.', manifest: '', banner_url: null, join_url: null, wipe_time: null },
        news: [{ id: 'n1', title: 'Пример новости: новый вайп в четверг', body: 'Сбор за час до старта. Роли и задачи раздаём в голосовом канале.', published_at: back(20) },
          { id: 'n2', title: 'Пример новости: набор строителей', body: 'Нужны двое, кто умеет быстро поднимать базу.', published_at: back(190) }],
        channels: [{ id: 'c1', url: 'https://www.youtube.com/@example', title: 'Пример канала', avatar_url: null, sort: 0, subscribers: '1,24 тыс.', views: 356530, joined: '15 окт. 2025', description: 'Здесь будет описание канала с YouTube.\nРейды, стройка и жизнь клана.\n\nСсылки: https://example.com\nНовые ролики по выходным.\nСтримы вечером.' },
          { id: 'c2', url: 'https://www.youtube.com/@example2', title: 'Второй канал', avatar_url: null, sort: 1, subscribers: '28', views: 11300, joined: '26 янв. 2023', description: null }],
        videos: [['Рейд на рассвете', 'c1', 'long', 5], ['Как мы держали крышу', 'c1', 'long', 140], ['Первый день вайпа', 'c1', 'live', 230], ['Крыша за 30 секунд', 'c1', 'short', 9], ['Дверь не закрыл', 'c1', 'short', 30], ['Печь у двери', 'c1', 'short', 200], ['Ферма за один вечер', 'c2', 'long', 400], ['Лук против калаша', 'c2', 'short', 20]]
          .map(([title, channel_id, kind, h], n) => ({ id: `demo${n}`, channel_id, kind, title, views: 40 + n * 317, published_at: back(h), added_at: back(h) })),
      },
    });
    if (this.access !== 'viewer') this.set({ tgNames: Object.fromEntries([1, 2, 5].map((i) => [id(i), { name: names[i], username: `user_${i}` }])) });
    this.recompute();
    this.loadTickets();
    this.loadMeets();
    this.loadHq(); this.loadKnown();
    this.set({ logins: { on: true, ok: true, waits: false, clan: true, google: true, discord: true, steam: true, telegram: true } });
    // Только что вошёл и ещё не всё привязал
    const half = this.access === 'half' || this.access === 'nogoogle', miss = this.miss, solo = !!miss || this.role === 'noclan';
    if (this.access === 'new' || half) {
      this.set({ phase: 'pending', tier: null, guild: null, myChats: [], me: { ...me, display_name: 'novichok', access: 'pending', manual: false, steam_id: solo && miss !== 'steam' ? me.steam_id : null, discord_id: null }, mine: {}, settings: null,
        logins: solo ? { on: true, ok: !miss, waits: !!miss && !this.out, clan: !!miss && !this.out, google: miss !== 'google', discord: miss !== 'discord', steam: miss !== 'steam', telegram: !['telegram', 'discord'].includes(miss) }
          : half ? { on: true, ok: false, waits: true, clan: true, google: true, discord: true, steam: false, telegram: false } : { on: true, ok: false, waits: false, google: true, discord: false, steam: false, telegram: false },
        links: { tg_clan: null, tg_reserve: null, tg_senate: null }, ...Object.fromEntries(['players', 'ranks', 'buildings', 'authorizations', 'wipe_log', 'profiles', 'discord_roles', 'discord_members', 'blacklist', 'wipes', 'applications', 'chats', 'chronicle', 'chronicle_comments'].map((k) => [k, []])) });
    }
    if (this.role === 'terms') this.set({ me: { ...this.state.me, agreed_at: null, agreed_version: null } });
    if (this.role === 'guest') this.set({ phase: 'signin', me: null, logins: null, tier: null, myChats: [], mine: null, settings: null, known: null, links: null, pub: { ...this.state.pub, new_login: true }, ...Object.fromEntries(['players', 'ranks', 'buildings', 'authorizations', 'wipe_log', 'profiles', 'discord_roles', 'discord_members', 'blacklist', 'wipes', 'applications', 'chats', 'chronicle', 'chronicle_comments'].map((k) => [k, []])) });
    // Урезанный доступ: база таким людям больше ничего и не отдаёт
    if (['recruit', 'reserve'].includes(this.access)) {
      const s = this.state, mine = this.access === 'recruit' ? 'd0' : 'd7';
      this.hidden = { discord_members: s.discord_members, chats: s.chats, roles: s.discord_roles };
      this.set({ phase: 'pending', tier: this.access, guild: 'Пример', me: { ...s.me, access: 'pending', manual: false }, myChats: s.chats.filter((c) => c.role_ids.includes(mine)).map(({ id, name }) => ({ id, name, tab: false })),
        links: { tg_clan: null, tg_reserve: this.access === 'reserve' ? 'https://t.me/example2' : null, tg_senate: null }, settings: null, ...Object.fromEntries(['players', 'ranks', 'buildings', 'authorizations', 'wipe_log', 'profiles', 'discord_roles', 'discord_members', 'blacklist', 'wipes', 'applications', 'chats', ...(this.access === 'recruit' ? ['chronicle', 'chronicle_comments'] : [])].map((k) => [k, []])) });
    }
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
    this.set({ myChats: s.chats.filter((c) => c.role_ids.some((r) => ['d1', 'd2'].includes(r))).map(({ id, name, tab }) => ({ id, name, tab: !!tab })) });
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
  async enter() {}
  async loadProviders() {}
  async linkLogin(p) { this.set({ logins: { ...this.state.logins, [p]: true } }); }
  async setNewLogin(on) { this.set({ logins: { ...this.state.logins, on } }); }
  async lastBoard() {
    const at = (min, how) => ({ at: new Date(Date.now() - min * 6e4).toISOString(), how }), has = { telegram: true, steam: true, discord: true };
    return { silent: ['Кассия', 'Друз'], people: [{ id: 'u2', name: 'Децим', avatar: null, has, seen: { telegram: at(190, 'reaction'), steam: at(2, 'rust'), discord: at(3000, 'voice') }, site: at(50).at }, { id: 'u3', name: 'Флавия', avatar: null, has, seen: { telegram: at(14, 'chat'), steam: at(700, 'online'), discord: at(9000, 'message') }, site: at(2900).at },
      { id: 'u5', name: 'Тит', avatar: null, has, seen: { steam: at(5200, 'rust'), telegram: at(7000, 'button') }, site: at(9100).at }, { id: 'u8', name: 'Агриппа', avatar: null, has: { telegram: false, steam: false, discord: false }, seen: {}, site: at(1500).at }] };
  }
  async usageBoard(site) {
    const W = site === 'tracker' ? { players: 32, player: 40, servers: 12, events: 9, squads: 7, squad: 8, search: 11, alerts: 4 } : { tracker: 11, hq: 40, discord: 34, wipe: 26, players: 18, home: 22, raid: 14, meets: 12, chronicle: 9, youtube: 8, me: 6, tickets: 3, genes: 2 }, S = site === 'tracker' ? { players: ['main', 'all'], servers: ['main', 'top'], events: ['all', 'main'], squads: ['main', 'all'] } : { hq: ['main', 'plan', 'old'], raid: ['main', 'stock', 'eco'], wipe: ['main', 'cs', 'recap'], discord: ['main', 'members'], meets: ['main', 'send'] };
    const A = site === 'tracker' ? { bell: 14, add: 9, chart: 12, bm: 6, poll: 8, team: 2, watch: 3 } : { message: 21, answer: 9, mark: 7, stock: 6, comment: 3, meet: 1 }, rows = [], day = (n) => new Date(Date.now() - n * 864e5 + 3 * 36e5).toISOString().slice(0, 10);
    for (let n = 39; n >= 0; n--) {
      const k = 0.55 + 0.45 * Math.abs(Math.sin(n * 0.7)) + (n % 7 === 4 ? 0.5 : 0), put = (part, c, p) => { if (Math.round(c)) rows.push([day(n), part, Math.round(c), Math.max(1, Math.round(p))]); };
      for (const [s, w] of Object.entries(W)) { const list = S[s] || ['main'], parts = list.map((t, i) => [t, w * k * [0.6, 0.3, 0.1][i] / (list.length === 1 ? 0.6 : 1)]); put(s, parts.reduce((a, [, c]) => a + Math.round(c), 0), 14 * k * (w / 40)); parts.forEach(([t, c], i) => put(`${s}/${t}`, c, (14 * k * (w / 40)) / (i + 1))); }
      for (const [a, w] of Object.entries(A)) put(`act/${a}`, w * k, w * k * 0.4);
      put('dev', 24 * k, 14 * k); put('dev/desk', 15 * k, 9 * k); put('dev/phone', 9 * k, 6 * k);
    }
    return { today: day(0), since: day(39), rows };
  }
  async usagePeople(days, site) {
    const make = (id, name, k, last, parts) => ({ id, name, avatar: null, last: new Date(Date.now() - last * 36e5).toISOString(), parts: Object.fromEntries(Object.entries(parts).map(([p, n]) => [p, Math.max(1, Math.round(n * k * Math.min(days, 40) / 7))])),
      days: Object.fromEntries(Array.from({ length: Math.min(days, 40) }, (_, n) => [new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), 9]).filter((_, n) => n % (id === 'u5' ? 3 : 1) === 0)) });
    if (site === 'tracker') return [make('u3', 'Флавия', 1, 0.5, { 'players/main': 12, 'players/all': 6, 'player/main': 18, 'servers/main': 5, 'events/all': 4, 'act/add': 3, 'act/bell': 5, 'act/chart': 6, 'dev/desk': 4 }), make('u6', 'Секст', 0.6, 8, { 'players/main': 8, 'player/main': 6, 'search/main': 5, 'act/add': 4, 'act/bm': 3, 'dev/phone': 5 })];
    return [make('u3', 'Флавия', 1, 0.3, { 'tracker/main': 4, 'hq/main': 9, 'hq/plan': 14, 'discord/main': 12, 'wipe/main': 6, 'raid/stock': 5, 'home/main': 7, 'act/message': 8, 'act/mark': 6, 'act/answer': 2, 'dev/desk': 5, 'dev/phone': 2 }),
      make('u5', 'Тит', 0.8, 5, { 'hq/main': 7, 'discord/main': 10, 'players/main': 6, 'raid/main': 4, 'raid/stock': 6, 'chronicle/main': 3, 'act/message': 11, 'act/stock': 4, 'dev/phone': 6 }),
      make('u6', 'Секст', 0.5, 27, { 'wipe/main': 9, 'wipe/cs': 5, 'youtube/main': 4, 'me/main': 3, 'act/answer': 3, 'dev/desk': 4 })];
  }
  async loadSupport() {
    this.gifts ||= [['g1', 3, 1000, 2], ['g2', 6, 500, 5, true], ['g3', 3, 700, 20], ['g4', 8, 1000, 24], ['g5', null, 300, 31]].map(([id, i, amount, d, hidden]) => ({ id, i, amount, hidden: !!hidden, aim: id === 'g5' || id === 'g4' ? null : 'BattleMetrics', day: new Date(Date.now() - d * 864e5).toISOString().slice(0, 10), by: id === 'g5' ? 'Децим' : null }));
    this.help ||= { link: 'https://www.donationalerts.com/', note: null, goal: 3500, aim: 'BattleMetrics' };
    const boss = this.access !== 'viewer', m = this.state.discord_members, sum = (l) => l.reduce((a, g) => a + g.amount, 0);
    this.set({ support: { ...this.help, auto: boss ? { on: false } : null, total: sum(this.gifts), got: sum(this.gifts.filter((g) => !this.help.aim || g.aim === this.help.aim)), gifts: this.gifts.map((g) => { const x = g.i == null ? null : m[g.i], open = boss || !g.hidden; return { id: boss ? g.id : null, who: open ? g.who ?? x?.id ?? null : null, name: open ? g.name || x?.nick || 'Сосед по серверу' : null, avatar: null, amount: g.amount, aim: g.aim, day: g.day, hidden: g.hidden, by: boss ? g.by : null }; }).sort((a, b) => b.day.localeCompare(a.day)) } });
  }
  async setSupport(p) { this.help = { ...p, link: p.link.trim() || null, goal: Number(p.goal) || null, aim: p.aim.trim() || null }; await this.loadSupport(); }
  async saveGift(p) { const g = { ...p, id: p.id || crypto.randomUUID(), i: null, who: p.who || null, aim: p.aim || null, amount: Number(p.amount), by: 'Ты' }; this.gifts = [...this.gifts.filter((x) => x.id !== g.id), g]; await this.loadSupport(); }
  async dropGift(id) { this.gifts = this.gifts.filter((x) => x.id !== id); await this.loadSupport(); }
  async connectDonations() { return { no_keys: true, back: 'https://example.supabase.co/functions/v1/donations' }; }
  peopleLog() {
    const at = (h) => new Date(Date.now() - h * 36e5).toISOString();
    return [['u5', 'out', null, 1], ['u4', 'unlink', 'google', 5], ['u5', 'in', null, 6], ['u3', 'access', 'viewer', 26, 'Децим'], ['u3', 'access', 'viewer', 27, null, true], ['u3', 'link', 'google', 27.1], ['u4', 'left', null, 30], ['u4', 'link', 'google', 47], ['u4', 'new', null, 47.1], ['u3', 'link', 'discord', 99], ['u3', 'new', null, 99.1]]
      .map(([who, kind, what, h, by, held], i) => ({ id: 100 - i, who: who === 'u5' ? 'u3' : who, kind, what, at: at(h), by: by || null, held: !!held }));
  }
  async peopleBoard() { const log = this.peopleLog(); return { log, marks: { u3: { out: true, out_at: log[0].at }, u4: { left: true, left_at: log[6].at, lost: { google: log[1].at } } } }; }
  async personLog(who) { return this.peopleLog().filter((e) => e.who === who); }
  async linksBoard() { const free = this.noTelegram || {}, put = (id, list) => list.map((k) => (k === 'telegram' && free[id] ? 'no_telegram' : k)); return { u3: put('u3', ['telegram']), u4: put('u4', ['google', 'telegram']), u8: put('u8', ['discord', 'steam', 'telegram']) }; }
  async setNoTelegram(id, on) { this.noTelegram = { ...this.noTelegram, [id]: on }; }
  async signOut() { location.href = './'; }
  async insert(table, row) {
    const now = new Date().toISOString();
    const full = { id: crypto.randomUUID(), created_at: now, ...(table === 'news' ? { published_at: now } : {}), ...(table.startsWith('chronicle') ? { author_id: 'u1', author_name: 'Ты', author_avatar: null } : {}), ...row };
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
    this.set({ blacklist: [...s.blacklist, { id: crypto.randomUUID(), steam_id: who.steam_id || null, discord_id: who.discord_id || null, name: who.name, steam_name: p?.nickname, discord_name: m?.nick, avatar_url: null, bm_id: null, accounts: [], nicks: [], kind: 'enemy', reason, banned_at: new Date().toISOString(), banned_by: 'Ты' }] });
    if (p) await this.removePlayer(p.id);
  }
  async refreshMe() {
    const now = new Date().toISOString();
    this.set({ mine: { ...this.state.mine, player: { ...this.state.mine.player, hours_synced_at: now, stats_at: now } } });
    return 'open';
  }
  async shoutSeen() { this.set({ shout: null }); }
  async saveEnemy(e) {
    const s = this.state, ids = [e.steam_id, ...e.accounts.map((a) => a.steam_id)].filter(Boolean);
    const other = s.blacklist.find((b) => b.id !== e.id && [b.steam_id, ...b.accounts.map((a) => a.steam_id)].some((x) => x && ids.includes(x)));
    if (other) throw new AppError(`Этот Steam уже записан у врага «${other.name}»`);
    const row = { name: e.name, steam_id: e.steam_id, bm_id: e.bm_id, accounts: e.accounts, reason: e.reason, nicks: e.nicks || [], kind: e.kind || 'enemy' };
    this.set({ blacklist: e.id ? s.blacklist.map((b) => (b.id === e.id ? { ...b, ...row } : b))
      : [...s.blacklist, { id: crypto.randomUUID(), discord_id: null, steam_name: null, discord_name: null, avatar_url: null, banned_at: new Date().toISOString(), banned_by: 'Ты', ...row }] });
    for (const p of s.players.filter((x) => ids.includes(x.steam_id))) await this.removePlayer(p.id);
  }
  async deleteWipe(id) {
    const s = this.state, cur = !s.wipes.find((w) => w.id === id).ended_at;
    const wipes = s.wipes.filter((w) => w.id !== id);
    if (!wipes.length) throw new AppError('Единственный вайп удалить нельзя');
    const { [id]: gone, ...stats } = s.stats;
    if (!cur) return this.set({ wipes, stats });
    const prev = wipes[wipes.length - 1];
    const now = new Map(gone.map((r) => [r.player_id, r.last]));
    stats[prev.id] = stats[prev.id].map((r) => ({ ...r, last: now.get(r.player_id) || r.last }));
    this.set({ stats, wipes: wipes.map((w) => (w === prev ? { ...w, ended_at: null } : w)), settings: { ...s.settings, wipe_started_at: prev.started_at } });
  }
  async sendApplication(p) {
    const { steam_id, agree, ...answers } = p;
    this.set({ applications: [...this.state.applications, { id: crypto.randomUUID(), created_at: new Date().toISOString(), status: 'new', steam_id, answers, profile_id: 'u1' }] });
  }
  async myApplication() { return this.state.applications.filter((a) => a.profile_id === 'u1').pop() || null; }
  async sendReply(id) {
    await this.update('applications', { id }, { delivery: 'sent' });
    return 'sent';
  }
  async decide(id, status, reply) {
    const a = this.state.applications.find((x) => x.id === id);
    await this.update('applications', { id }, { status, reply, replied_at: new Date().toISOString(), delivery: null });
    if (status === 'accepted') await this.addPlayers([a.steam_id]);
  }
  async chat(body) {
    const at = (min) => new Date(Date.now() - min * 60e3).toISOString();
    if (body.action === 'feed' && location.search.includes('slow')) await new Promise((ok) => setTimeout(ok, 1500));
    if (body.action === 'channels') return { content_on: true, channels: [['200000000000000001', 'гражданский'], ['200000000000000002', 'штаб'], ['200000000000000003', 'сенат', true], ['200000000000000004', 'музыка'], ['200000000000000005', 'рекруты'], ['200000000000000006', 'резерв']].map(([id, name, voice]) => ({ id, name, voice: !!voice, group: 'Текст', readable: true, writable: name !== 'сенат', sees: name === 'сенат' ? ['d2'] : ['d1', 'd2', 'd0', ...(name === 'резерв' ? ['d7'] : [])] })) };
    const people = (this.hidden || this.state).discord_members, who = (nick) => people.find((m) => m.nick === nick);
    const base = { type: 0, edited: false, text: '', mentions: {}, files: [], embeds: [], stickers: [], reactions: [], reply: null, poll: null, forward: null, thread: null };
    const pic = (url, w, h, name) => ({ id: name, name, kind: 'image', url, proxy: url, w, h, size: 64000 });
    const form = body instanceof FormData ? Object.fromEntries(body) : body, chat = form.chat;
    this.talk ||= {};
    this.talk[chat] ||= (() => {
      let n = 0;
      const say = (min, nick, text, more) => ({ ...base, id: `10000000000000${100 + n++}`, at: at(min), author: who(nick) ? { id: who(nick).id, name: nick, avatar: null, bot: false } : { id: null, name: nick, avatar: null, bot: true }, text, ...more });
      const roof = `<@${who('Корнелия').id}>`;
      const list = [
        say(1500, 'Маркус', '## План на вайп\n- сбор в **21:30**\n- карту скину позже\n- фермеры заходят первыми'),
        say(1499, 'Маркус', 'Карта: https://rustmaps.com/', { reactions: [{ id: null, name: '🔥', count: 6 }, { id: null, name: '👍', count: 3 }] }),
        say(1495, 'Марцелл', '', { type: 7 }),
        say(95, 'Корнелия', 'Электрику возьму на себя.', { reply: { id: '10000000000000100', who: who('Маркус').id, name: 'Маркус', text: 'План на вайп: сбор в 21:30', pics: false } }),
        say(90, 'Тит', `${roof}, нужны ещё провода? ||Есть лишние 300||`, { edited: true }),
        say(40, 'Децим', 'Строй на входе, *вчерашний*. Держим так же.', { files: [pic('img/testudo.webp', 1600, 700, 'строй.webp')] }),
        say(39, 'Децим', '', { files: [pic('img/standard.webp', 560, 990, 'штандарт.webp'), pic('img/testudo-m.webp', 800, 500, 'щиты.webp'), pic('img/icon-180.png', 180, 180, 'щит.png')] }),
        say(20, 'Сервер-бот', '', { embeds: [{ type: 'rich', title: 'Пример: статус сервера', text: 'Онлайн **187 / 250**, очередь 12', url: null, color: 0xf0b63c, author: null, provider: null, footer: 'Обновлено минуту назад', fields: [{ name: 'Карта', value: '4250', inline: true }, { name: 'Вайп', value: 'через 3 дня', inline: true }], image: null, thumb: null, video: null }] }),
        say(12, 'Децим', 'Конфиг для турелей:\n```\nturret.range 30\n```'),
        say(3, 'Флавия', chat === 'c3' ? 'Это пример сенатского чата.' : 'Буду к началу.'), say(2, 'Флавия', '🔥🔥🔥')];
      return list;
    })();
    const all = this.talk[chat], me = people[0];
    if (form.action === 'delete') { this.talk[chat] = all.filter((m) => m.id !== form.message); return { ok: true }; }
    if (form.action === 'send') {
      const src = all.find((m) => m.id === form.reply), files = body.getAll('file').map((f, i) => ({ ...pic(URL.createObjectURL(f), 1200, 800, `картинка ${i + 1}`) }));
      const message = { ...base, id: `1000000000000${1000 + all.length + Math.floor(Math.random() * 8000)}`, at: at(0), mine: true, site: true, author: { id: me.id, name: me.nick, avatar: null, bot: false }, text: form.text, files, reply: src ? { id: src.id, who: src.author.id, name: src.author.name, text: src.text.slice(0, 70), pics: false } : null };
      this.talk[chat] = [...all, message];
      return { message };
    }
    // Живой пример: через пару обновлений в штабе появляется новое сообщение
    this.fed = { ...this.fed, [chat]: (this.fed?.[chat] || 0) + 1 };
    if (chat === 'c2' && this.fed.c2 === 4) this.talk[chat] = [...this.talk[chat], { ...base, id: '20000000000000001', at: at(0), author: { id: people[1].id, name: people[1].nick, avatar: null, bot: false }, text: 'Я в голосовом, заходите.' }];
    return { messages: this.talk[chat], more: false, no_content: false, can: { state: chat === 'c3' ? 'channel' : 'ok', files: true, bot: 'SPQR', channel: 'сенат' }, topic: chat === 'c2' ? 'Планы на вайп, сборы и карта' : '', roles: (this.hidden || this.state).chats.find((c) => c.id === chat)?.role_ids || [], link: 'https://discord.com/channels', emojis: [] };
  }
  async loadBoard() {
    const m = this.state.discord_members, row = (i, more) => ({ tg_id: String(500 + i), name: m[i].nick, username: i % 2 ? `user_${i}` : null, discord_id: m[i].id, how: 'self', boss: false, tier: 'citizen', on_server: true, leave: false, ...more });
    const out = m.filter((x) => !x.roles.some((r) => ['d1', 'd2', 'd3'].includes(r)));
    this.board ||= { bot: 'spqr_example_bot', main: '-100', chats: [{ id: '-100', title: 'Граждане SPQR', can_ban: true, can_invite: true }],
      room: [row(0, { boss: true }), row(1), row(2, { how: 'invite' }), row(3), ...out.slice(0, 2).map((x, n) => ({ ...row(m.indexOf(x)), tier: n ? null : 'reserve', leave: true })), { tg_id: '900', name: 'Виктор П.', username: 'vik_rust', discord_id: null, how: null, boss: false, tier: null, on_server: false, leave: false }],
      invites: [{ id: 'i1', discord_id: m[5].id, was_reserve: true, at: new Date(Date.now() - 36e5).toISOString(), told: null }, { id: 'i2', discord_id: m[6].id, was_reserve: false, at: new Date(Date.now() - 9e7).toISOString(), told: new Date().toISOString() }], waiting: [{ discord_id: m[7].id, via: 'discord', at: new Date().toISOString() }], reach: [0, 1, 2, 3, 5].map((i) => m[i].id) };
    this.set({ tg: { ...this.board }, tgTodo: this.board.room.filter((r) => r.leave).length + this.board.invites.length });
  }
  loadTodo() {}
  async loadRooms() {
    await this.loadBoard();
    const c = (id, title, locks, total) => ({ id, title, can_ban: true, locks, total, checked_at: new Date().toISOString() }), put = (r, l) => ({ ...r, in: l.map(([chat, boss]) => ({ chat, boss: !!boss })) });
    this.tgRooms ||= { bot: 'spqr_example_bot', main: '-100', chats: [c('-100', 'Граждане SPQR', true, 58), c('-300', 'Резерв клана', false, 12), c('-200', 'Сенат', true, 9)], banned: [], log: [],
      people: this.board.room.map((r, i) => put(r, i === 0 ? [['-100', 1], ['-200', 1]] : i < 3 ? [['-100'], ['-200']] : i === 4 ? [['-100'], ['-300']] : [['-100']])) };
    this.set({ rooms: structuredClone(this.tgRooms) });
  }
  async planPoints() { return [['airfield', 0.62, 0.55], ['launch', 0.3, 0.72], ['outpost', 0.5, 0.36], ['harbor', 0.86, 0.62], ['oil', 0.95, 0.1], ['gas', 0.42, 0.28], ['market', 0.7, 0.44], ['q_sulfur', 0.33, 0.6], ['fishing', 0.18, 0.4], ['well', 0.4, 0.4], ['metro', 0.55, 0.62], ['cave', 0.66, 0.25], ['sub_big', 0.48, 0.5], ['pylon', 0.52, 0.52], ['lake', 0.58, 0.8], ['rock', 0.37, 0.37], ['rock', 0.72, 0.7]]; }
  async tgMatch(tg, d) { if (!d) { const i = Number(tg) - 500, k = Object.keys(this.tgHand || {}).find((x) => this.tgHand[x]?.id === tg) || this.state.discord_members[i]?.id; this.tgHand = { ...this.tgHand, [k]: null }; } this.board.room = this.board.room.map((r) => (r.tg_id === tg ? { ...r, discord_id: d, how: d ? 'admin' : null, tier: 'citizen', on_server: true } : r)); }
  async loadHq() {
    const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), can = ['admin', 'owner'].includes(this.access);
    this.orders ||= { now: { id: 'o1', server_name: '[EU] Пример Вайп Четверг x2', server_addr: '203.0.113.7:28015', starts_at: at(3), map: { url: 'https://rustmaps.com/map/4250_1234', image: null, size: 4250, seed: 1234 }, passes: [{ name: 'Замки', code: '4815' }, { name: 'Турели', code: '1623' }], home: { square: 'K12', note: 'У реки. Вода рядом, до карьера два квадрата.', place: 'k1', by: 'Децим', at: at(-1) }, goal: 'Занять карьер в первый вечер и удержать обе нефтевышки', body: 'Собираемся в голосовом «Общий сбор» за 15 минут до вайпа.\nСтроители берут камень, остальные идут за скрапом.', pass_discord: true, by_name: 'Децим', created_at: at(-2), edited_at: null, edited_by: null, closed_at: null, posted: true, dirty: false, error: null },
      old: [{ id: 'o0', server_name: 'Прошлый сервер, трио', starts_at: at(-700), map: null, goal: 'Проверить новую схему ловушек', body: '', by_name: 'Тит', created_at: at(-702), closed_at: at(-2) }] };
    this.set({ hq: { can, now: this.orders.now, old: this.orders.old, channel: can ? 'Штаб' : null, ping: can ? ['Гражданин', 'Сенатор'] : null, servers: can ? [{ name: '[EU] Пример Вайп Четверг x2', addr: '203.0.113.7:28015' }] : null } });
  }
  async hqDo(b) {
    const list = [['Rustoria.co - EU East Long', '203.0.113.10:28010', 289, 325, 13], ['Rustoria.co - EU Mondays', '203.0.113.11:28012', 722, 750, 0], ['Rustoria.co - EU Medium', '203.0.113.12:28010', 55, 200, 0], ['[EU] Пример Вайп Четверг x2', '203.0.113.7:28015', 148, 200, 0]].map(([name, addr, players, max, queue]) => ({ name, addr, players, max, queue, team: 12, wiped: new Date(Date.now() - 2.2e9).toISOString() }));
    if (b.action === 'search') return { list: list.filter((s) => b.q.toLowerCase().split(/\s+/).every((w) => `${s.name} ${s.addr}`.toLowerCase().includes(w))) };
    if (b.action === 'look') return { server: list.find((s) => s.addr === b.addr) || null, map: { url: 'https://rustmaps.com/map/79c60563474c4a429b70a7794cfabafa', image: 'https://content.rustmaps.com/maps/290/79c60563474c4a429b70a7794cfabafa/map_icons.png', size: 4750, seed: 620522998, sharp: 'https://files.facepunch.com/rust/map-images/10de8eccd6317b0a938b83bf30cf610ea02f32335eaf3d8c3fff1a016259ed6e/procedural__4750_o7wam-2eu0yi_dbi5qix3w.4750.1795747505473.291_10de8eccd6317b0a938b83bf30cf610e.jpg' }, next: /^203\.0\.113\.10:/.test(b.addr) ? { url: 'https://rustoria.co/maps', open: true, starts: null, ends: new Date(Date.now() + 2e8).toISOString(), map: { url: 'https://rustmaps.com/map/4500_777', image: null, size: 4500, seed: 777 }, votes: 31, total: 52 } : /^203\.0\.113\.12:/.test(b.addr) ? { url: 'https://rustoria.co/maps', open: false, starts: new Date(Date.now() + 4e8).toISOString(), ends: null, map: null, votes: 0, total: 0 } : null };
    if (b.action === 'map') { if (!/rustmaps\.com\/map\/\S+/.test(b.url)) throw new AppError('Нужна ссылка вида rustmaps.com/map/…'); return { map: { url: 'https://rustmaps.com/map/4250_1234', image: null, size: 4250, seed: 1234 } }; }
    return { send: true, embed: true, ping: true };
  }
  async setHome(square, note, place = null) { this.orders.now = { ...this.orders.now, home: square || note ? { square: square.trim().toUpperCase(), note, place, by: 'Ты', at: new Date().toISOString() } : null }; await this.loadHq(); }
  async loadPlans() {
    // Нарисованный остров вместо настоящей карты
    const isle = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="2000" height="2000"><path fill="#0c3a4c" d="M0 0h1000v1000H0z"/><path fill="#5d6b34" stroke="#a89f74" stroke-width="14" d="M170 210q120-120 290-80t290-10q130 90 120 270t10 280q-60 180-230 190t-300-10q-190-30-210-190t10-240-20-210z"/><path fill="#e8eef0" d="M200 640q190-80 330 0t180 200q-140 40-270 10-190-30-240-210z"/><path fill="none" stroke="#1d5268" stroke-width="16" d="M150 480q140-60 220 20t190-10 170 30 160-20"/><path fill="none" stroke="#3c3a30" stroke-width="5" d="M250 250q200 60 260 200t60 330M510 450q150-90 280-60"/></svg>')}`;
    this.plans ||= [{ id: 'p1', title: 'Вайп четверга', picture: { url: isle, world: 'demo' }, size: 4250, by: 'Децим', at: new Date().toISOString(), marks: [
      { id: 'k1', kind: 'place', by: 'Децим', c: 'a', p: [0.36, 0.43], t: 'У реки', square: 'K12', note: 'Вода рядом, до карьера два квадрата. Главный вариант.' }, { id: 'k2', kind: 'place', by: 'Тит', c: 'd', p: [0.68, 0.32], t: 'Восточный холм', square: 'T9', note: 'Высоко и мало соседей, но далеко до переработчика.' }, { id: 'k3', kind: 'place', by: 'Тит', c: 'b', p: [0.5, 0.72], t: 'Снег', square: 'O20', note: 'Запасной: много серы, холодно.' },
      { id: 'k4', kind: 'circle', by: 'Децим', c: 'a', p: [0.3, 0.36, 0.43, 0.5] }, { id: 'k5', kind: 'arrow', by: 'Децим', c: 'f', p: [0.44, 0.45, 0.56, 0.56] }, { id: 'k6', kind: 'text', by: 'Децим', c: 'f', p: [0.57, 0.55], t: 'Сюда за серой' }] }];
    this.set({ plans: { can: ['admin', 'owner'].includes(this.access), list: structuredClone(this.plans) } });
  }
  async planDo(fn, a) {
    const p = this.plans.find((x) => x.id === (a.p_plan || a.p_id)); this.bin ||= {};
    if (fn === 'mark_put') { const m = { id: a.p_id, kind: a.p_kind, by: 'Ты', ...a.p_data }, i = p.marks.findIndex((x) => x.id === a.p_id); if (i < 0) p.marks.push(m); else p.marks[i] = m; }
    if (fn === 'marks_hide') for (const q of this.plans) { if (a.p_hide) { for (const m of q.marks) if (a.p_ids.includes(m.id)) this.bin[m.id] = [q.id, m]; q.marks = q.marks.filter((m) => !a.p_ids.includes(m.id)); } else for (const k of a.p_ids) if (this.bin[k]?.[0] === q.id) q.marks.push(this.bin[k][1]); }
    if (fn === 'plan_name') p.title = a.p_title;
    if (fn === 'plan_drop') this.plans = this.plans.filter((x) => x !== p);
    await this.loadPlans();
  }
  async addPlan(id, title, pic, map) { this.plans.push({ id, title, picture: pic ? { path: URL.createObjectURL(pic.blob) } : { url: map.image, sharp: map.sharp || null }, size: pic ? null : map.size, by: 'Ты', at: new Date().toISOString(), marks: [] }); await this.loadPlans(); return id; }
  async saveOrder(p) {
    if (p.fresh) { if (this.orders.now) { const { passes, ...o } = this.orders.now; this.orders.old.unshift({ ...o, closed_at: new Date().toISOString() }); } this.orders.now = { by_name: 'Ты', created_at: new Date().toISOString(), edited_at: null, posted: false }; } else Object.assign(this.orders.now, { edited_at: new Date().toISOString(), edited_by: 'Ты' });
    this.orders.now = { ...this.orders.now, ...p, dirty: true, error: null };
    await this.loadHq(); return true;
  }
  async postOrder(id) { const o = this.orders.now; if (o && (id || o.posted)) this.orders.now = { ...o, posted: true, dirty: false }; await this.loadHq(); }
  async closeOrder() { const { passes, ...o } = this.orders.now; this.orders.old.unshift({ ...o, closed_at: new Date().toISOString() }); this.orders.now = null; await this.loadHq(); }
  async loadMeets() {
    const m = this.state.discord_members, at = (h) => { const d = new Date(Date.now() + h * 36e5); d.setMinutes(0, 0, 0); return d.toISOString(); }, a = (i, answer, role = null) => ({ id: m[i].id, answer, role }), adm = ['admin', 'owner'].includes(this.access);
    this.meetList ||= [
      { id: 'm1', title: 'Рейд на карьер', body: 'Сервер прежний. Берите ракеты и сатчели, сбор в голосовом «Сенат».', starts_at: at(5), roles: [{ name: 'Рейд', need: 4 }, { name: 'Пилот', need: 1 }, { name: 'Электрика', need: 1 }], remind: 60, by_name: 'Децим', canceled_at: null, answers: [a(1, 'yes', 'Рейд'), a(2, 'yes', 'Пилот'), a(3, 'yes'), a(5, 'maybe'), a(6, 'no')], came: [], came_n: 0, i_came: false, told: [0, 1, 2, 3, 5, 6].map((i) => ({ id: m[i].id, via: i % 2 ? 'telegram' : 'discord' })).concat({ id: '-100', via: 'chat_tg' }) },
      { id: 'm2', title: 'Старт нового вайпа', body: '', starts_at: at(70), roles: [], remind: 1440, by_name: 'Тит', canceled_at: null, answers: [a(0, 'yes'), a(4, 'yes')], came: [], came_n: 0, i_came: false, told: [] },
      { id: 'm0', title: 'Оборона крыши', body: 'Ждали гостей с востока.', starts_at: at(-50), roles: [], remind: null, by_name: 'Децим', canceled_at: null, answers: [a(0, 'yes'), a(1, 'yes'), a(2, 'yes'), a(4, 'maybe'), a(7, 'no')], came: [0, 1, 4].map((i) => m[i].id), came_n: 3, i_came: true, told: [{ id: '-100', via: 'chat_tg' }] },
      { id: 'm9', title: 'Вылазка к маяку', body: '', starts_at: at(-30), roles: [], remind: null, by_name: 'Тит', canceled_at: at(-32), answers: [a(1, 'yes')], came: [], came_n: 0, i_came: false, told: [] }];
    this.set({ meets: { me: m[0]?.id, list: [...this.meetList].sort((x, y) => x.starts_at.localeCompare(y.starts_at)).map((x) => (adm ? x : { ...x, came: null, told: null })), rooms: adm ? [{ via: 'chat_tg', id: '-100', title: 'Граждане SPQR' }, { via: 'chat_dc', id: 'c1', title: 'Гражданский чат' }] : null, reach: adm ? [0, 1, 2, 3, 5].map((i) => m[i].id) : null } });
  }
  meetEdit(id, f) { this.meetList = this.meetList.map((m) => (m.id === id ? { ...m, ...f(m) } : m)); return this.loadMeets(); }
  answerMeet(id, answer, role) { const me = this.state.meets.me; return this.meetEdit(id, (m) => ({ answers: [...m.answers.filter((x) => x.id !== me), { id: me, answer, role: answer === 'yes' ? role || null : null }] })); }
  async saveMeet(p) {
    const row = { title: p.title.trim(), body: p.body.trim(), starts_at: p.starts_at, roles: p.roles, remind: p.remind };
    if (p.fresh) this.meetList.push({ ...row, id: p.id, by_name: 'Ты', canceled_at: null, answers: [], came: [], came_n: 0, i_came: false, told: [] });
    await this.meetEdit(p.id, (m) => ({ ...row, told: [...m.told, ...p.targets] }));
    if (p.targets.length) this.hold(p.id, row.title, p.targets, true);
    return p.targets.length;
  }
  cancelMeet(id) { return this.meetEdit(id, () => ({ canceled_at: new Date().toISOString() })); }
  async meetSeen() { return [0, 1, 2, 4].map((i) => this.state.discord_members[i].id); }
  markMeet(id, ids) { return this.meetEdit(id, () => ({ came: ids, came_n: ids.length, i_came: ids.includes(this.state.meets.me) })); }
  async postRooms() {}
  async recapDone(id) { this.set({ wipes: this.state.wipes.map((w) => (w.id === id ? { ...w, recap_at: new Date().toISOString() } : w)) }); }
  async loadStock() {
    const back = (h) => new Date(Date.now() - h * 36e5).toISOString();
    this.depot ||= { stock: { sulfur: 9400, powder: 3200, coal: 14000, rocket: 3, satchel: 6, pipe: 5, metal: 8200, fuel: 240, tech: 4, cloth: 160, rope: 3 },
      log: [['sulfur', 2400, 9400, 'Кассия', 1], ['rocket', 3, 3, 'Децим', 3], ['metal', -250, 8200, 'Тит', 6], ['powder', 1200, 3200, 'Флавия', 9]].map(([item, delta, qty, by_name, h], i) => ({ id: 100 - i, item, delta, qty, by_name, at: back(h) })) };
    this.set({ stock: { ...this.depot } });
  }
  async setStock(p) {
    for (const [item, qty] of Object.entries(p)) {
      const delta = qty - (this.depot.stock[item] || 0);
      if (delta) this.depot = { ...this.depot, stock: { ...this.depot.stock, [item]: qty }, log: [{ id: Math.random(), item, delta, qty, by_name: 'Ты', at: new Date().toISOString() }, ...this.depot.log] };
    }
    return this.loadStock();
  }
  async tgPerson(d) { await this.loadBoard(); const i = this.state.discord_members.findIndex((m) => m.id === d), l = this.tgHand?.[d]; const on = l !== null && (l || this.board.reach.includes(d));
    return { bot: 'spqr_example_bot', tg_id: on ? l?.id || String(500 + i) : null, name: on ? l?.name ?? this.state.discord_members[i].nick : null, username: null, how: l ? 'admin' : 'self', started: on ? !l : false, quiet: false }; }
  async tgPass() { return 'a'.repeat(32); }
  async tgLink(who, d) { this.board.room = this.board.room.map((r) => (r.tg_id === who ? { ...r, discord_id: d, how: 'admin', tier: 'citizen', on_server: true } : r)); this.tgHand = { ...this.tgHand, [d]: { id: who, name: '' } }; return { ok: true, started: false, known: false }; }
  async tgSkip(id) { this.board.invites = this.board.invites.filter((i) => i.id !== id); }
  async setSiteLinks(on) { this.set({ settings: { ...this.state.settings, site_links: on } }); }
  async tgMain() {}
  async tgMe() { return { bot: 'spqr_example_bot', name: 'Маркус', username: 'markus', linked: !this.noTg, started: !this.noTg }; }
  async tgCode() { throw new AppError('В примере Telegram не привязывается.'); }
  async tgUnlink() { this.noTg = true; }
  async tgDo(b) {
    const R = this.tgRooms;
    if (b.action === 'out') {
      const p = R.people.find((x) => x.tg_id === b.tg_id), t = (id) => R.chats.find((x) => x.id === id), at = new Date().toISOString();
      for (const id of b.chats) { const ban = !b.back && t(id).locks; if (ban) R.banned.unshift({ ...p, chat: id, by: 'Ты', at }); R.log.unshift({ id: Math.random(), name: p.name, chat: t(id).title, kind: ban ? 'ban' : 'out', reason: b.reason, by_name: 'Ты', at }); }
      p.in = p.in.filter((x) => !b.chats.includes(x.chat)); R.people = R.people.filter((x) => x.in.length);
      return { ok: true, name: p.name, done: b.chats.map((id) => t(id).title), bad: [] };
    }
    if (b.action === 'back') { const p = R.banned.find((x) => x.tg_id === b.tg_id && x.chat === b.chat); R.banned = R.banned.filter((x) => x !== p); R.log.unshift({ id: Math.random(), name: p.name, chat: R.chats.find((x) => x.id === b.chat).title, kind: 'back', reason: '', by_name: 'Ты', at: new Date().toISOString() }); return { ok: true }; }
    if (b.action === 'find') throw new AppError('В чатах клана такого человека нет');
    if (b.action === 'kick') this.board.room = this.board.room.filter((r) => r.tg_id !== b.tg_id);
    if (b.action === 'invite') { await this.tgSkip(b.id); return b.id === 'i2' ? { ok: true, via: 'manual', link: 'https://t.me/+example' } : { ok: true, via: 'telegram' }; }
    return { ok: true, total: 58 };
  }
  async notices() {
    this.sentNotes ||= [{ id: 'n0', by_name: 'Децим', body: 'Сбор сегодня в 21:30, сбор у карьера.', pictures: [], at: new Date(Date.now() - 2e8).toISOString(), targets: [['Маркус', 'discord', 'sent'], ['Флавия', 'telegram', 'sent'], ['Секст', 'discord', 'closed']].map(([name, via, state], i) => ({ id: String(i), name, via, state, can: state === 'sent' })) }];
    // В примере письма «доходят» по одному
    this.sentNotes = this.sentNotes.map((n) => { let k = 2; return { ...n, targets: n.targets.map((t) => (t.state === 'wait' && !(Date.parse(n.go_at) > Date.now()) && k-- > 0 ? { ...t, state: 'sent', can: true, off: n.keep_hours && !t.via.startsWith('chat') ? new Date(Date.now() + n.keep_hours * 36e5).toISOString() : null } : t)) }; });
    return this.sentNotes;
  }
  async stopNotice(id) { this.sentNotes = this.sentNotes.map((n) => (n.id === id ? { ...n, targets: n.targets.map((t) => (t.state === 'wait' ? { ...t, state: 'stop' } : t)) } : n)); }
  async recallNotice(id) { this.sentNotes = this.sentNotes.map((n) => (n.id === id ? { ...n, targets: n.targets.map((t) => (t.can ? { ...t, can: false, erase: 'done' } : t)) } : n)); }
  hold(id, title, targets, meet) { const at = new Date(Date.now() + 60_000).toISOString(); this.set({ outbox: [...(this.state.outbox || []), { id, ids: [id], title, meet, dm: targets.filter((t) => !t.via.startsWith('chat')).length, rooms: targets.filter((t) => t.via.startsWith('chat')).length, first_at: at, last_at: at, over_limit: [], dup: [] }] }); return at; }
  async loadOutbox() {}
  runOutbox() { this.set({ outbox: this.state.outbox.filter((x) => Date.parse(x.first_at) > Date.now()) }); }
  async undoOutbox(x) { if (this.sentNotes) await this.stopNotice(x.id); this.set({ outbox: this.state.outbox.filter((o) => o !== x) }); }
  async personCard(id) {
    const p = this.state.profiles.find((x) => x.id === id), i = this.state.discord_members.findIndex((m) => m.id === p.discord_id), back = (h) => new Date(Date.now() - h * 36e5).toISOString();
    return { made: back(900), agreed: back(899), google: true, site: back(5), tg: i < 0 || i === 3 ? null : { id: String(500 + i), name: this.state.discord_members[i].nick, username: i % 2 ? `user_${i}` : null, started: true, chats: ['Граждане SPQR'] },
      seen: { steam: { at: back(0.05), how: 'rust' }, telegram: { at: back(3), how: 'chat' }, discord: { at: back(30), how: 'voice' } }, meets: { yes: 4, came: 3 } };
  }
  async sendNotice(id, body, pics, targets, opts = {}) {
    await this.notices();
    const go_at = this.hold(id, body.slice(0, 60) || 'Картинка', targets, false);
    this.sentNotes = [{ id, kind: 'post', by_name: 'Ты', body, pictures: await this.uploadPictures(pics), go_at, keep_hours: opts.keep, at: new Date().toISOString(), targets: targets.map((t) => ({ ...t, name: (this.state.discord_members.find((m) => m.id === t.id)?.nick || this.state.meets.rooms.find((r) => r.id === t.id).title), state: 'wait' })) }, ...this.sentNotes];
    return targets.length;
  }
  async loadHome() { const ago = (m) => new Date(Date.now() - m * 60_000).toISOString(), adm = this.access !== 'viewer', m = this.state.discord_members, one = (i, x) => ({ id: `clan${i}`, discord_id: m[i].id, ...x }), rust = { game: 'Rust', app: '252490', rust: true, server: '[EU] Пример Вайп Четверг x2', addr: '203.0.113.7:28015' };
    this.set({ home: { all: adm, playing: [one(1, { ...rust, since: ago(135) }), one(5, { ...rust, since: ago(18) }), one(9, rust), one(3, { ...rust, since: ago(61), server: 'Пример Vanilla Main', addr: '203.0.113.9:28015' }), one(7, { game: 'Counter-Strike 2', app: '730', rust: false }), one(4, { game: 'Dota 2', app: '570', rust: false }), one(8, { game: 'Dota 2', app: '570', rust: false })] } }); }
  async arrangeHome(p) { this.set({ homeLayout: p }); }
  async loadBoard2() {
    const m = this.state.discord_members, back = (h) => new Date(Date.now() - h * 36e5).toISOString(), due = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    if (!this.state.board) this.set({ board: { cols: [['k1', 'Бэклог'], ['k2', 'В работе'], ['k3', 'Готово', true]].map(([id, title, done], pos) => ({ id, title, pos, done: !!done })),
      tasks: [['Собрать список серверов на вайп', 'k1', 1, 2, 'Рейт до x2, команда от 8, онлайн вечером выше 150.'], ['Обновить правила рекрутов', 'k1', null, null, ''], ['Нарезать ролик с рейда', 'k2', 2, -1, 'Исходники в чате сената.'], ['Провести разбор обороны', 'k2', 1, 4, ''], ['Расставить роли в Discord', 'k3', 3, null, '']].map(([title, col, w, d, body], i) => ({ id: `t${i}`, title, col, body, who: w == null ? null : m[w].id, due: d == null ? null : due(d), by_name: 'Децим', created_at: back(90 - i * 9), moved_at: back(20 - i * 3), moved_by: 'Децим' })) } });
  }
  async saveTask(p) { const b = this.state.board, row = { title: p.title, body: p.body || '', who: p.who || null, due: p.due || null, col: p.col }; this.set({ board: { ...b, tasks: p.fresh ? [...b.tasks, { ...row, id: p.id, by_name: 'Ты', created_at: new Date().toISOString(), moved_at: new Date().toISOString(), moved_by: 'Ты' }] : b.tasks.map((t) => (t.id === p.id ? { ...t, ...row } : t)) } }); }
  async moveTask(...a) { this.set({ board: moved(this.state.board, ...a) }); }
  async dropTask(id) { const b = this.state.board; this.set({ board: { ...b, tasks: b.tasks.filter((t) => t.id !== id) } }); }
  async saveCol(id, title, done) { const b = this.state.board, row = { id, title, done }; this.set({ board: { ...b, cols: b.cols.some((c) => c.id === id) ? b.cols.map((c) => (c.id === id ? { ...c, ...row } : c)) : [...b.cols, row] } }); }
  async moveCol(id, d) { const b = this.state.board, cols = [...b.cols], i = cols.findIndex((c) => c.id === id); [cols[i], cols[i + d]] = [cols[i + d], cols[i]]; this.set({ board: { ...b, cols } }); }
  async dropCol(id) { const b = this.state.board; this.set({ board: { ...b, cols: b.cols.filter((c) => c.id !== id) } }); }
  async voiceNow() {
    const ids = this.state.discord_members.map((m) => m.id), man = (i, more) => ({ id: ids[i], mute: false, deaf: false, live: false, cam: false, bot: false, name: null, ...more });
    this.heard = (this.heard || 0) + 1;
    return { live: true, guild: '@me', channels: [{ id: 'v1', name: 'Общий сбор', people: [man(0), man(1, { mute: true }), man(2, { live: true }), ...(this.heard > 2 ? [man(3, { mute: true, deaf: true })] : [])] }, { id: 'v2', name: 'Рейд', people: [man(4)] }, { id: 'v3', name: 'Фарм', people: [] }, { id: 'v4', name: 'АФК', people: [] }] };
  }
  async voiceWake() {}
  linkSteam() { throw new AppError('В примере Steam не привязывается.'); }
  async loadMine() {
    const s = this.state, p = s.players[0], m = s.discord_members[0];
    if (!m) {
      const own = this.hidden?.discord_members.find((x) => x.roles.includes(this.access === 'recruit' ? 'd0' : 'd7')), here = !!own || !!s.logins?.discord;
      return this.set({ mine: { player: null, rank: null, accounts: [], homes: [], wipe: [], member: here ? { ...(own || { id: '1', nick: 'novichok', username: 'novichok', avatar_url: null, joined_at: new Date().toISOString() }), roles: own ? this.hidden.roles.filter((r) => own.roles.includes(r.id)) : [] } : null } });
    }
    this.set({ mine: { player: p, rank: s.ranks[0], member: { ...m, roles: s.discord_roles.filter((r) => m.roles.includes(r.id)).reverse() }, accounts: s.players.filter((x) => x.main_id === p.id), homes: ['Главный дом'], wipe: ['Главный дом', 'Передовая база'] } });
  }
  async addPlayers(ids) {
    const fresh = ids.filter((x) => !this.state.blacklist.some((e) => e.steam_id === x || e.accounts.some((a) => a.steam_id === x)) && !this.state.players.some((p) => p.steam_id === x));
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
  async checkSteam(p) {
    const shut = p.steam_hours == null, none = !shut && p.rust_hours == null;
    return { name: p.nickname, open: p.is_public, playing: null, games: { state: shut ? 'hidden' : 'open', count: shut ? 0 : 42, played: shut ? 0 : 37, minutes: (p.steam_hours || 0) * 60 },
      rust: { listed: !shut && !none, minutes: (p.rust_hours || 0) * 60, recent: null }, recent: shut ? [] : none ? [{ name: 'Crosshair X', two: 1539 }] : [{ name: 'Rust', two: (p.rust_hours_2w || 0) * 60 }],
      stats: { state: p.stats_hidden ? 'closed' : 'open', code: p.stats_hidden ? 400 : 200 } };
  }
  async acceptTerms(v) { this.set({ me: { ...this.state.me, agreed_at: new Date().toISOString(), agreed_version: v } }); }
  async loadTickets() {
    if (this.state.tickets) return;
    const at = (h) => new Date(Date.now() - h * 36e5).toISOString(), staff = ['admin', 'owner'].includes(this.state.me.access), msg = (id, name, body, h, by) => ({ id, name, body, at: at(h), staff: !!by, avatar: null });
    const all = [['bug', 'Не грузится картинка в летописи', 'new', 'Флавия', 2, ['Открываю запись про карьер, вместо второй картинки пустое место.']], ['other', 'Отзываю согласие на обработку данных', 'new', 'Секст', 5, ['Прошу отозвать согласие.']], ['idea', 'Добавить календарь рейдов', 'work', 'Ты', 30, ['Было бы удобно видеть сборы на неделю.', '+Хорошая идея, думаем.']], ['question', 'Как добавить второй Steam?', 'closed', 'Децим', 90, ['Не нашёл кнопку.', '+Мой профиль, блок Steam.']]];
    this.set({ tickets: all.map(([kind, subject, status, who, h, talk], i) => ({ id: `t${i}`, number: 14 - i, kind, subject, status, mine: who === 'Ты', unread: status === 'new' || who === 'Ты', created_at: at(h), updated_at: at(h - 1), messages: talk.map((b, n) => msg(n, b[0] === '+' ? 'Маркус' : who, b.replace(/^\+/, ''), h - n, b[0] === '+')) })).filter((t) => staff || t.mine) });
  }
  async openTicket(kind, subject, body) { const id = crypto.randomUUID(), now = new Date().toISOString(); this.set({ tickets: [{ id, number: 15, kind, subject, status: 'new', mine: true, unread: false, created_at: now, updated_at: now, messages: [{ id: 1, name: 'Ты', body, at: now, staff: false, avatar: null }] }, ...this.state.tickets] }); return id; }
  editTicket(id, f) { this.set({ tickets: this.state.tickets.map((t) => (t.id === id ? { ...t, ...f(t) } : t)) }); return true; }
  async replyTicket(id, body) { return this.editTicket(id, (t) => ({ status: t.mine ? (t.status === 'closed' ? 'new' : t.status) : 'work', messages: [...t.messages, { id: t.messages.length + 9, name: 'Ты', body, at: new Date().toISOString(), staff: !t.mine, avatar: null }] })); }
  async setTicket(id, status) { return this.editTicket(id, () => ({ status })); }
  async seeTicket(id) { return this.editTicket(id, () => ({ unread: false })); }
  async withdrawTerms(id) { return this.editTicket(id, () => ({ status: 'closed' })); }
  async loadPlay(id) {
    const i = this.state.players.findIndex((x) => x.id === id), p = this.state.players[i];
    if (!this.state.profiles.some((x) => x.steam_id === p.steam_id)) return { linked: false, since: null, sessions: [], servers: [] };
    const list = ['Rustoria.co - EU East Long', '[EU] Пример Вайп Четверг x2', 'Пример Solo/Duo/Trio'], own = this.state.players.filter((x) => x.id === id || x.main_id === id);
    const at = (d, h) => { const t = new Date(); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() - d); return t.getTime() + h * 36e5; };
    const raw = [[0, 0, 1.4, 0], [1, 18.2, 23.6, 0], [2, 19, 27.5, 0], [4, 12.1, 13.4, 1], [4, 20, 25.2, 0], [5, 21.3, 23.9, 2], [8, 16, 23, 1], [9, 17.5, 20.1, 1], [15, 10, 14, 0], [22, 20, 26, 0]];
    const sessions = raw.map(([d, a, b, n], k) => ({ id: k, player_id: own[k % 4 === 3 ? own.length - 1 : 0].id, addr: `203.0.113.${n}:28015`, server: list[n], from: new Date(at(d, a)).toISOString(), to: new Date(Math.min(at(d, b), Date.now())).toISOString(), live: false })).filter((s) => s.from < s.to);
    const servers = list.map((server, n) => { const own = sessions.filter((s) => s.server === server); return { addr: `203.0.113.${n}:28015`, server, times: own.length, minutes: Math.round(own.reduce((t, s) => t + (Date.parse(s.to) - Date.parse(s.from)) / 6e4, 0)), last: own[0]?.to }; }).sort((a, b) => b.minutes - a.minutes);
    return { linked: true, since: new Date(at(25, 12)).toISOString(), sessions, servers };
  }
  async detachSteam(id) {
    const p = this.state.players.find((x) => x.id === id);
    if (p.main_id) return this.removePlayer(id);
    this.set({ players: this.state.players.map((x) => (x.id === id ? { ...x, steam_free: true } : x)), profiles: this.state.profiles.map((x) => (x.steam_id === p.steam_id ? { ...x, steam_id: null } : x)) });
  }
  async removePlayer(id) {
    await this.remove('players', { id });
    await this.remove('authorizations', { player_id: id });
    await this.remove('wipe_log', { player_id: id });
  }
  async startWipe() {
    const now = new Date().toISOString(), wid = crypto.randomUUID(), s = this.state;
    const old = s.wipes.find((w) => !w.ended_at);
    this.set({
      buildings: [], authorizations: [], wipe_log: [], settings: { ...s.settings, wipe_started_at: now },
      wipes: [...s.wipes.map((w) => (w.ended_at ? w : { ...w, ended_at: now })), { id: wid, started_at: now, ended_at: null }],
      stats: { ...s.stats, [wid]: s.stats[old.id].map((r) => ({ ...r, wipe_id: wid, base: r.last, since: now, updated_at: now })) },
    });
  }
  async loadStats() {}
  // Выдуманные цифры для CS2, Dota 2 и библиотеки
  gamesOf(p) {
    const i = this.state.players.indexOf(p);
    if (p.steam_hours == null) return { lib: { player_id: p.id, hidden: true, games: [] } };
    const cs = i % 3 === 2 ? 0 : 6000 + (i * 7411) % 160000, dota = i % 3 === 0 ? 0 : 4000 + (i * 9173) % 210000, rust = p.rust_hours * 60;
    const small = ['Dead by Daylight', 'PUBG: BATTLEGROUNDS', 'Terraria', 'Left 4 Dead 2', "Garry's Mod", 'Wallpaper Engine', 'Euro Truck Simulator 2', 'Among Us', 'Valheim', 'ARK: Survival Evolved', 'Phasmophobia', 'Project Zomboid', 'Raft', 'The Forest', 'Portal 2', 'War Thunder'].map((name, k) => ({ id: 1000 + k, name, min: Math.round(9000 / (k + 1) + (i * 131) % 300), two: k === 1 ? 90 : 0, last: Math.floor(Date.now() / 1000) - 86400 * (30 + k * 40) }));
    const games = [{ id: 1, name: 'Rust', min: rust, two: 2400, last: 0 }, { id: 2, name: 'Counter-Strike 2', min: cs, two: 0, last: 1790000000 }, { id: 3, name: 'Dota 2', min: dota, two: 0, last: 1780000000 }, ...small].filter((g) => g.min).sort((a, b) => b.min - a.min);
    const kills = Math.round(cs / 2.1), rounds = Math.round(cs / 2.4);
    const at = new Date().toISOString();
    return {
      lib: { player_id: p.id, hidden: false, total_minutes: games.reduce((n, g) => n + g.min, 0), recent_minutes: Math.round(p.steam_hours_2w * 60), rust_minutes: rust, cs_minutes: cs, dota_minutes: dota, played: games.length, games, synced_at: at },
      cs: { player_id: p.id, game: 'cs', status: !cs ? 'none' : i === 4 ? 'hidden' : 'ok', stats: { total_kills: kills, total_deaths: Math.round(kills / (.7 + (i % 7) / 10)), total_kills_headshot: Math.round(kills * (.28 + (i % 9) / 40)), total_shots_hit: kills * 4, total_shots_fired: kills * (17 + i % 8), total_matches_played: Math.round(rounds / 22), total_matches_won: Math.round(rounds / (43 + i % 6)), total_mvps: Math.round(rounds / 8), total_rounds_played: rounds, total_wins: Math.round(rounds * .5), total_kills_ak47: Math.round(kills * .31), total_kills_awp: Math.round(kills * .12), total_kills_m4a1: Math.round(kills * .16), total_kills_deagle: Math.round(kills * .07), total_planted_bombs: 200 + i * 31, total_defused_bombs: 40 + i * 9, total_damage_done: kills * 130, total_rounds_map_de_dust2: 900, total_wins_map_de_dust2: 470, total_rounds_map_de_inferno: 400, total_wins_map_de_inferno: 190 } },
      dota: { player_id: p.id, game: 'dota', status: !dota ? 'none' : i % 5 === 4 ? 'hidden' : 'ok', stats: !dota ? {} : i % 5 === 4 ? { rank: 34 } : { rank: i % 7 ? 10 * (2 + i % 7) + 1 + i % 5 : null, place: null, win: 300 + i * 41, lose: 320 + i * 33, sum: { duration: (620 + i * 74) * 2280 }, avg: { kills: 5 + i % 6, deaths: 5 + i % 4, assists: 9 + i % 8, gold_per_min: 330 + i * 17, xp_per_min: 420 + i * 19, last_hits: 110 + i * 9, denies: 6.4, level: 21.3, hero_damage: 15200 + i * 700, tower_damage: 2100 + i * 90, hero_healing: 600, duration: 2280 }, heroes: ['Pudge', 'Invoker', 'Juggernaut', 'Lion', 'Sniper'].map((name, k) => ({ name, games: 180 - k * 30, win: 95 - k * 14, last: 0 })) } },
    };
  }
  async loadGamesTop() {
    const all = this.state.players.map((p) => this.gamesOf(p));
    this.set({ gamesTop: { libs: all.map((x) => x.lib), cs: all.map((x) => x.cs).filter(Boolean), dota: all.map((x) => x.dota).filter(Boolean) } });
  }
  async loadPlayerGames(id) { this.set({ playerGames: { ...this.state.playerGames, [id]: this.gamesOf(this.state.players.find((p) => p.id === id)) } }); }
  async syncGames() {}
  async loadKnown() {
    const all = ['owner', 'admin'].includes(this.access) || this.role === 'senator';
    this.set({ knownAll: all });
    if (!all) return this.set({ known: this.access === 'viewer' && this.role !== 'guest' ? this.state.known || [] : null });
    const one = (id, name, more) => ({ id, name, steam_id: null, bm_id: null, accounts: [], nicks: [], notes: '', steam_name: null, avatar_url: null, noted_at: '2026-05-10', added_by: 'Маркус', ...more });
    if (!this.state.known) this.set({ known: [
      one('k1', 'Югурта', { steam_id: '76561190000081111', bm_id: '1000777', nicks: ['Ｊｕｇｕｒｔｈａ', '[NUM] Югурта', 'Король Нумидии', 'numid', 'Песчаный Лис', 'yug'], steam_name: 'Jugurtha', notes: 'Пример: союзник на вайпе 05.2026, держал ферму у карьера. Потом ушёл к соседям и рассказал им, где стоит наш дом.' }),
      one('k2', 'Аттал', { bm_id: '1000888', noted_at: '2025-11-02', added_by: 'Децим', notes: 'Пример: в чате только ссылка, без пояснений.' }),
      one('k3', 'Брут', { steam_id: '76561190000060007', noted_at: '2026-03-14', nicks: ['Brutus'], notes: 'Пример: бывший офицер.' }),
      one('k4', 'Квинт Старый', { steam_id: this.state.players[4]?.steam_id, noted_at: '2024-08-20', notes: 'Пример: раньше играл отдельно, ссылка https://steamcommunity.com/id/example' })] });
  }
  async saveKnown({ reason, ...e }) { const row = { ...e, notes: reason, nicks: e.nicks || [] }, { known } = this.state; this.set({ known: e.id ? known.map((k) => (k.id === e.id ? { ...k, ...row } : k)) : [{ ...row, id: crypto.randomUUID(), noted_at: '2026-12-31', added_by: 'Ты', mine: true, steam_name: null, avatar_url: null }, ...known] }); }
  async dropKnown(id) { this.set({ known: this.state.known.filter((k) => k.id !== id) }); }
  // В примере с первого раза не находим, со второго находим
  async checkDota() {
    await new Promise((ok) => setTimeout(ok, 2500));
    if (!this.dotaTry) { this.dotaTry = true; return 0; }
    const me = this.state.players.find((p) => p.steam_id === this.state.me.steam_id), { gamesTop } = this.state;
    this.set({ gamesTop: { ...gamesTop, dota: [...gamesTop.dota.filter((x) => x.player_id !== me?.id), { ...gamesTop.dota.find((x) => x.status === 'ok'), player_id: me?.id }] } });
    return 654;
  }
  async syncStats() {}
  async setAccess(id, access) {
    await this.update('profiles', { id }, access === 'auto' ? { manual: false } : { access, manual: true });
  }
  async comment(entry_id, body, pictures = []) { await this.insert('chronicle_comments', { entry_id, body, pictures }); }
  knownPictures(paths) { return Object.fromEntries(paths.map((p) => [p, p])); }
  async pictures(paths) { return this.knownPictures(paths); }
  async uploadPictures(list) { return list.map((p) => URL.createObjectURL(p.blob)); }
  dropPictures() {}
  async setStatus({ kind, member, text, reason, name }) {
    const s = this.state, m = s.discord_members.find((x) => x.id === member), clan = s.ranks.map((r) => r.discord_role_id);
    const off = kind === 'citizen' ? ['d7', 'd0'] : [...clan, 'd7', 'd0'], add = { recruit: 'd0', citizen: 'd1', reserve: 'd7' }[kind];
    this.set({
      discord_members: ['ban', 'enemy'].includes(kind) ? s.discord_members.filter((x) => x.id !== member)
        : s.discord_members.map((x) => (x.id !== member ? x : { ...x, roles: [...x.roles.filter((r) => !off.includes(r) && r !== add), ...(add ? [add] : [])] })),
      players: s.players.map((p) => (p.discord_id === member ? { ...p, side: ['recruit', 'citizen', 'reserve'].includes(kind) ? 'clan' : 'guest' } : p)),
      actions: [{ id: crypto.randomUUID(), kind, discord_id: member, name: m?.nick || name, reason, delivery: text ? 'sent' : null, by_name: 'Ты', created_at: new Date().toISOString(), undone_at: null }, ...s.actions],
    });
    this.recompute();
    return { ok: true, delivery: text ? 'sent' : null, left: [] };
  }
  async unban(id) { this.set({ actions: this.state.actions.map((a) => (a.id === id ? { ...a, undone_at: new Date().toISOString() } : a)) }); }
  async loadActions() {}
  async saveLinks(patch) { this.set({ links: patch }); }
  async setStatusRoles(r) { this.set({ settings: { ...this.state.settings, citizen_role_id: r.citizen || null, reserve_role_id: r.reserve || null, recruit_role_id: r.recruit || null, senate_role_id: r.senate || null } }); }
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
