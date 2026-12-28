-- Сборы с ответами, склад с целью рейда, итоги вайпа. Таблицы закрыты, сайт ходит через функции ниже
create table private.meets (
  id uuid primary key, title text not null check (char_length(btrim(title)) between 1 and 100), body text not null default '' check (char_length(body) <= 1000),
  starts_at timestamptz not null, roles jsonb not null default '[]', tiers text[] not null default '{}', vias text[] not null default '{}', rooms jsonb not null default '[]',
  remind int check (remind between 5 and 1440), author_id uuid references public.profiles (id) on delete set null, by_name text not null,
  created_at timestamptz not null default now(), canceled_at timestamptz, reminded_at timestamptz
);
create index on private.meets (starts_at desc);
create table private.meet_answers (
  meet_id uuid not null references private.meets (id) on delete cascade, discord_id text not null,
  answer text not null check (answer in ('yes', 'maybe', 'no')), role text, via text not null, at timestamptz not null default now(), primary key (meet_id, discord_id)
);
-- Явку отмечает админ
create table private.meet_came (
  meet_id uuid not null references private.meets (id) on delete cascade, discord_id text not null, here boolean not null default true, by_name text not null, primary key (meet_id, discord_id)
);

-- Рассылка умеет писать не только в личку, но и в чаты. В discord_id тогда лежит номер чата
alter table private.notices add column meet_id uuid references private.meets (id) on delete set null;
alter table private.notice_targets drop constraint notice_targets_via_check;
alter table private.notice_targets add constraint notice_targets_via_check check (via in ('discord', 'telegram', 'chat_dc', 'chat_tg'));
-- Версия подписки на события Telegram и ключ, которым Discord подписывает нажатия кнопок
alter table private.telegram add column hook_version int not null default 1;
alter table private.discord_state add column app_key text, add column buttons_at timestamptz;

create or replace function public.tg_state() returns jsonb
language sql stable security definer set search_path = ''
as $$ select to_jsonb(t) || jsonb_build_object('main_chat', t.main_chat::text, 'bot_id', t.bot_id::text, 'site_links', coalesce((select s.site_links from public.settings s), false),
  'dc_buttons', (select d.buttons_at is not null from private.discord_state d limit 1)) from private.telegram t $$;
create function public.tg_hooked(p_version int) returns void
language sql security definer set search_path = '' as $$ update private.telegram set hook_version = p_version where id $$;
create function public.discord_app_set(p_key text, p_on boolean) returns void
language sql security definer set search_path = ''
as $$ update private.discord_state set app_key = p_key, buttons_at = case when p_on then now() end where true $$;
create function public.discord_app_key() returns text
language sql stable security definer set search_path = '' as $$ select app_key from private.discord_state limit 1 $$;

/* ---------- Куда можно написать ---------- */
-- Чаты Discord только те, что открыты самому админу по его ролям
create function private.my_rooms() returns table (via text, id text, title text, target text)
language sql stable security definer set search_path = ''
as $$
  select 'chat_tg', c.chat_id::text, c.title, c.chat_id::text from private.tg_chats c where c.bot_in
  union all select 'chat_dc', m.id::text, m.name, c.channel_id from public.my_chats() m join public.chats c on c.id = m.id
$$;
-- [{via, id}] с сайта в проверенный список [{via, id, title}] с настоящими номерами чатов
create function private.rooms_of(p jsonb) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('via', r.via, 'id', r.target, 'title', r.title)), '[]')
  from jsonb_to_recordset(case when jsonb_typeof(p) = 'array' then p else '[]' end) x(via text, id text) join private.my_rooms() r on r.via = x.via and r.id = x.id
$$;

/* ---------- Письма о сборе ---------- */
create function private.meet_when(t timestamptz) returns text
language sql stable set search_path = ''
as $$
  select (array['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'])[extract(isodow from m)::int] || ', ' || extract(day from m)::int || ' '
    || (array['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'])[extract(month from m)::int] || ', ' || to_char(m, 'HH24:MI') || ' МСК'
  from (select t at time zone 'Europe/Moscow' m) x
$$;
create function private.meet_text(m private.meets, p_kind text) returns text
language sql stable set search_path = ''
as $$
  select left(case p_kind when 'cancel' then 'Сбор отменён: ' when 'moved' then 'Сбор изменился: ' when 'remind' then 'Скоро сбор: ' else 'Сбор: ' end || m.title || E'\n' || private.meet_when(m.starts_at)
    || case when p_kind = 'cancel' or m.body = '' then '' else E'\n\n' || m.body end
    || case when p_kind in ('cancel', 'remind') or jsonb_array_length(m.roles) = 0 then ''
       else E'\n\nНужны: ' || (select string_agg((r ->> 'name') || ' (' || (r ->> 'need') || ')', ', ') from jsonb_array_elements(m.roles) r) end, 1800)
$$;
-- p_all: всем, кого выбрал админ. Иначе только тем, кто ответил «Буду» или «Может быть»
create function private.meet_push(m private.meets, p_kind text, p_all boolean, p_rooms boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare n uuid := gen_random_uuid(); k int;
begin
  insert into private.notices (id, author_id, by_name, body, meet_id) values (n, m.author_id, m.by_name, private.meet_text(m, p_kind), case when p_kind <> 'cancel' then m.id end);
  if p_all then
    insert into private.notice_targets (notice_id, discord_id, via, name)
    select n, d.id, v.via, d.nick from public.discord_members d cross join unnest(m.vias) v(via)
    where private.clan_tier(d.roles) = any (m.tiers) and (v.via = 'discord' or exists (select 1 from private.tg_people p where p.discord_id = d.id and p.started));
  else
    insert into private.notice_targets (notice_id, discord_id, via, name)
    select n, d.id, case when exists (select 1 from private.tg_people p where p.discord_id = d.id and p.started) then 'telegram' else 'discord' end, d.nick
    from private.meet_answers a join public.discord_members d on d.id = a.discord_id
    where a.meet_id = m.id and a.answer in ('yes', 'maybe') and private.clan_tier(d.roles) is not null;
  end if;
  if p_rooms then
    insert into private.notice_targets (notice_id, discord_id, via, name) select n, r.id, r.via, r.title from jsonb_to_recordset(m.rooms) r(via text, id text, title text);
  end if;
  select count(*) into k from private.notice_targets where notice_id = n;
  if k = 0 then raise exception 'nobody' using errcode = 'SP000'; end if;
  return k;
-- Писать некому: вставка откатывается, пустой записи в истории не остаётся
exception when sqlstate 'SP000' then return 0;
end $$;

/* ---------- Сборы на сайте ---------- */
create function private.need_member() returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.is_member()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return (select discord_id from public.profiles where id = (select auth.uid()));
end $$;
create function public.meets_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare me text := private.need_member(); adm boolean := (select private.is_admin());
begin
  return jsonb_build_object(
    'list', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at) from (
      select m.id, m.title, m.body, m.starts_at, m.roles, m.remind, m.by_name, m.canceled_at, m.created_at,
        coalesce((select jsonb_agg(jsonb_build_object('id', a.discord_id, 'answer', a.answer, 'role', a.role) order by a.at) from private.meet_answers a where a.meet_id = m.id), '[]') answers,
        (select count(*) from private.meet_came c where c.meet_id = m.id and c.here) came_n,
        exists (select 1 from private.meet_came c where c.meet_id = m.id and c.here and c.discord_id = me) i_came,
        case when adm then coalesce((select jsonb_agg(c.discord_id) from private.meet_came c where c.meet_id = m.id and c.here), '[]') end came,
        case when adm then jsonb_build_object('tiers', m.tiers, 'rooms', jsonb_array_length(m.rooms)) end sent
      from private.meets m order by m.starts_at desc limit 60) x), '[]'),
    'me', me,
    'rooms', case when adm then coalesce((select jsonb_agg(jsonb_build_object('via', r.via, 'id', r.id, 'title', r.title)) from private.my_rooms() r), '[]') end,
    'reach', case when adm then coalesce((select jsonb_agg(p.discord_id) from private.tg_people p where p.started and p.discord_id is not null), '[]') end);
end $$;

create function private.meet_open(m private.meets) returns boolean
language sql stable set search_path = '' as $$ select m.id is not null and m.canceled_at is null and m.starts_at > now() - interval '3 hours' $$;

-- Новый сбор или правка. Возвращает, скольким уйдёт письмо
create function public.meet_save(p jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); m private.meets; old private.meets; r jsonb; roles jsonb := '[]'; at timestamptz; rem int; fresh boolean;
begin
  select * into old from private.meets where id = (p ->> 'id')::uuid for update;
  fresh := old.id is null;
  -- Повторное нажатие той же формы второй сбор не создаёт
  if not fresh and (p ->> 'fresh')::boolean then return 0; end if;
  if not fresh and old.canceled_at is not null then raise exception 'Этот сбор уже отменён'; end if;
  at := (p ->> 'starts_at')::timestamptz;
  if at is null or at < now() or at > now() + interval '1 year' then raise exception 'Время сбора должно быть впереди, не дальше года'; end if;
  if btrim(coalesce(p ->> 'title', '')) = '' then raise exception 'Напиши, что за сбор'; end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'roles', '[]')) loop
    if btrim(coalesce(r ->> 'name', '')) = '' or char_length(r ->> 'name') > 30 or coalesce(r ->> 'need', '') !~ '^[1-9][0-9]?$' then raise exception 'Проверь роли: название до 30 букв и число от 1 до 99'; end if;
    roles := roles || jsonb_build_object('name', btrim(r ->> 'name'), 'need', (r ->> 'need')::int);
  end loop;
  if jsonb_array_length(roles) > 12 then raise exception 'Не больше 12 ролей'; end if;
  if (select count(distinct x ->> 'name') from jsonb_array_elements(roles) x) < jsonb_array_length(roles) then raise exception 'Роли повторяются'; end if;
  rem := nullif(p ->> 'remind', '')::int;
  insert into private.meets as t (id, title, body, starts_at, roles, tiers, vias, rooms, remind, author_id, by_name, reminded_at)
  values ((p ->> 'id')::uuid, btrim(p ->> 'title'), btrim(coalesce(p ->> 'body', '')), at, roles,
    array(select x from jsonb_array_elements_text(coalesce(p -> 'tiers', '[]')) x where x in ('citizen', 'reserve', 'recruit')),
    array(select x from jsonb_array_elements_text(coalesce(p -> 'vias', '[]')) x where x in ('discord', 'telegram')),
    private.rooms_of(p -> 'rooms'), rem, (select auth.uid()), who, case when at - make_interval(mins => rem) <= now() then now() end)
  on conflict (id) do update set title = excluded.title, body = excluded.body, starts_at = excluded.starts_at, roles = excluded.roles, remind = excluded.remind,
    reminded_at = case when t.starts_at = excluded.starts_at and t.remind is not distinct from excluded.remind then t.reminded_at else excluded.reminded_at end
  returning * into m;
  if fresh then return case when m.vias <> '{}' and m.tiers <> '{}' or m.rooms <> '[]' then private.meet_push(m, 'invite', true, true) else 0 end; end if;
  -- Роль убрали из сбора: у тех, кто её занял, ответ остаётся, роль снимаем
  update private.meet_answers a set role = null where a.meet_id = m.id and a.role is not null and not exists (select 1 from jsonb_array_elements(m.roles) x where x ->> 'name' = a.role);
  return case when (p ->> 'tell')::boolean then private.meet_push(m, 'moved', false, true) else 0 end;
end $$;
create function public.meet_cancel(p_id uuid, p_tell boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare m private.meets;
begin
  perform private.need_admin();
  update private.meets set canceled_at = now() where id = p_id and canceled_at is null and starts_at > now() - interval '3 hours' returning * into m;
  if m.id is null then raise exception 'Этот сбор уже прошёл или отменён'; end if;
  -- Ещё не ушедшие приглашения останавливаем, иначе человек получит их после отмены
  update private.notice_targets t set state = 'stop' from private.notices n where n.id = t.notice_id and n.meet_id = m.id and t.state = 'wait';
  return case when p_tell then private.meet_push(m, 'cancel', false, true) else 0 end;
end $$;

create function private.meet_put(m private.meets, p_who text, p_answer text, p_role text, p_via text) returns void
language plpgsql security definer set search_path = ''
as $$
declare need int;
begin
  if p_answer not in ('yes', 'maybe', 'no') then raise exception 'Неизвестный ответ'; end if;
  if p_role is not null then
    -- Двое не займут последнее место одновременно
    perform 1 from private.meets where id = m.id for update;
    select (x ->> 'need')::int into need from jsonb_array_elements(m.roles) x where x ->> 'name' = p_role;
    if need is null then raise exception 'Такой роли в этом сборе нет'; end if;
    if p_answer = 'yes' and (select count(*) from private.meet_answers a where a.meet_id = m.id and a.role = p_role and a.answer = 'yes' and a.discord_id <> p_who) >= need then
      raise exception 'Роль «%» уже занята', p_role; end if;
  end if;
  insert into private.meet_answers as a (meet_id, discord_id, answer, role, via) values (m.id, p_who, p_answer, case when p_answer = 'yes' then p_role end, p_via)
    on conflict (meet_id, discord_id) do update set answer = excluded.answer, via = excluded.via, at = case when a.answer = excluded.answer then a.at else now() end,
      -- Кнопка в сообщении роль не меняет, если человек по-прежнему идёт
      role = case when excluded.answer <> 'yes' then null when p_via = 'site' then excluded.role else a.role end;
end $$;
create function public.meet_answer(p_id uuid, p_answer text, p_role text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare me text := private.need_member(); m private.meets;
begin
  if me is null then raise exception 'К твоему профилю не привязан Discord'; end if;
  select * into m from private.meets where id = p_id;
  if not private.meet_open(m) then raise exception 'Этот сбор уже прошёл или отменён'; end if;
  perform private.meet_put(m, me, p_answer, nullif(p_role, ''), 'site');
end $$;
-- Нажатие кнопки под сообщением бота
create function public.meet_reply(p_via text, p_who text, p_id uuid, p_answer text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare m private.meets; d text := p_who;
begin
  if p_via = 'telegram' then
    select discord_id into d from private.tg_people where tg_id = p_who::bigint;
    if d is null then return jsonb_build_object('ok', false, 'text', 'Сначала привяжи Telegram: попроси у админа клана личную ссылку'); end if;
  end if;
  if not exists (select 1 from public.discord_members where id = d and private.clan_tier(roles) is not null) then return jsonb_build_object('ok', false, 'text', 'Отвечать могут только участники клана'); end if;
  select * into m from private.meets where id = p_id;
  if not private.meet_open(m) then return jsonb_build_object('ok', false, 'text', 'Этот сбор уже прошёл или отменён'); end if;
  perform private.meet_put(m, d, p_answer, null, p_via);
  return jsonb_build_object('ok', true, 'text', case p_answer when 'yes' then 'Записал: ты будешь. ' when 'maybe' then 'Записал: может быть. ' else 'Записал: тебя не будет. ' end
    || case when p_answer = 'no' then m.title else m.title || ', ' || private.meet_when(m.starts_at) end);
end $$;

-- Подсказка для явки: кто в это время играл в Rust. Только по сеансам тех, кто дал согласие
create function public.meet_seen(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare m private.meets;
begin
  perform private.need_admin();
  select * into m from private.meets where id = p_id;
  return coalesce((select jsonb_agg(distinct coalesce(b.discord_id, p.discord_id)) from public.play_sessions s join public.players p on p.id = s.player_id left join public.players b on b.id = p.main_id
    where coalesce(b.discord_id, p.discord_id) is not null
      and least(coalesce(s.ended_at, s.seen_at), m.starts_at + interval '3 hours') - greatest(s.started_at, m.starts_at - interval '15 minutes') >= interval '10 minutes'), '[]');
end $$;
create function public.meet_mark(p_id uuid, p_ids text[]) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); n int;
begin
  if not exists (select 1 from private.meets where id = p_id and starts_at <= now() and canceled_at is null) then raise exception 'Явку отмечают после начала сбора'; end if;
  update private.meet_came set here = false where meet_id = p_id and here;
  insert into private.meet_came (meet_id, discord_id, here, by_name) select distinct p_id, d.id, true, who from unnest(p_ids) x join public.discord_members d on d.id = x
    on conflict (meet_id, discord_id) do update set here = true, by_name = excluded.by_name;
  get diagnostics n = row_count;
  return n;
end $$;

-- Раз в минуту: напомнить тем, кто идёт
create function private.meet_tick() returns void
language plpgsql security definer set search_path = ''
as $$
declare m private.meets;
begin
  for m in select * from private.meets where remind is not null and reminded_at is null and canceled_at is null and starts_at > now() and starts_at - make_interval(mins => remind) <= now() for update skip locked loop
    update private.meets set reminded_at = now() where id = m.id;
    perform private.meet_push(m, 'remind', false, false);
  end loop;
end $$;
select cron.schedule('spqr-meets', '* * * * *', $cron$
  select private.meet_tick() where exists (select 1 from private.meets where remind is not null and reminded_at is null and canceled_at is null and starts_at > now() and starts_at < now() + interval '25 hours')
$cron$);

-- Очередь: у чатов номер чата уже лежит в адресате, под сообщением о живом сборе нужны кнопки
create or replace function public.notice_take(p_limit int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare res jsonb;
begin
  update private.notice_targets set state = 'error' where state = 'busy' and taken_at < now() - interval '5 minutes';
  perform pg_advisory_xact_lock(815001);
  if exists (select 1 from private.notice_targets where state = 'busy') then return '[]'; end if;
  with x as (
      select t.notice_id, t.discord_id, t.via from private.notice_targets t join private.notices n on n.id = t.notice_id where t.state = 'wait' order by t.via like 'chat%' desc, n.created_at, t.via desc, t.name limit p_limit),
    u as (update private.notice_targets t set state = 'busy', taken_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'tg_id', p.tg_id::text, 'started', coalesce(p.started, false), 'body', n.body, 'pictures', n.pictures,
    'meet', (select m.id from private.meets m where m.id = n.meet_id and private.meet_open(m)))) into res
    from u join private.notices n on n.id = u.notice_id left join private.tg_people p on p.discord_id = u.discord_id and u.via = 'telegram';
  return coalesce(res, '[]');
end $$;

/* ---------- Сообщение в чаты: итоги вайпа ---------- */
create function public.rooms_post(p_id uuid, p_body text, p_pictures text[], p_rooms jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); me uuid := (select auth.uid()); n int; r jsonb := private.rooms_of(p_rooms);
begin
  if exists (select 1 from private.notices where id = p_id) then return 0; end if;
  if r = '[]' then raise exception 'Выбери хотя бы один чат'; end if;
  if exists (select 1 from unnest(coalesce(p_pictures, '{}')) x where x !~ ('^' || me::text || '/[0-9a-f-]{36}\.jpg$')) then raise exception 'Неверная картинка'; end if;
  insert into private.notices (id, author_id, by_name, body, pictures) values (p_id, me, who, btrim(coalesce(p_body, '')), coalesce(p_pictures, '{}'));
  insert into private.notice_targets (notice_id, discord_id, via, name) select p_id, x.id, x.via, x.title from jsonb_to_recordset(r) x(via text, id text, title text);
  get diagnostics n = row_count;
  return n;
end $$;
alter table public.wipes add column recap_at timestamptz;
create function public.wipe_recapped(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$ begin perform private.need_admin(); update public.wipes set recap_at = now() where id = p_id; end $$;

/* ---------- Склад и цель рейда ---------- */
create table private.stock (
  item text primary key check (item in ('c4', 'rocket', 'satchel', 'ammo', 'beancan', 'expl', 'sulfur', 'powder', 'coal', 'metal', 'fuel', 'cloth', 'tech', 'pipe', 'rope', 'scrap', 'hqm')),
  qty int not null default 0 check (qty between 0 and 10000000), by_name text not null, at timestamptz not null default now()
);
create table private.stock_log (
  id bigint generated always as identity primary key, item text not null, delta int not null, qty int not null, by_name text not null, at timestamptz not null default now()
);
create table private.raid_goal (id boolean primary key default true check (id), title text not null default '' check (char_length(title) <= 80), plan jsonb not null default '[]', kit text not null default 'cheap', by_name text, at timestamptz);
insert into private.raid_goal default values;

create function private.my_nick() returns text
language sql stable security definer set search_path = ''
as $$ select coalesce((select m.nick from public.discord_members m where m.id = p.discord_id), p.display_name, 'Участник') from public.profiles p where p.id = (select auth.uid()) $$;
create function public.stock_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_member();
  return jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.item, s.qty) from private.stock s where s.qty > 0), '{}'),
    'goal', (select to_jsonb(g) - 'id' from private.raid_goal g),
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.id desc) from (select * from private.stock_log order by id desc limit 40) l), '[]'));
end $$;
-- Меняем на разницу, а не на готовое число: двое могут складывать одновременно
create function public.stock_change(p_item text, p_delta int) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text; q int;
begin
  perform private.need_member();
  who := private.my_nick();
  if p_delta is null or p_delta = 0 or abs(p_delta) > 10000000 then raise exception 'Укажи, сколько положить или взять'; end if;
  insert into private.stock as s (item, qty, by_name) values (p_item, 0, who) on conflict (item) do nothing;
  select qty into q from private.stock where item = p_item for update;
  if q + p_delta < 0 then raise exception 'На складе только %, столько не взять', q; end if;
  if q + p_delta > 10000000 then raise exception 'Слишком большое число'; end if;
  update private.stock set qty = q + p_delta, by_name = who, at = now() where item = p_item;
  insert into private.stock_log (item, delta, qty, by_name) values (p_item, p_delta, q + p_delta, who);
  return q + p_delta;
end $$;
create function public.goal_set(p_title text, p_plan jsonb, p_kit text) returns void
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); x jsonb;
begin
  if jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) > 40 then raise exception 'Неверный план рейда'; end if;
  for x in select * from jsonb_array_elements(p_plan) loop
    if jsonb_typeof(x) <> 'array' or coalesce(x ->> 0, '') !~ '^[a-z-]{2,30}$' or coalesce(x ->> 1, '') !~ '^[1-9][0-9]{0,2}$' then raise exception 'Неверный план рейда'; end if;
  end loop;
  if p_kit not in ('cheap', 'c4', 'rocket', 'satchel', 'ammo', 'beancan') then raise exception 'Неизвестный набор'; end if;
  update private.raid_goal set title = btrim(coalesce(p_title, '')), plan = p_plan, kit = p_kit, by_name = who, at = now() where id;
end $$;
-- Новый вайп: на складе пусто, цели нет
create function private.stock_wipe() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.stock_log (item, delta, qty, by_name) select item, -qty, 0, 'Новый вайп' from private.stock where qty > 0;
  update private.stock set qty = 0, by_name = 'Новый вайп', at = now() where qty > 0;
  update private.raid_goal set title = '', plan = '[]', at = now(), by_name = null where id;
  return null;
end $$;
create trigger stock_wipe after insert on public.wipes for each statement execute function private.stock_wipe();

-- Отозвал согласие: связь с Telegram рвём, отметки явки снимаем
create or replace function private.tg_forget() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false where discord_id = new.discord_id;
  update private.tg_passes set expires_at = now() where discord_id = new.discord_id;
  update private.meet_came set here = false where discord_id = new.discord_id;
  return new;
end $$;

/* ---------- Доступ ---------- */
revoke execute on function private.my_rooms(), private.rooms_of(jsonb), private.meet_when(timestamptz), private.meet_text(private.meets, text), private.meet_push(private.meets, text, boolean, boolean), private.need_member(),
  private.meet_open(private.meets), private.meet_put(private.meets, text, text, text, text), private.meet_tick(), private.my_nick(), private.stock_wipe() from public, anon, authenticated;
revoke execute on function public.meets_board(), public.meet_save(jsonb), public.meet_cancel(uuid, boolean), public.meet_answer(uuid, text, text), public.meet_seen(uuid), public.meet_mark(uuid, text[]),
  public.rooms_post(uuid, text, text[], jsonb), public.wipe_recapped(uuid), public.stock_board(), public.stock_change(text, int), public.goal_set(text, jsonb, text) from public, anon;
grant execute on function public.meets_board(), public.meet_save(jsonb), public.meet_cancel(uuid, boolean), public.meet_answer(uuid, text, text), public.meet_seen(uuid), public.meet_mark(uuid, text[]),
  public.rooms_post(uuid, text, text[], jsonb), public.wipe_recapped(uuid), public.stock_board(), public.stock_change(text, int), public.goal_set(text, jsonb, text) to authenticated;
revoke execute on function public.tg_hooked(int), public.discord_app_set(text, boolean), public.discord_app_key(), public.meet_reply(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.tg_hooked(int), public.discord_app_set(text, boolean), public.discord_app_key(), public.meet_reply(text, text, uuid, text) to service_role;
