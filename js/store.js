import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const TABLES = {
  players: ['created_at', 'id'], ranks: ['sort', 'id'], buildings: ['created_at', 'id'],
  authorizations: ['created_at', 'player_id', 'building_id'], wipe_log: ['first_at', 'player_id', 'building_id'],
  settings: ['id'], profiles: ['created_at', 'id'], discord_roles: ['position', 'id'],
};
const EMPTY = { players: [], ranks: [], buildings: [], authorizations: [], wipe_log: [], settings: null, profiles: [], discord_roles: [] };

export class AppError extends Error {}

function explain(error) {
  if (!error) return null;
  const msg = error.message || '';
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return new AppError('Нет связи с базой. Проверь интернет или VPN и повтори.');
  if (error.code === '23505') return new AppError('Такая запись уже есть.');
  if (error.code === '42501') return new AppError(/[а-я]/i.test(msg) ? msg : 'Недостаточно прав для этого действия.');
  if (error.code === '23514') return new AppError('Проверь введённые данные: формат не подходит.');
  if (/[а-я]/i.test(msg)) return new AppError(msg);
  return new AppError(`Не получилось: ${msg || 'неизвестная ошибка'}`);
}

class Base {
  state = { phase: 'loading', me: null, steamKey: true, discordBot: true, ...EMPTY };
  listeners = new Set();
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach((f) => f()); }
}

export class LiveStore extends Base {
  constructor() {
    super();
    this.db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'pkce' } });
    this.timers = {};
  }

  async start() {
    this.db.auth.onAuthStateChange((event, session) => {
      // Внутри этого обработчика нельзя ждать другие вызовы клиента
      if (event === 'SIGNED_OUT') setTimeout(() => this.leave());
      else if (session && session.user.id !== this.uid) { this.uid = session.user.id; setTimeout(() => this.enter()); }
    });
    const { data } = await this.db.auth.getSession();
    if (!data.session) this.showSignIn();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.uid) this.enter(true);
    });
  }

  async showSignIn() {
    const q = new URLSearchParams(location.search + '&' + location.hash.slice(1));
    const signInError = q.get('error_description');
    if (q.has('error')) history.replaceState(null, '', location.pathname);
    this.set({ phase: 'signin', me: null, ...EMPTY, signInError, discordReady: true });
    try {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
      const s = await r.json();
      this.set({ discordReady: !!s?.external?.discord });
    } catch { this.set({ signInError: signInError || 'Нет связи с базой. Проверь интернет или VPN.' }); }
  }

  leave() {
    this.uid = null;
    if (this.channel) this.db.removeChannel(this.channel);
    this.channel = null;
    clearInterval(this.steamTimer);
    this.showSignIn();
  }

  async enter(quiet) {
    try {
      const { data: me, error } = await this.db.from('profiles').select('*').eq('id', this.uid).maybeSingle();
      if (error) throw explain(error);
      if (!this.channel) this.listen();
      if (!me || me.access === 'pending') {
        this.set({ ...EMPTY, phase: 'pending', me });
        // У кого есть клановая роль, тому доступ может открыться сразу
        if (me && !quiet) this.syncDiscord().catch(() => {});
        return;
      }
      await Promise.all(Object.keys(TABLES).map((t) => this.load(t)));
      this.set({ phase: 'ready', me });
      this.syncSteam();
      if (!quiet) this.syncDiscord().catch(() => {});
      clearInterval(this.steamTimer);
      this.steamTimer = setInterval(() => { if (!document.hidden) this.syncSteam(); }, 120_000);
    } catch (e) {
      if (!quiet || this.state.phase === 'loading') this.set({ phase: 'error', error: e.message });
    }
  }

  listen() {
    const ch = this.db.channel('spqr');
    for (const table of Object.keys(TABLES)) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        clearTimeout(this.timers[table]);
        this.timers[table] = setTimeout(() => {
          if (table === 'profiles') this.enter(true);
          else if (this.state.phase === 'ready') this.load(table).catch(() => {});
        }, 250);
      });
    }
    this.channel = ch.subscribe();
  }

  async load(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      let q = this.db.from(table).select('*').range(from, from + 999);
      for (const c of TABLES[table]) q = q.order(c);
      const { data, error } = await q;
      if (error) throw explain(error);
      rows.push(...data);
      if (data.length < 1000) break;
    }
    this.set({ [table]: table === 'settings' ? rows[0] : rows });
  }

  async run(query, ...reload) {
    const { data, error } = await query;
    if (error) throw explain(error);
    await Promise.all(reload.map((t) => this.load(t)));
    return data;
  }

  signIn() {
    return this.run(this.db.auth.signInWithOAuth({
      provider: 'discord', options: { redirectTo: location.origin + location.pathname, scopes: 'identify' },
    }));
  }
  async signOut() { await this.db.auth.signOut({ scope: 'local' }); }

  insert(table, rows) { return this.run(this.db.from(table).insert(rows).select(), table); }
  update(table, match, patch) { return this.run(this.db.from(table).update(patch).match(match), table); }
  remove(table, match) { return this.run(this.db.from(table).delete().match(match), table); }

  addPlayers(ids) {
    return this.run(this.db.from('players')
      .upsert(ids.map((steam_id) => ({ steam_id })), { onConflict: 'steam_id', ignoreDuplicates: true }).select('steam_id'), 'players');
  }
  authorize(building_id, player_id, in_tc, in_lock) {
    return this.run(this.db.from('authorizations').insert({ building_id, player_id, in_tc, in_lock }), 'authorizations', 'wipe_log');
  }
  removeBuilding(id) { return this.run(this.db.from('buildings').delete().eq('id', id), 'buildings', 'authorizations'); }
  removePlayer(id) { return this.run(this.db.from('players').delete().eq('id', id), 'players', 'authorizations', 'wipe_log'); }
  resetWipe() { return this.run(this.db.rpc('reset_wipe'), 'buildings', 'authorizations', 'wipe_log', 'settings'); }
  setAccess(target, new_access) { return this.run(this.db.rpc('set_access', { target, new_access }), 'profiles'); }

  async steam(body) {
    const { data, error } = await this.db.functions.invoke('steam', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Данные Steam сейчас недоступны.');
    }
    this.set({ steamKey: !data.no_key });
    return data;
  }
  async discord(body) {
    const { data, error } = await this.db.functions.invoke('discord', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Discord сейчас недоступен.');
    }
    const ready = !data.no_token && !data.no_guild;
    this.set({ discordBot: ready });
    if (!ready) throw new AppError('Бот Discord ещё не подключён.');
    return data;
  }
  // Новые данные приходят сами через подписку, но после ручного запуска не ждём её
  async syncDiscord(force) {
    await this.discord({ action: 'sync', force });
    if (force) await Promise.all(['players', 'discord_roles', 'settings', 'ranks'].map((t) => this.load(t)));
  }
  async discordMembers() {
    if (!this.members || Date.now() - this.membersAt > 60_000) {
      this.members = (await this.discord({ action: 'members' })).members;
      this.membersAt = Date.now();
    }
    return this.members;
  }

  async resolveNames(names) {
    const data = await this.steam({ action: 'resolve', names });
    if (data.no_key) throw new AppError('Короткие ссылки заработают после подключения ключа Steam. Пока добавь SteamID цифрами.');
    return data.found;
  }
  // Обновление по расписанию молчит об ошибках, запуск вручную сообщает
  async syncSteam(ids) {
    try {
      const data = await this.steam({ action: 'sync', ids });
      if (!data.skipped && !data.no_key) await this.load('players');
      return data;
    } catch (e) { if (ids) throw e; }
  }
}

// Пример с вымышленными людьми: ?demo. Ничего никуда не отправляет.
export class DemoStore extends Base {
  constructor(access) { super(); this.access = access; }

  async start() {
    const names = ['Маркус', 'Децим', 'Корнелия', 'Тит', 'Луций', 'Валерия', 'Гай Железный', 'Аврелий', 'Флавия', 'Секст', 'Публий', 'Кассия', 'Нерва', 'Квинт', 'Друз', 'Октавия', 'Руф', 'Сабина'];
    const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    const ranks = [{ id: 'r1', name: 'Сенатор', color: '#e0b04a', sort: 0, discord_role_id: 'd2' }, { id: 'r2', name: 'Гражданин', color: '#b9a58c', sort: 1, discord_role_id: 'd1' }];
    const discord_roles = [{ id: 'd0', name: 'Рекрут', color: '#2ecc71', position: 1 }, { id: 'd1', name: 'Гражданин', color: '#ff0700', position: 2 }, { id: 'd2', name: 'Сенатор', color: '#9e6bff', position: 3 }, { id: 'd3', name: 'Диктатор', color: '#f1c40f', position: 4 }];
    const link = (i) => (i % 2 ? null : { discord_id: `1000000000000000${10 + i}`, discord_nick: names[i], in_discord: i !== 10 });
    const players = names.map((nickname, i) => ({
      id: `p${i}`, steam_id: '765611900000' + String(10007 + i * 731), nickname, alias: i === 6 ? 'Железный' : null,
      rank_id: i < 4 ? 'r1' : i < 15 ? 'r2' : null, discord_id: null, rank_locked: false, ...link(i), note: i === 2 ? 'Отвечает за электрику' : null,
      persona_state: i % 3 ? 1 : 0, game_id: i % 4 === 1 ? '252490' : null, is_public: i !== 9, rust_hours: i === 9 ? null : 640 + i * 397,
      vac_bans: 0, game_bans: i === 13 ? 1 : 0, days_since_ban: i === 13 ? 1240 : 0, synced_at: ago(0), created_at: ago(300 - i),
    }));
    const buildings = [{ id: 'b1', name: 'Главный дом', created_at: ago(70) }, { id: 'b2', name: 'Ферма', created_at: ago(50) }, { id: 'b3', name: 'Передовая база', created_at: ago(9) }];
    const authorizations = [];
    const put = (b, list) => list.forEach((i, k) => authorizations.push({ building_id: b, player_id: `p${i}`, in_tc: k % 5 !== 3, in_lock: k % 2 === 1 || k % 5 === 3, created_at: ago(69 - k * 2) }));
    put('b1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]); put('b2', [2, 5, 8]); put('b3', [0, 1, 4, 6, 7, 13]);
    const nameOf = Object.fromEntries(buildings.map((b) => [b.id, b.name]));
    const wipe_log = authorizations.map((a) => ({ player_id: a.player_id, building_id: a.building_id, building_name: nameOf[a.building_id], first_at: a.created_at }));
    wipe_log.push({ player_id: 'p14', building_id: 'b1', building_name: 'Главный дом', first_at: ago(66) });
    const me = { id: 'u1', display_name: 'Ты', access: this.access, created_at: ago(400) };
    const profiles = [me, { id: 'u2', display_name: 'Децим', access: 'admin', created_at: ago(300) }, { id: 'u3', display_name: 'Флавия', access: 'viewer', created_at: ago(200) }, { id: 'u4', display_name: 'Незнакомец', access: 'pending', created_at: ago(2) }];
    this.set({
      phase: 'ready', me, players, ranks, buildings, authorizations, wipe_log, profiles, discord_roles,
      settings: { id: true, free_players: 4, mid_players: 6, mid_rate: 2, high_rate: 4, max_percent: 300, wipe_started_at: ago(72), discord_guild_name: 'Пример', discord_synced_at: ago(0.05), discord_error: null, auto_access: false },
    });
  }

  hit(row, match) { return Object.entries(match).every(([k, v]) => row[k] === v); }
  async signIn() {}
  async signOut() { location.href = location.pathname; }
  async insert(table, row) {
    const full = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row };
    this.set({ [table]: [...this.state[table], full] });
    return [full];
  }
  async update(table, match, patch) {
    if (table === 'settings') return this.set({ settings: { ...this.state.settings, ...patch } });
    const rows = this.state[table].map((r) => (this.hit(r, match) ? { ...r, ...patch } : r));
    this.set({ [table]: table === 'ranks' ? rows.sort((x, y) => x.sort - y.sort) : rows });
  }
  async remove(table, match) { this.set({ [table]: this.state[table].filter((r) => !this.hit(r, match)) }); }
  async addPlayers(ids) {
    const fresh = ids.filter((id) => !this.state.players.some((p) => p.steam_id === id));
    this.set({ players: [...this.state.players, ...fresh.map((steam_id) => ({ id: crypto.randomUUID(), steam_id, created_at: new Date().toISOString() }))] });
    return fresh.map((steam_id) => ({ steam_id }));
  }
  async authorize(building_id, player_id, in_tc, in_lock) {
    const now = new Date().toISOString(), s = this.state;
    const log = s.wipe_log.some((r) => this.hit(r, { building_id, player_id })) ? s.wipe_log
      : [...s.wipe_log, { building_id, player_id, building_name: s.buildings.find((b) => b.id === building_id).name, first_at: now }];
    this.set({ authorizations: [...s.authorizations, { building_id, player_id, in_tc, in_lock, created_at: now }], wipe_log: log });
  }
  async removeBuilding(id) {
    await this.remove('buildings', { id });
    await this.remove('authorizations', { building_id: id });
  }
  async removePlayer(id) {
    await this.remove('players', { id });
    await this.remove('authorizations', { player_id: id });
    await this.remove('wipe_log', { player_id: id });
  }
  async resetWipe() {
    this.set({ buildings: [], authorizations: [], wipe_log: [], settings: { ...this.state.settings, wipe_started_at: new Date().toISOString() } });
  }
  async setAccess(id, access) { await this.update('profiles', { id }, { access }); }
  async resolveNames() { throw new AppError('В примере работают только SteamID цифрами.'); }
  async syncSteam() { return { skipped: true }; }
  async syncDiscord() { this.set({ settings: { ...this.state.settings, discord_synced_at: new Date().toISOString() } }); }
  async discordMembers() {
    return ['Маркус', 'Децим', 'Тит', 'Валерия', 'Юлия', 'Сабина'].map((nick, i) => ({ id: `1000000000000001${10 + i}`, nick, username: `user${i}`, avatar: null }));
  }
}
