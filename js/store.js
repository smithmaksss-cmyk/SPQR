import { TOPIC, BATCH, event } from './events.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const TABLES = {
  players: ['created_at', 'id'], ranks: ['sort', 'id'], buildings: ['created_at', 'id'],
  authorizations: ['created_at', 'player_id', 'building_id'], wipe_log: ['first_at', 'player_id', 'building_id'],
  settings: ['id'], profiles: ['created_at', 'id'], discord_roles: ['position', 'id'], discord_members: ['nick', 'id'], blacklist: ['banned_at', 'id'],
  wipes: ['started_at', 'id'], applications: ['created_at', 'id'], chats: ['sort', 'id'],
  chronicle: ['created_at', 'id'], chronicle_comments: ['created_at', 'id'],
};
const EMPTY = { players: [], ranks: [], buildings: [], authorizations: [], wipe_log: [], settings: null, profiles: [], discord_roles: [], discord_members: [], blacklist: [], wipes: [], applications: [], chats: [], chronicle: [], chronicle_comments: [], tgNames: null, home: null, homeLayout: null, board: null, links: null, tier: null, guild: null, actions: null, myChats: [], stats: {}, gamesTop: null, playerGames: {}, mine: null, tickets: null, meets: null, stock: null, hq: null, plans: null, rooms: null };
const PUBLIC = ['site', 'news', 'channels', 'videos'];

const recall = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const keep = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* места нет, обойдёмся */ } };
const forget = () => { try { localStorage.removeItem('spqr-base'); localStorage.removeItem('spqr-pics'); localStorage.removeItem('spqr-home'); } catch { /* хранилище закрыто */ } };

export class AppError extends Error {}

function explain(error) {
  if (!error) return null;
  const msg = error.message || '';
  if (/manual linking is disabled/i.test(msg)) return new AppError('Привязка входа ещё не включена. Напиши главе клана.');
  if (/provider is not enabled|unsupported provider|custom provider/i.test(msg)) return new AppError('Этот способ входа ещё не подключён.');
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return new AppError('Нет связи с базой. Проверь интернет или VPN и повтори.');
  if (error.code === '23505') return new AppError('Такая запись уже есть.');
  if (error.code === '42501') return new AppError(/[а-я]/i.test(msg) ? msg : 'Недостаточно прав для этого действия.');
  if (error.code === '23514') return new AppError('Проверь введённые данные: формат не подходит.');
  if (/[а-я]/i.test(msg)) return new AppError(msg);
  return new AppError(`Не получилось: ${msg || 'неизвестная ошибка'}`);
}

// С чем человек вернулся со страницы Google или Discord. Текст там английский, поэтому объясняем сами
function loginError(q) {
  const code = q.get('error_code') || q.get('error');
  if (!code) return null;
  if (code === 'identity_already_exists') return 'Этот аккаунт уже привязан к другому профилю на сайте. Если это твой прежний вход, выйди и выбери «Войди через Discord».';
  if (code === 'access_denied') return 'Вход отменён. Можно попробовать ещё раз.';
  const text = q.get('error_description') || '';
  // Новый профиль через один Discord не создаём: база отвечает на это ошибкой сохранения
  if (/saving new user|google_first/i.test(text)) return 'Через Discord входят только в уже созданный профиль. Войди через Google, а Discord привяжешь следующим шагом.';
  return /[а-я]/i.test(text) ? text : `Не получилось войти: ${text || code}`;
}

// Какие действия попадают в статистику. Считаем только удавшиеся, без имён и содержимого
const ACTS = {
  openTicket: 'ticket', replyTicket: 'reply', saveMeet: 'meet', answerMeet: 'answer', sendNotice: 'notice', saveOrder: 'order', setHome: 'house', addPlan: 'plan', setStock: 'stock', setStatus: 'status', ban: 'enemy',
  refreshMe: 'steam', sendApplication: 'apply', planDo: (fn) => (fn === 'mark_put' ? 'mark' : null), chat: (body) => (body instanceof FormData ? 'message' : null),
  saveEnemy: (e) => (e.id ? null : 'enemy'), insert: (table) => ({ chronicle: 'entry', chronicle_comments: 'comment' })[table] || null,
};

// Что уже открывали на YouTube. При первом заходе новым считаем вышедшее за три дня
function tubeMarks() {
  const old = recall('spqr-tube');
  if (old?.base) return old;
  const fresh = { base: new Date(Date.now() - 3 * 864e5).toISOString() };
  keep('spqr-tube', fresh);
  return fresh;
}

export function moved(board, id, col, before) {
  const t = board.tasks.find((x) => x.id === id), tasks = board.tasks.filter((x) => x.id !== id), i = before ? tasks.findIndex((x) => x.id === before) : -1;
  tasks.splice(i < 0 ? tasks.length : i, 0, { ...t, col, moved_at: t.col === col ? t.moved_at : new Date().toISOString() });
  return { ...board, tasks };
}

export class Base {
  state = { phase: 'loading', me: null, steamKey: true, discordBot: true, bmToken: true, pub: null, seen: tubeMarks(), ...EMPTY };
  listeners = new Set();
  rooms = new Map();
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  markSeen(keys) {
    const now = new Date().toISOString();
    this.keepSeen(Object.fromEntries(keys.map((k) => [k, now])));
    this.pushSeen?.();
  }
  keepSeen(marks) {
    const seen = { ...this.state.seen };
    for (const [k, v] of Object.entries(marks || {})) if (!seen[k] || seen[k] < v) seen[k] = v;
    if (JSON.stringify(seen) === JSON.stringify(this.state.seen)) return;
    keep('spqr-tube', seen);
    this.set({ seen });
  }
  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach((f) => f()); }
  emit() {}
}

export class LiveStore extends Base {
  constructor() {
    super();
    this.db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'pkce' } });
    this.timers = {};
    this.outbox = [];
    for (const [name, mark] of Object.entries(ACTS)) {
      const run = this[name];
      this[name] = async (...args) => { const r = await run.apply(this, args), k = typeof mark === 'string' ? mark : mark(...args); if (k) this.emit('action', k); return r; };
    }
    addEventListener('visibilitychange', () => { if (document.hidden) this.pushEvents(); });
  }

  // Статистика: события копим на странице и отправляем пачкой раз в минуту или при уходе. Формат в docs/events.md
  emit(type, name) {
    // Владельца и админов не записываем, база их события тоже не примет
    if (!name || !this.uid || ['admin', 'owner'].includes(this.state.me?.access)) return;
    // Устройство отмечаем раз в день: по этой отметке считаем, сколько людей заходило
    const day = new Date().toDateString();
    if (this.seated !== day) { this.seated = day; this.emit('visit', matchMedia('(max-width: 760px)').matches ? 'phone' : 'desk'); }
    this.outbox.push(event(type, name));
    if (this.outbox.length >= BATCH) this.pushEvents(); else this.timers.events ||= setTimeout(() => this.pushEvents(), 60_000);
  }
  async pushEvents() {
    clearTimeout(this.timers.events);
    this.timers.events = null;
    const p_records = this.outbox.splice(0, BATCH);
    if (!this.token || !p_records.length) return;
    try {
      // keepalive: запрос дойдёт, даже если вкладку закрыли
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/events_push`, { method: 'POST', keepalive: true, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_topic: TOPIC, p_records }) });
      if (r.status >= 500) throw new Error('busy');
    } catch {
      // Не дошло: вернём в очередь. Повторы база отбросит по номеру события
      this.outbox = [...p_records, ...this.outbox].slice(0, BATCH * 3);
      this.timers.events ||= setTimeout(() => this.pushEvents(), 60_000);
    }
  }
  lastBoard() { return this.run(this.db.rpc('last_board')); }
  usageBoard(p_site) { return this.run(this.db.rpc('usage_board', { p_site })); }
  usagePeople(p_days, p_site) { return this.run(this.db.rpc('usage_people', { p_days, p_site })); }

  async loadPublic() {
    try {
      const pub = await this.run(this.db.rpc('home_page'));
      this.pubAt = Date.now();
      this.merge({ pub });
      keep('spqr-pub', pub);
    } catch (e) { this.set({ pub: this.state.pub || { error: e.message } }); }
  }

  // Меняем только то, что действительно изменилось, иначе страница перерисовывается зря
  merge(patch) {
    const fresh = Object.entries(patch).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(this.state[k]));
    if (fresh.length) this.set(Object.fromEntries(fresh));
  }

  // Прошлый вид базы показываем сразу, свежие данные приходят следом.
  // Заявки с личными данными в память браузера не попадают
  recall() {
    const pub = recall('spqr-pub');
    if (pub) this.set({ pub });
    const old = recall('spqr-base');
    let signed = false;
    try { signed = Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { /* хранилище закрыто */ }
    if (!signed || !old || Date.now() - old.at > 7 * 864e5 || new URLSearchParams(location.search).has('code')) return;
    this.cached = old.data.me.id;
    this.set({ ...old.data, phase: 'ready' });
  }
  remember() {
    clearTimeout(this.timers.keep);
    this.timers.keep = setTimeout(() => {
      const { phase, me } = this.state;
      if (phase !== 'ready') return;
      const data = { me };
      for (const t of [...Object.keys(TABLES), 'myChats']) if (t !== 'applications') data[t] = this.state[t];
      keep('spqr-base', { at: Date.now(), data });
    }, 1500);
  }

  async start() {
    this.recall();
    const q = new URLSearchParams(location.search + '&' + location.hash.slice(1));
    this.back = loginError(q);
    this.loadPublic();
    this.db.auth.onAuthStateChange((event, session) => {
      this.token = session?.access_token || null;
      // Внутри этого обработчика нельзя ждать другие вызовы клиента
      if (event === 'SIGNED_OUT') setTimeout(() => this.leave());
      else if (session && session.user.id !== this.uid) { this.uid = session.user.id; setTimeout(() => this.enter()); }
    });
    setInterval(() => { if (!document.hidden) this.loadPublic(); }, 600_000);
    const { data } = await this.db.auth.getSession();
    if (!data.session) this.showSignIn();
    // Уже вошёл и привязывал ещё один способ входа: показываем, что помешало
    else if (this.back) { this.set({ linkError: this.back }); this.back = null; }
    if (q.has('error')) history.replaceState(null, '', location.pathname + (location.hash.startsWith('#/') ? location.hash : ''));
    // Изменения приходят сами, поэтому полную сверку делаем только после долгого отсутствия
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - (this.pubAt || 0) > 600_000) this.loadPublic();
      if (!document.hidden && this.uid && Date.now() - (this.entered || 0) > 120_000) this.enter(true);
    });
  }

  // Вошедшему человеку отметки храним в базе: открыл на телефоне, погасло и на компьютере
  pushSeen(wait = 800) {
    if (!this.uid) return;
    clearTimeout(this.timers.seen);
    this.timers.seen = setTimeout(async () => {
      const { base, ...p } = this.state.seen;
      try { this.keepSeen(await this.run(this.db.rpc('seen_videos', { p }))); } catch { /* останется в этом браузере */ }
    }, wait);
  }

  async showSignIn() {
    const signInError = this.back || null;
    this.back = null;
    this.set({ phase: 'signin', me: null, ...EMPTY, signInError, discordReady: true });
    try {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
      const s = await r.json();
      this.set({ discordReady: !!s?.external?.discord, googleOff: !s?.external?.google });
    } catch { this.set({ signInError: signInError || 'Нет связи с базой. Проверь интернет или VPN.' }); }
  }

  leave() {
    this.uid = null;
    this.pics = null;
    this.rooms.clear();
    forget();
    if (this.channel) this.db.removeChannel(this.channel);
    this.channel = null;
    clearInterval(this.steamTimer);
    this.showSignIn();
  }

  async enter(quiet) {
    if (this.cached && this.cached !== this.uid) { forget(); this.rooms.clear(); this.set({ ...EMPTY, phase: 'loading', me: null }); }
    this.cached = null;
    try {
      const { me, my_chats, links, logins, ...tables } = await this.run(this.db.rpc('bootstrap'));
      this.entered = Date.now();
      this.pushSeen(0);
      let terms = null;
      try { terms = sessionStorage.getItem('spqr-agree'); sessionStorage.removeItem('spqr-agree'); } catch { /* спросим после входа */ }
      if (me && terms && me.agreed_version !== terms) {
        try { me.agreed_at = await this.run(this.db.rpc('accept_terms', { p_version: terms })); me.agreed_version = terms; } catch { /* спросим после входа */ }
      }
      if (!this.channel) this.listen();
      if (me) this.loadTickets().catch(() => {});
      if (!me || me.access === 'pending') {
        forget();
        this.set({ ...EMPTY, phase: 'pending', me, links, logins, tier: tables.tier || null, guild: tables.guild || null, myChats: my_chats || [], chronicle: tables.chronicle || [], chronicle_comments: tables.chronicle_comments || [] });
        this.loadMine().catch(() => {});
        if (tables.tier) this.warmChats();
        // У кого есть клановая роль, тому доступ может открыться сразу
        if (me && !quiet) this.syncDiscord().catch(() => {});
        return;
      }
      this.merge({ ...tables, links, logins, myChats: my_chats, me, phase: 'ready' });
      this.remember();
      this.syncSteam();
      // Топ готовим заранее, когда страница уже показана
      this.warmChats();
      setTimeout(() => { if (!this.state.mine) this.loadMine().catch(() => {}); if (!this.state.stats[this.state.wipes.find((w) => !w.ended_at)?.id]) this.loadStats().catch(() => {}); }, 800);
      clearInterval(this.steamTimer);
      this.loadTodo();
      this.homeAt(me.id);
      this.run(this.db.rpc('my_shout')).then((shout) => this.set({ shout }), () => {});
      if (['owner', 'admin'].includes(me.access)) this.run(this.db.rpc('tg_names')).then((tgNames) => this.merge({ tgNames }), () => {});
      this.loadMeets().catch(() => {});
      this.loadHq().catch(() => {});
      this.loadKnown().catch(() => {});
      this.steamTimer = setInterval(() => { if (!document.hidden) { this.syncSteam(); this.loadTodo(); this.loadMeets().catch(() => {}); this.loadHq().catch(() => {}); } }, 120_000);
    } catch (e) {
      if (this.state.phase === 'loading') this.set({ phase: 'error', error: e.message });
    }
  }

  listen() {
    const ch = this.db.channel('spqr');
    for (const table of Object.keys(TABLES)) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        clearTimeout(this.timers[table]);
        this.timers[table] = setTimeout(() => {
          if (table === 'profiles') this.enter(true);
          else if (this.state.phase === 'ready' || (this.state.tier === 'reserve' && table.startsWith('chronicle'))) this.load(table).catch(() => {});
        }, 250);
      });
    }
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'wipe_stats' }, () => {
      clearTimeout(this.timers.stats);
      this.timers.stats = setTimeout(() => { const id = this.state.wipes.find((w) => !w.ended_at)?.id; if (this.state.stats[id]) this.loadStats().catch(() => {}); }, 1000);
    });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, () => {
      clearTimeout(this.timers.tickets);
      this.timers.tickets = setTimeout(() => this.loadTickets().catch(() => {}), 300);
    });
    this.channel = ch.subscribe();
  }

  async load(table) {
    // Кто во что играет прямо сейчас, база отдаёт только админам, поэтому список идёт через функцию
    if (table === 'players') { this.merge({ players: await this.run(this.db.rpc('players_list')) }); return this.remember(); }
    const rows = [];
    for (let from = 0; ; from += 1000) {
      let q = this.db.from(table).select('*').range(from, from + 999);
      for (const c of TABLES[table]) q = q.order(c);
      const { data, error } = await q;
      if (error) throw explain(error);
      rows.push(...data);
      if (data.length < 1000) break;
    }
    this.merge({ [table]: table === 'settings' ? rows[0] : rows });
    this.remember();
    if (table === 'chats') await this.loadChats();
  }
  // Чаты, открытые мне по ролям в Discord. Полный список с ролями видит только владелец
  async loadChats() { this.set({ myChats: await this.run(this.db.rpc('my_chats')) }); }

  // Счётчики большие, поэтому держим в памяти только те вайпы, которые открывали
  async loadStats(wipeId = this.state.wipes.find((w) => !w.ended_at)?.id) {
    if (!wipeId) return;
    const { data, error } = await this.db.from('wipe_stats').select('*').eq('wipe_id', wipeId).limit(1000);
    if (error) throw explain(error);
    this.set({ stats: { ...this.state.stats, [wipeId]: data } });
  }

  async run(query, ...reload) {
    const { data, error } = await query;
    if (error) throw explain(error);
    await Promise.all(reload.map((t) => (PUBLIC.includes(t) ? this.loadPublic() : this.load(t))));
    return data;
  }

  // back: куда вернуть человека после входа
  // terms: редакция правил и согласия, которую человек отметил перед входом
  signIn(provider, back, terms) {
    try { sessionStorage.setItem('spqr-enter', back || '1'); if (terms) sessionStorage.setItem('spqr-agree', terms); } catch { /* хранилище закрыто */ }
    return this.run(this.db.auth.signInWithOAuth({ provider, options: this.loginOptions(provider) }));
  }
  loginOptions(provider) { return { redirectTo: location.origin + location.pathname, ...(provider === 'discord' ? { scopes: 'identify' } : {}) }; }
  // Ещё один способ входа к тому же профилю
  linkLogin(provider) {
    try { sessionStorage.setItem('spqr-enter', location.hash.startsWith('#/apply') ? '#/apply' : '#/me'); } catch { /* хранилище закрыто */ }
    this.set({ linkError: null });
    return this.run(this.db.auth.linkIdentity({ provider, options: this.loginOptions(provider) }));
  }
  async loadProviders() {
    if (this.state.googleOff !== undefined) return;
    try {
      const s = await (await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } })).json();
      this.set({ googleOff: !s?.external?.google });
    } catch { /* покажем обе кнопки */ }
  }
  async setNewLogin(p_on) { await this.run(this.db.rpc('set_new_login', { p_on })); await Promise.all([this.enter(true), this.loadPublic()]); }
  async loadSupport() { this.set({ support: await this.run(this.db.rpc('support_page')) }); }
  async setSupport(p) { await this.run(this.db.rpc('support_set', { p })); await this.loadSupport(); }
  async saveGift(p) { await this.run(this.db.rpc('gift_save', { p })); await this.loadSupport(); }
  dropDonations() { return this.run(this.db.rpc('da_off')).then(() => this.loadSupport()); }
  async connectDonations() {
    const { data, error } = await this.db.functions.invoke('donations', { body: {} });
    if (error) throw new AppError('Не получилось подключиться. Попробуй ещё раз.');
    return data;
  }
  async dropGift(p_id) { await this.run(this.db.rpc('gift_drop', { p_id })); await this.loadSupport(); }
  peopleBoard() { return this.run(this.db.rpc('people_board')); }
  personLog(p_who) { return this.run(this.db.rpc('person_log', { p_who })); }
  linksBoard() { return this.run(this.db.rpc('links_board')); }
  setNoTelegram(p_who, p_on) { return this.run(this.db.rpc('set_no_telegram', { p_who, p_on }), 'profiles'); }
  async signOut() { await this.db.auth.signOut({ scope: 'local' }); }
  async acceptTerms(version) {
    const at = await this.run(this.db.rpc('accept_terms', { p_version: version }));
    this.set({ me: { ...this.state.me, agreed_at: at, agreed_version: version } });
    this.remember();
  }
  async loadTickets() { this.set({ tickets: await this.run(this.db.rpc('tickets_list')) }); }
  async ticketDo(fn, args) { const r = await this.run(this.db.rpc(fn, args)); await this.loadTickets(); return r ?? true; }
  openTicket(p_kind, p_subject, p_body) { return this.ticketDo('ticket_open', { p_kind, p_subject, p_body }); }
  replyTicket(p_ticket, p_body) { return this.ticketDo('ticket_reply', { p_ticket, p_body }); }
  setTicket(p_ticket, p_status) { return this.ticketDo('ticket_status', { p_ticket, p_status }); }
  seeTicket(p_ticket) { return this.ticketDo('ticket_seen', { p_ticket }); }
  async withdrawTerms(p_ticket) {
    await this.run(this.db.rpc('ticket_is_withdraw', { p_ticket }));
    return this.ticketDo('withdraw_terms', { p_ticket });
  }
  loadPlay(id) { return this.run(this.db.rpc('play_history', { p_player: id })); }

  insert(table, rows) { return this.run(this.db.from(table).insert(rows).select(), table); }
  update(table, match, patch) { return this.run(this.db.from(table).update(patch).match(match), table); }
  remove(table, match) { return this.run(this.db.from(table).delete().match(match), table); }

  async addPlayers(ids) {
    const added = await this.run(this.db.from('players')
      .upsert(ids.map((steam_id) => ({ steam_id })), { onConflict: 'steam_id', ignoreDuplicates: true }).select('steam_id'));
    const guests = await this.run(this.db.from('players').update({ side: 'clan' }).in('steam_id', ids).eq('side', 'guest').select('steam_id'), 'players');
    return [...added, ...guests];
  }
  authorize(building_id, player_id) {
    return this.run(this.db.from('authorizations').insert({ building_id, player_id }), 'authorizations', 'wipe_log');
  }
  removeBuilding(id) { return this.run(this.db.from('buildings').delete().eq('id', id), 'buildings', 'authorizations'); }
  removePlayer(id) { return this.run(this.db.rpc('player_delete', { p_player: id }), 'players', 'authorizations', 'wipe_log', 'profiles'); }
  detachSteam(id) { return this.run(this.db.rpc('steam_detach', { p_player: id }), 'players', 'profiles', 'authorizations', 'wipe_log'); }
  // Спрашивает Steam про одного игрока и сразу обновляет всё, что удалось получить
  async checkSteam(p) {
    const r = await this.steam({ action: 'check', id: p.steam_id });
    if (r.no_key) throw new AppError('Ключ Steam ещё не подключён.');
    await Promise.all([this.load('players'), this.loadStats(), this.loadPlayerGames(p.id)]);
    return r;
  }
  async startWipe() {
    // Последний раз снимаем счётчики, чтобы хвост старого вайпа не попал в новый
    await this.syncStats(true).catch(() => {});
    await this.run(this.db.rpc('start_wipe', { p_server: '', p_addr: '' }), 'buildings', 'authorizations', 'wipe_log', 'settings', 'wipes');
    await this.loadStats();
  }
  async rust(body) {
    const { data, error } = await this.db.functions.invoke('rust-stats', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Статистика Steam сейчас недоступна.');
    }
    return data;
  }
  async syncStats(force) {
    const data = await this.rust({ action: 'sync', force });
    if (!data.skipped) await Promise.all([this.load('players'), this.loadStats()]);
  }
  // Другие игры грузим только там, где их открыли. Для топа берём лишь нужные счётчики
  async loadGamesTop() {
    const pick = ['total_kills', 'total_deaths', 'total_kills_headshot', 'total_shots_hit', 'total_shots_fired', 'total_matches_played', 'total_matches_won', 'total_mvps'];
    const [libs, cs, dota] = await Promise.all([
      this.run(this.db.from('player_games').select('player_id,hidden,total_minutes,recent_minutes,rust_minutes,cs_minutes,dota_minutes,played').limit(1000)),
      this.run(this.db.from('game_stats').select(`player_id,status,${pick.map((k) => `${k}:stats->${k}`).join(',')}`).eq('game', 'cs').limit(1000)),
      this.run(this.db.from('game_stats').select('player_id,status,rank:stats->rank,place:stats->place,win:stats->win,lose:stats->lose,avg:stats->avg,duration:stats->sum->duration').eq('game', 'dota').limit(1000)),
    ]);
    const wrap = (rows) => rows.map(({ player_id, status, ...stats }) => ({ player_id, status, stats }));
    this.set({ gamesTop: { libs, cs: wrap(cs), dota: wrap(dota) } });
  }
  // Просит OpenDota поискать мои матчи прямо сейчас. Возвращает, сколько нашлось
  async checkDota() {
    const r = await this.games('me', { dota: true });
    if (r.skipped) throw new AppError('Проверка была только что. Подожди 20 секунд.');
    await this.loadGamesTop();
    const own = new Set(this.state.players.filter((p) => p.steam_id === this.state.me.steam_id).flatMap((p) => this.state.players.filter((x) => (x.main_id || x.id) === (p.main_id || p.id)).map((x) => x.id)));
    return Math.max(0, ...this.state.gamesTop.dota.filter((x) => own.has(x.player_id) && x.status === 'ok').map((x) => x.stats.win + x.stats.lose));
  }
  async loadPlayerGames(id) {
    const [libs, rows] = await Promise.all([
      this.run(this.db.from('player_games').select('*').eq('player_id', id)), this.run(this.db.from('game_stats').select('*').eq('player_id', id))]);
    this.set({ playerGames: { ...this.state.playerGames, [id]: { lib: libs[0], cs: rows.find((r) => r.game === 'cs'), dota: rows.find((r) => r.game === 'dota') } } });
  }
  async games(action, more = {}) {
    const { data, error } = await this.db.functions.invoke('games', { body: { action, ...more } });
    if (error) throw new AppError('Другие игры сейчас не обновились. Попробуй позже.');
    return data;
  }
  async syncGames() { if ((await this.games('sync')).updated) await this.loadGamesTop(); }
  setAccess(target, new_access) {
    return this.run(new_access === 'auto' ? this.db.rpc('set_access_auto', { target }) : this.db.rpc('set_access', { target, new_access }), 'profiles');
  }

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
    if (force) await Promise.all(['players', 'discord_roles', 'discord_members', 'settings', 'ranks'].map((t) => this.load(t)));
  }
  // Статус в клане: роли, бан и сообщение делает бот
  async setStatus(body) {
    const r = await this.discord({ action: 'status', ...body });
    await Promise.all(['discord_members', 'players', 'profiles'].map((t) => this.load(t)));
    return r;
  }
  async unban(id) { await this.discord({ action: 'unban', id }); await this.loadActions(); }
  async loadActions() { this.set({ actions: await this.run(this.db.from('member_actions').select('*').order('created_at', { ascending: false }).limit(200)) }); }
  async saveLinks(patch) {
    await this.run(this.db.from('clan_links').update(patch).eq('id', true));
    this.set({ links: await this.run(this.db.rpc('my_links')) });
  }
  setStatusRoles(r) { return this.run(this.db.rpc('set_status_roles', { p_citizen: r.citizen, p_reserve: r.reserve, p_recruit: r.recruit, p_senate: r.senate }), 'settings'); }
  // Картинка без слов: базе нужен непустой текст, поэтому кладём невидимый знак
  comment(entry_id, body, pictures = []) { return this.run(this.db.from('chronicle_comments').insert({ entry_id, body: body || '\u200b', pictures }), 'chronicle_comments'); }

  // Картинки летописи лежат в закрытом хранилище. Ссылки живут неделю, храним их, чтобы браузер не качал файл заново
  knownPictures(paths) {
    this.pics ||= recall('spqr-pics') || {};
    return Object.fromEntries(paths.filter((p) => this.pics[p]?.at > Date.now() - 6 * 864e5).map((p) => [p, this.pics[p].url]));
  }
  async pictures(paths) {
    const need = paths.filter((p) => !this.knownPictures([p])[p]);
    if (need.length) {
      // Одновременные запросы со страницы собираем в один
      this.picWait ||= { paths: new Set(), done: new Promise((ok) => { setTimeout(ok, 30); }).then(async () => {
        const list = [...this.picWait.paths];
        this.picWait = null;
        const { data, error } = await this.db.storage.from('pictures').createSignedUrls(list, 7 * 86400);
        if (error) throw explain(error);
        for (const x of data) if (x.signedUrl) this.pics[x.path] = { url: x.signedUrl, at: Date.now() };
        for (const [k, v] of Object.entries(this.pics)) if (v.at < Date.now() - 6 * 864e5) delete this.pics[k];
        keep('spqr-pics', this.pics);
      }) };
      need.forEach((p) => this.picWait.paths.add(p));
      await this.picWait.done;
    }
    return this.knownPictures(paths);
  }
  async uploadPictures(list) {
    const done = [];
    try {
      for (const p of list) {
        const path = `${this.uid}/${p.id}.${p.ext}`;
        const { error } = await this.db.storage.from('pictures').upload(path, p.blob, { contentType: p.blob.type, cacheControl: '31536000' });
        if (error) throw new AppError(/policy|unauthorized/i.test(error.message) ? 'Картинка не загрузилась: за сутки можно не больше 80, или в хранилище кончилось место.' : 'Картинка не загрузилась. Проверь интернет и повтори.');
        done.push(path);
      }
    } catch (e) { this.dropPictures(done); throw e; }
    return done;
  }
  dropPictures(paths) { if (paths.length) this.db.storage.from('pictures').remove(paths).catch(() => {}); }
  ban(who, p_reason) {
    return this.run(this.db.rpc('ban_person', { p_steam: who.steam_id || '', p_discord: who.discord_id || '', p_name: who.name, p_reason }),
      'blacklist', 'players', 'authorizations', 'wipe_log', 'profiles');
  }
  shoutSeen(p_id) { this.set({ shout: null }); return this.run(this.db.rpc('shout_seen', { p_id })); }
  // Карточка врага: новая или исправленная
  saveEnemy(e) {
    return this.run(this.db.rpc('enemy_put', { p: { id: e.id || null, name: e.name, steam_id: e.steam_id || '', bm_id: e.bm_id || '', accounts: e.accounts, notes: e.reason, nicks: e.nicks || [], kind: e.kind || 'enemy' } }),
      'blacklist', 'players', 'authorizations', 'wipe_log', 'profiles');
  }
  async deleteWipe(id) {
    await this.run(this.db.rpc('delete_wipe', { p_id: id }), 'wipes', 'settings');
    await this.loadStats();
  }
  sendApplication(p) { return this.run(this.db.rpc('send_application', { p })); }
  async myApplication() { return (await this.run(this.db.rpc('my_application')))[0] || null; }
  decide(p_id, p_status, p_reply) { return this.run(this.db.rpc('decide_application', { p_id, p_status, p_reply }), 'applications', 'players'); }
  // Бот пишет кандидату в личку. Возвращает, дошло ли сообщение
  async sendReply(id) {
    const { data, error } = await this.db.functions.invoke('application-reply', { body: { id } });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Решение сохранено, но сообщение в Discord не ушло.');
    }
    await this.load('applications');
    return data.delivery;
  }
  // Сообщения Discord нигде не сохраняем: они живут только в открытой странице
  async chat(body) {
    const { data, error } = await this.db.functions.invoke('discord-chat', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Чат Discord сейчас недоступен.');
    }
    return data;
  }
  /* Рассылка и бот Telegram */
  async loadRooms() { this.merge({ rooms: await this.run(this.db.rpc('tg_rooms')) }); this.loadTodo(); }
  async loadBoard() { const tg = await this.run(this.db.rpc('tg_board')); this.set({ tg }); this.loadTodo(); }
  loadTodo() { if (['admin', 'owner'].includes(this.state.me?.access)) this.db.rpc('tg_todo').then(({ data }) => { if (typeof data === 'number') this.set({ tgTodo: data }); }, () => {}); }
  tgMatch(p_tg, p_discord) { return this.run(this.db.rpc('tg_match', { p_tg, p_discord })); }
  tgPerson(p_discord) { return this.run(this.db.rpc('tg_person', { p_discord })); }
  tgPass(p_discord) { return this.run(this.db.rpc('tg_pass', { p_discord })); }
  tgLink(who, discord_id) { return this.tgDo({ action: 'link', who, discord_id }); }
  tgSkip(p_id) { return this.run(this.db.rpc('tg_invite_skip', { p_id })); }
  tgMain(p_chat) { return this.run(this.db.rpc('tg_main', { p_chat })); }
  setSiteLinks(p_on) { return this.run(this.db.rpc('set_site_links', { p_on }), 'settings'); }
  tgMe() { return this.run(this.db.rpc('tg_me')); }
  tgCode() { return this.run(this.db.rpc('tg_code')); }
  tgUnlink() { return this.run(this.db.rpc('tg_unlink')); }
  notices() { return this.run(this.db.rpc('notices_list')); }
  stopNotice(p_id) { return this.run(this.db.rpc('notice_stop', { p_id })); }
  recallNotice(p_id) { return this.run(this.db.rpc('notice_recall', { p_id })).then(() => { this.tgDo({ action: 'work' }).catch(() => {}); }); }
  // Что ждёт отправки. Минуту можно передумать, потом будим бота. Закрыли страницу раньше: отправит расписание
  async loadOutbox() { this.set({ outbox: await this.run(this.db.rpc('notices_out')) }); }
  runOutbox() {
    if (this.outRun) return;
    this.outRun = setTimeout(async () => { let wait = 5000; try { await this.tgDo({ action: 'work' }); await this.loadOutbox(); } catch { wait = 30_000; /* отправит расписание */ } setTimeout(() => { this.outRun = null; }, wait); }, 1200);
  }
  async undoOutbox(x) { for (const p_id of x.ids) await this.run(this.db.rpc('notice_stop', { p_id })); await this.loadOutbox(); }
  personCard(p_who) { return this.run(this.db.rpc('person_card', { p_who })); }
  async sendNotice(p_id, p_body, pics, p_targets, p_opts = {}) {
    const p_pictures = pics.length ? await this.uploadPictures(pics) : [];
    try { await this.run(this.db.rpc('notice_create', { p_id, p_body, p_pictures, p_targets, p_opts })); } catch (e) { this.dropPictures(p_pictures); throw e; }
    this.loadOutbox().catch(() => {});
    return true;
  }
  async tgDo(body) {
    const { data, error } = await this.db.functions.invoke('telegram', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Бот Telegram сейчас не отвечает.');
    }
    if (data.no_token) throw new AppError('Ключ бота ещё не сохранён. Добавь секрет TELEGRAM_BOT_TOKEN в Supabase.');
    return data;
  }
  /* Штаб: приказ на вайп */
  // База игроков. null: раздел этому человеку закрыт
  async loadKnown() { const [known, knownAll] = await Promise.all([this.run(this.db.rpc('known_list')), this.run(this.db.rpc('known_all'))]); this.merge({ known, knownAll }); }
  async saveKnown({ reason, ...e }) { await this.run(this.db.rpc('known_save', { p: { ...e, notes: reason } })); await this.loadKnown(); if (e.steam_id) setTimeout(() => this.loadKnown().catch(() => {}), 4000); }
  async dropKnown(p_id) { await this.run(this.db.rpc('known_drop', { p_id })); await this.loadKnown(); }
  async loadHq() { this.merge({ hq: await this.run(this.db.rpc('hq_board')) }); }
  async hqDo(body) {
    const { data, error } = await this.db.functions.invoke('hq', { body });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Не получилось. Попробуй ещё раз.');
    }
    return data;
  }
  async saveOrder(p) { await this.run(this.db.rpc('order_save', { p })); await this.loadHq(); return true; }
  // id: отправить новым сообщением. Без него бот только поправит то, что уже в Discord
  async postOrder(id = null) { try { await this.hqDo({ action: 'post', id }); } finally { await this.loadHq().catch(() => {}); } }
  async closeOrder(p_id) { await this.run(this.db.rpc('order_close', { p_id })); await this.postOrder().catch(() => {}); await this.loadHq(); }
  async setHome(p_square, p_note, p_place = null) { await this.run(this.db.rpc('home_set', { p_square, p_note, p_place })); await this.loadHq(); }
  /* Доска планирования */
  async loadPlans() { const n = (this.plansAt = (this.plansAt || 0) + 1), plans = await this.run(this.db.rpc('plans_board')); if (n === this.plansAt) this.merge({ plans }); }
  async planDo(fn, args) { try { return await this.run(this.db.rpc(fn, args)); } finally { await this.loadPlans().catch(() => {}); } }
  async readMap(plan) { const { data, error } = await this.db.functions.invoke('monuments', { body: { plan } }); if (error) throw new AppError('Монументы прочитать не вышло');
    // Эту карту прямо сейчас читает кто-то ещё: ждём готовое
    if (data.wait) { for (let i = 0; i < 6; i++) { await new Promise((ok) => setTimeout(ok, 2500)); const p = await this.run(this.db.rpc('plan_points', { p_plan: plan })); if (p) return p; } throw new AppError('Монументы прочитать не вышло'); }
    return data.points; }
  // Монументы: готовые из базы, а в первый раз функция читает файл карты
  planPoints(plan) {
    this.points ||= new Map();
    const w = plan.picture.world;
    if (!this.points.has(w)) {
      const get = (async () => (await this.run(this.db.rpc('plan_points', { p_plan: plan.id }))) || (await this.readMap(plan.id)))();
      this.points.set(w, get); get.catch(() => this.points.delete(w));
    }
    return this.points.get(w);
  }
  async addPlan(p_id, p_title, pic, map) {
    const paths = pic ? await this.uploadPictures([pic]) : [];
    try { return await this.planDo('plan_add', { p_id, p_title, p_picture: pic ? { path: paths[0] } : { url: map.image, sharp: map.sharp, world: map.world }, p_size: pic ? null : map.size }); } catch (e) { this.dropPictures(paths); throw e; }
  }
  /* Сборы, склад, итоги вайпа */
  async loadMeets() { this.merge({ meets: await this.run(this.db.rpc('meets_board')) }); }
  async meetDo(fn, args) { const r = await this.run(this.db.rpc(fn, args)); await this.loadMeets(); return r; }
  answerMeet(p_id, p_answer, p_role = null) { return this.meetDo('meet_answer', { p_id, p_answer, p_role }); }
  // Возвращает, сколько сообщений уйдёт. Не запустилось сразу: очередь подхватит расписание
  async saveMeet(p) { const n = await this.meetDo('meet_save', { p }); if (n) this.loadOutbox().catch(() => {}); if (!p.fresh) this.tgDo({ action: 'work' }).catch(() => {}); return n; }
  async cancelMeet(p_id, p_targets) { await this.meetDo('meet_cancel', { p_id, p_targets }); this.loadOutbox().catch(() => {}); this.tgDo({ action: 'work' }).catch(() => {}); }
  meetSeen(p_id) { return this.run(this.db.rpc('meet_seen', { p_id })); }
  markMeet(p_id, p_ids) { return this.meetDo('meet_mark', { p_id, p_ids }); }
  async postRooms(p_id, p_body, p_pictures, p_rooms) { await this.run(this.db.rpc('rooms_post', { p_id, p_body, p_pictures, p_rooms })); this.loadOutbox().catch(() => {}); }
  recapDone(p_id) { return this.run(this.db.rpc('wipe_recapped', { p_id }), 'wipes'); }
  async loadStock() { this.merge({ stock: await this.run(this.db.rpc('stock_board')) }); }
  async setStock(p) { await this.run(this.db.rpc('stock_set', { p })); await this.loadStock(); }
  /* Главная для своих. Расположение блоков помнит и браузер, чтобы страница не прыгала при открытии */
  homeAt(id) { const old = recall('spqr-home'); if (old?.id === id && !this.state.homeLayout) this.set({ homeLayout: old.layout }); }
  keepHome(layout) { keep('spqr-home', { id: this.state.me?.id, layout }); this.merge({ homeLayout: layout }); }
  async loadHome() { const { layout, ...home } = await this.run(this.db.rpc('home_board')); this.merge({ home }); this.keepHome(layout); }
  async arrangeHome(p) { await this.run(this.db.rpc('home_arrange', { p })); this.keepHome(p); }
  /* Доска задач */
  async loadBoard2() { const n = (this.boardAt = (this.boardAt || 0) + 1), board = await this.run(this.db.rpc('board_get')); if (n === this.boardAt) this.merge({ board }); }
  async boardDo(fn, args) { try { await this.run(this.db.rpc(fn, args)); } finally { await this.loadBoard2().catch(() => {}); } }
  saveTask(p) { return this.boardDo('task_save', { p }); }
  // Карточка встаёт на место сразу, база догоняет
  moveTask(p_id, p_col, p_before) { this.boardAt = (this.boardAt || 0) + 1; this.set({ board: moved(this.state.board, p_id, p_col, p_before) }); return this.boardDo('task_move', { p_id, p_col, p_before }); }
  dropTask(p_id) { return this.boardDo('task_drop', { p_id }); }
  saveCol(p_id, p_title, p_done) { return this.boardDo('col_save', { p_id, p_title, p_done }); }
  moveCol(p_id, p_step) { return this.boardDo('col_move', { p_id, p_step }); }
  dropCol(p_id) { return this.boardDo('col_drop', { p_id }); }
  voiceNow() { return this.run(this.db.rpc('voice_now')); }
  async voiceWake() {
    const { error } = await this.db.functions.invoke('voice', { body: {} });
    if (error) throw new AppError('Не удалось узнать, кто в голосовых.');
  }
  // Открытые чаты держим в памяти страницы и готовим заранее, поэтому лента появляется сразу. На диск ничего не пишем
  warmChats() {
    clearTimeout(this.timers.warm);
    this.timers.warm = setTimeout(async () => {
      for (const c of this.state.myChats.slice(0, 6)) {
        if (this.rooms.has(c.id) || document.hidden) continue;
        try { const r = await this.chat({ action: 'feed', chat: c.id }); if (!this.rooms.has(c.id) && this.uid) this.rooms.set(c.id, { d: r, tag: r.tag, full: Date.now() }); } catch { /* откроется обычным путём */ }
      }
    }, 1200);
  }
  linkSteam(extra) {
    const n = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem('spqr-steam', n); sessionStorage.setItem('spqr-steam-extra', extra ? '1' : ''); } catch { throw new AppError('Разреши сайту хранить данные в браузере и повтори.'); }
    location.href = `${SUPABASE_URL}/functions/v1/steam-link?step=start&n=${n}`;
  }
  // n доказывает, что привязку начали в этой же вкладке, а не подсунули чужую ссылку
  async finishSteam({ code, n, error }) {
    let mine = null, extra = false;
    try { mine = sessionStorage.getItem('spqr-steam'); extra = !!sessionStorage.getItem('spqr-steam-extra'); sessionStorage.removeItem('spqr-steam'); sessionStorage.removeItem('spqr-steam-extra'); } catch { /* хранилище закрыто */ }
    if (error) throw new AppError(error);
    if (!code || !n || n !== mine) throw new AppError('Привязка устарела. Попробуй ещё раз.');
    const r = await this.db.functions.invoke('steam-link', { body: { action: 'finish', code, extra } });
    if (r.error) {
      let text = '';
      try { text = (await r.error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'Не удалось привязать Steam.');
    }
    await this.enter(true);
    await this.loadMine();
    // Часы нового аккаунта подтянутся сразу, если Steam недавно не спрашивали. Иначе по расписанию
    if (this.state.phase === 'ready') Promise.allSettled([this.games('sync'), this.syncStats()]).then(() => Promise.allSettled([this.load('players'), this.loadMine()]));
  }
  // Обновить свои данные Steam прямо сейчас. Возвращает, открыта ли статистика Rust
  async refreshMe() {
    const [data] = await Promise.all([this.steam({ action: 'me' }), this.state.phase === 'ready' ? this.games('me').catch(() => {}) : null]);
    if (data.no_key) throw new AppError('Ключ Steam ещё не подключён.');
    if (data.skipped) throw new AppError('Данные обновлялись только что. Подожди 20 секунд.');
    await Promise.all([this.loadMine(), ...(this.state.phase === 'ready' ? [this.load('players'), this.loadStats()] : [])]);
    const me = this.state.mine?.player?.id;
    if (me && this.state.phase === 'ready') await this.loadPlayerGames(me);
    return data.stats;
  }
  async loadMine() {
    const { data, error } = await this.db.rpc('my_profile');
    if (error) throw explain(error);
    this.set({ mine: data || {} });
  }
  async setRole(member, role, on) {
    await this.discord({ action: 'set_role', member, role, on });
    await Promise.all(['discord_members', 'players'].map((t) => this.load(t)));
  }
  async syncBm(ids) {
    // Ключа BattleMetrics нет: повторно не спрашиваем
    if (!ids && this.state.bmToken === false) return;
    if (!this.state.players.some((p) => p.bm_id && (!ids || ids.includes(p.id)))) return;
    const { data, error } = await this.db.functions.invoke('battlemetrics', { body: { ids } });
    if (error) {
      let text = '';
      try { text = (await error.context.json()).error; } catch { /* ответа нет */ }
      throw new AppError(text || 'BattleMetrics сейчас недоступен.');
    }
    this.set({ bmToken: !data.no_token });
    if (data.updated) await this.load('players');
  }
  async syncYoutube() {
    const { error } = await this.db.functions.invoke('youtube', { body: {} });
    if (error) throw new AppError('Видео загрузятся позже: YouTube сейчас не отвечает.');
    await this.loadPublic();
  }
  async resolveNames(names) {
    if (!['owner', 'admin'].includes(this.state.me?.access)) {
      const { data, error } = await this.db.functions.invoke('cards', { body: { names } });
      if (error) throw new AppError('Steam сейчас не отвечает. Попробуй позже или вставь ссылку вида steamcommunity.com/profiles/…');
      return data.found;
    }
    const data = await this.steam({ action: 'resolve', names });
    if (data.no_key) throw new AppError('Короткие ссылки заработают после подключения ключа Steam. Пока добавь SteamID цифрами.');
    return data.found;
  }
  // Обновление по расписанию молчит об ошибках, запуск вручную сообщает
  async syncSteam(ids) {
    try {
      // Сначала дешёвый вопрос базе: функцию запускаем, только когда данные правда устарели
      if (!ids) { const { data: due, error } = await this.db.rpc('steam_due'); if (!error && due === false) return undefined; }
      const data = await this.steam({ action: 'sync', ids });
      if (ids || data.changed) await this.load('players');
      return data;
    } catch (e) { if (ids) throw e; }
  }
}

