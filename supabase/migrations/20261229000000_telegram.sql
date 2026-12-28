-- Бот Telegram: привязка людей, учёт основного чата, приглашения и рассылка уведомлений.
-- Все таблицы закрыты. Сайт ходит через функции ниже, сам бот через сервисный ключ.
create table private.telegram (
  id boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  bot_id bigint, bot_username text, connected_at timestamptz, main_chat bigint
);
insert into private.telegram default values;

-- Чаты, куда добавили бота. Основной выбирает владелец сайта
create table private.tg_chats (
  chat_id bigint primary key, title text not null default '', bot_in boolean not null default false,
  can_ban boolean not null default false, can_invite boolean not null default false, seen_at timestamptz not null default now()
);

-- Люди в Telegram. discord_id связывает с участником клана
create table private.tg_people (
  tg_id bigint primary key, name text not null default '', username text,
  discord_id text unique, linked_how text check (linked_how in ('self', 'invite', 'admin')), linked_at timestamptz,
  -- Писать первым бот не может: человек сам нажимает «Старт»
  started boolean not null default false
);
-- Кто сидит в основном чате. Тексты сообщений бот не сохраняет
create table private.tg_seats (
  chat_id bigint not null, tg_id bigint not null references private.tg_people (tg_id) on delete cascade,
  inside boolean not null default true, boss boolean not null default false, seen_at timestamptz not null default now(),
  removed_by text, removed_at timestamptz, primary key (chat_id, tg_id)
);
create table private.tg_codes (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  code text not null unique, expires_at timestamptz not null
);
-- Кого пора позвать в основной чат. Строка появляется, когда человек получил гражданство
create table private.tg_invites (
  id uuid primary key default gen_random_uuid(), discord_id text not null, was_reserve boolean not null default false,
  state text not null default 'new' check (state in ('new', 'sent', 'joined', 'skip')),
  via text, link_name text unique, by_name text, created_at timestamptz not null default now(), done_at timestamptz
);
create unique index on private.tg_invites (discord_id) where state = 'new';

create table private.notices (
  id uuid primary key, author_id uuid references public.profiles (id) on delete set null, by_name text not null,
  body text not null check (char_length(body) <= 1800), pictures text[] not null default '{}' check (cardinality(pictures) <= 4),
  created_at timestamptz not null default now(), check (btrim(body) <> '' or cardinality(pictures) > 0)
);
create table private.notice_targets (
  notice_id uuid not null references private.notices (id) on delete cascade, discord_id text not null,
  via text not null check (via in ('discord', 'telegram')), name text not null,
  state text not null default 'wait' check (state in ('wait', 'busy', 'sent', 'closed', 'error', 'stop')),
  taken_at timestamptz, primary key (notice_id, discord_id, via)
);
create index on private.notice_targets (state) where state in ('wait', 'busy');

/* ---------- Кто есть кто ---------- */
create function private.clan_tier(p_roles text[]) returns text
language sql stable security definer set search_path = ''
as $$
  select case when s.citizen_role_id = any (p_roles) or exists (select 1 from public.ranks r where r.access is not null and r.discord_role_id = any (p_roles)) then 'citizen'
    when s.reserve_role_id = any (p_roles) then 'reserve' when s.recruit_role_id = any (p_roles) then 'recruit' end
  from public.settings s
$$;

-- Стал гражданином: ставим в очередь на приглашение. Решает админ
create function private.tg_new_citizen() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare s public.settings; was boolean;
begin
  if new.roles is not distinct from old.roles then return new; end if;
  select * into s from public.settings;
  -- Резерв сняли раньше, чем дали гражданство: запоминаем это в строке приглашения
  if private.clan_tier(new.roles) is distinct from 'citizen' or private.clan_tier(old.roles) = 'citizen' then return new; end if;
  was := coalesce(s.reserve_role_id = any (old.roles) or s.reserve_role_id = any (new.roles), false)
    or exists (select 1 from public.member_actions a where a.discord_id = new.id and a.kind = 'reserve' and a.created_at > now() - interval '1 year');
  if exists (select 1 from private.tg_people p join private.telegram t on true join private.tg_seats c on c.chat_id = t.main_chat and c.tg_id = p.tg_id and c.inside
    where p.discord_id = new.id) then return new; end if;
  insert into private.tg_invites (discord_id, was_reserve) values (new.id, was) on conflict (discord_id) where state = 'new' do nothing;
  return new;
end $$;
create trigger tg_new_citizen after update of roles on public.discord_members for each row execute function private.tg_new_citizen();

-- Отозвал согласие: связь с Telegram рвём
create function private.tg_forget() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false where discord_id = new.discord_id;
  return new;
end $$;
create trigger tg_forget after update of agreed_version on public.profiles for each row
  when (old.agreed_version is not null and new.agreed_version is null) execute function private.tg_forget();
revoke execute on function private.clan_tier(text[]), private.tg_new_citizen(), private.tg_forget() from public, anon, authenticated;

/* ---------- Профиль: свой Telegram ---------- */
create function public.tg_me() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('bot', t.bot_username, 'name', p.name, 'username', p.username, 'linked', p.tg_id is not null, 'started', coalesce(p.started, false))
  from private.telegram t left join private.tg_people p on p.discord_id = (select discord_id from public.profiles where id = (select auth.uid()))
  where (select auth.uid()) is not null
$$;
create function public.tg_code() returns text
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles; k text := replace(gen_random_uuid()::text, '-', '');
begin
  select p.* into me from public.profiles p join public.discord_members m on m.id = p.discord_id where p.id = (select auth.uid());
  if me.id is null or private.tier_of(me.id) is null then raise exception 'Telegram привязывают только участники клана' using errcode = '42501'; end if;
  if (select bot_username from private.telegram) is null then raise exception 'Бот Telegram ещё не подключён'; end if;
  insert into private.tg_codes values (me.id, k, now() + interval '20 minutes')
    on conflict (profile_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return k;
end $$;
create function public.tg_unlink() returns void
language sql security definer set search_path = ''
as $$
  update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false
  where discord_id = (select discord_id from public.profiles where id = (select auth.uid()))
$$;

/* ---------- Страница админа ---------- */
create function private.need_admin() returns text
language plpgsql stable security definer set search_path = ''
as $$
declare n text;
begin
  select display_name into n from public.profiles where id = (select auth.uid()) and access in ('admin', 'owner');
  if n is null then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return n;
end $$;

-- Люди основного чата с их нынешним статусом. leave: пора убрать
create function private.tg_room() returns table (tg_id bigint, name text, username text, discord_id text, linked_how text, boss boolean, tier text, on_server boolean, leave boolean)
language sql stable security definer set search_path = ''
as $$
  select p.tg_id, p.name, p.username, p.discord_id, p.linked_how, c.boss, private.clan_tier(m.roles), m.id is not null,
    p.discord_id is not null and not c.boss and private.clan_tier(coalesce(m.roles, '{}')) is distinct from 'citizen'
  from private.telegram t join private.tg_seats c on c.chat_id = t.main_chat and c.inside
  join private.tg_people p on p.tg_id = c.tg_id left join public.discord_members m on m.id = p.discord_id
$$;

create function public.tg_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  return (select jsonb_build_object('bot', t.bot_username, 'main', t.main_chat::text,
    'chats', coalesce((select jsonb_agg(jsonb_build_object('id', c.chat_id::text, 'title', c.title, 'can_ban', c.can_ban, 'can_invite', c.can_invite) order by c.title) from private.tg_chats c where c.bot_in), '[]'),
    'room', coalesce((select jsonb_agg(jsonb_build_object('tg_id', r.tg_id::text, 'name', r.name, 'username', r.username, 'discord_id', r.discord_id, 'how', r.linked_how, 'boss', r.boss, 'tier', r.tier, 'on_server', r.on_server, 'leave', r.leave) order by r.name) from private.tg_room() r), '[]'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'discord_id', i.discord_id, 'was_reserve', i.was_reserve, 'at', i.created_at,
        'told', (select max(a.created_at) from public.member_actions a where a.discord_id = i.discord_id and a.kind = 'citizen' and a.delivery = 'sent' and a.created_at > i.created_at - interval '10 minutes')) order by i.created_at desc)
      from private.tg_invites i join public.discord_members m on m.id = i.discord_id where i.state = 'new' and private.clan_tier(m.roles) = 'citizen'), '[]'),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('discord_id', i.discord_id, 'via', i.via, 'at', i.done_at) order by i.done_at desc) from private.tg_invites i where i.state = 'sent' and i.done_at > now() - interval '7 days'), '[]'),
    'reach', coalesce((select jsonb_agg(p.discord_id) from private.tg_people p where p.started and p.discord_id is not null), '[]'))
  from private.telegram t);
end $$;
-- Сколько решений ждёт админа: кружок у вкладки
create function public.tg_todo() returns int
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  return (select count(*) from private.tg_room() r where r.leave)
    + (select count(*) from private.tg_invites i join public.discord_members m on m.id = i.discord_id where i.state = 'new' and private.clan_tier(m.roles) = 'citizen' and (select main_chat from private.telegram) is not null);
end $$;
-- Админ указывает, кто это в клане, или разрывает неверную связь
create function public.tg_match(p_tg bigint, p_discord text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  if p_discord is not null then
    if not exists (select 1 from public.discord_members where id = p_discord) then raise exception 'Такого человека нет на сервере Discord'; end if;
    if exists (select 1 from private.tg_people where discord_id = p_discord and tg_id <> p_tg) then raise exception 'К этому человеку уже привязан другой Telegram'; end if;
  end if;
  -- Писать можно только тому, кто сам подтвердил аккаунт, поэтому новая связь отправку не открывает
  update private.tg_people set discord_id = p_discord, linked_how = case when p_discord is null then null else 'admin' end, linked_at = case when p_discord is null then null else now() end,
    started = false where tg_id = p_tg and discord_id is distinct from p_discord;
end $$;
create function public.tg_invite_skip(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare n text := private.need_admin();
begin
  update private.tg_invites set state = 'skip', by_name = n, done_at = now() where id = p_id and state = 'new';
end $$;
create function public.tg_main(p_chat bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_owner()) then raise exception 'Основной чат выбирает владелец сайта' using errcode = '42501'; end if;
  if not exists (select 1 from private.tg_chats where chat_id = p_chat and bot_in) then raise exception 'Бота нет в этом чате'; end if;
  update private.telegram set main_chat = p_chat where id;
end $$;

/* ---------- Рассылка ---------- */
create function public.notice_create(p_id uuid, p_body text, p_pictures text[], p_targets jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); me uuid := (select auth.uid()); n int;
begin
  -- Повторное нажатие той же рассылки ничего не отправит второй раз
  if exists (select 1 from private.notices where id = p_id) then return 0; end if;
  if exists (select 1 from private.notice_targets where state in ('wait', 'busy')) then raise exception 'Предыдущая рассылка ещё идёт. Дождись её или останови'; end if;
  if exists (select 1 from unnest(coalesce(p_pictures, '{}')) x where x !~ ('^' || me::text || '/[0-9a-f-]{36}\.jpg$')) then raise exception 'Неверная картинка'; end if;
  if jsonb_typeof(p_targets) <> 'array' or jsonb_array_length(p_targets) = 0 then raise exception 'Не выбран ни один получатель'; end if;
  if jsonb_array_length(p_targets) > 600 then raise exception 'Слишком много получателей'; end if;
  insert into private.notices (id, author_id, by_name, body, pictures) values (p_id, me, who, btrim(coalesce(p_body, '')), coalesce(p_pictures, '{}'));
  insert into private.notice_targets (notice_id, discord_id, via, name)
  select distinct p_id, m.id, t.via, m.nick from jsonb_to_recordset(p_targets) t(id text, via text)
  join public.discord_members m on m.id = t.id and private.clan_tier(m.roles) is not null
  where t.via = 'discord' or (t.via = 'telegram' and exists (select 1 from private.tg_people p where p.discord_id = m.id and p.started));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Никому из выбранных написать нельзя'; end if;
  return n;
end $$;
create function public.notices_list() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
    select n.id, n.by_name, n.body, n.pictures, n.created_at at,
      (select jsonb_agg(jsonb_build_object('id', t.discord_id, 'name', t.name, 'via', t.via, 'state', t.state) order by t.name, t.via) from private.notice_targets t where t.notice_id = n.id) targets
    from private.notices n order by n.created_at desc limit 20) x), '[]');
end $$;
create function public.notice_stop(p_id uuid) returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  perform private.need_admin();
  update private.notice_targets set state = 'stop' where notice_id = p_id and state = 'wait';
  get diagnostics n = row_count;
  return n;
end $$;

/* ---------- Для самого бота ---------- */
create function public.tg_state() returns jsonb
language sql stable security definer set search_path = ''
as $$ select to_jsonb(t) || jsonb_build_object('main_chat', t.main_chat::text, 'bot_id', t.bot_id::text) from private.telegram t $$;
create function public.tg_connected(p_bot bigint, p_username text) returns void
language sql security definer set search_path = ''
as $$ update private.telegram set bot_id = p_bot, bot_username = p_username, connected_at = now() where id $$;
create function public.tg_chat_seen(p_chat bigint, p_title text, p_in boolean, p_ban boolean, p_invite boolean, p_old bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.tg_chats values (p_chat, left(p_title, 200), p_in, p_ban, p_invite, now())
    on conflict (chat_id) do update set title = excluded.title, bot_in = excluded.bot_in, can_ban = excluded.can_ban, can_invite = excluded.can_invite, seen_at = now();
  -- Обычная группа стала супергруппой: у неё меняется номер
  if p_old is not null then
    update private.telegram set main_chat = p_chat where main_chat = p_old;
    update private.tg_chats set bot_in = false where chat_id = p_old;
    insert into private.tg_seats (chat_id, tg_id, inside, boss) select p_chat, tg_id, inside, boss from private.tg_seats where chat_id = p_old on conflict do nothing;
  end if;
end $$;
-- Отметить людей основного чата: [{tg_id, name, username, inside, boss, link}]. Из других чатов ничего не пишем
create function public.tg_seen(p_chat bigint, p_rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; i private.tg_invites;
begin
  if p_chat is distinct from (select main_chat from private.telegram) then return; end if;
  for r in select * from jsonb_to_recordset(p_rows) x(tg_id bigint, name text, username text, inside boolean, boss boolean, link text) loop
    insert into private.tg_people (tg_id, name, username) values (r.tg_id, left(coalesce(r.name, ''), 130), r.username)
      on conflict (tg_id) do update set name = excluded.name, username = excluded.username where excluded.name <> '';
    insert into private.tg_seats (chat_id, tg_id, inside, boss) values (p_chat, r.tg_id, r.inside, coalesce(r.boss, false))
      on conflict (chat_id, tg_id) do update set inside = excluded.inside, boss = coalesce(r.boss, private.tg_seats.boss), seen_at = now();
    -- Зашёл по личной одноразовой ссылке: значит, это тот самый человек
    if r.inside and r.link is not null then
      update private.tg_invites set state = 'joined' where link_name = r.link and state = 'sent' returning * into i;
      if i.id is not null and not exists (select 1 from private.tg_people where discord_id = i.discord_id) then
        update private.tg_people set discord_id = i.discord_id, linked_how = 'invite', linked_at = now() where tg_id = r.tg_id and discord_id is null;
      end if;
    end if;
  end loop;
end $$;
create function public.tg_start(p_code text, p_tg bigint, p_name text, p_username text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare d text; n text; have text;
begin
  insert into private.tg_people (tg_id, name, username) values (p_tg, left(p_name, 130), p_username)
    on conflict (tg_id) do update set name = excluded.name, username = excluded.username;
  select discord_id into have from private.tg_people where tg_id = p_tg;
  if p_code is not null then
    select p.discord_id into d from private.tg_codes c join public.profiles p on p.id = c.profile_id where c.code = p_code and c.expires_at > now() for update of c;
    if d is null then return jsonb_build_object('bad_code', true); end if;
    update private.tg_codes set expires_at = now() where code = p_code;
    -- Человек доказал, что владеет обоими аккаунтами: прежние связи уступают
    update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false where discord_id = d and tg_id <> p_tg;
    update private.tg_people set discord_id = d, linked_how = 'self', linked_at = now(), started = true where tg_id = p_tg;
    have := d;
  -- Без кода писать можно только тому, чья связь уже подтверждена им самим или личной ссылкой
  else update private.tg_people set started = true where tg_id = p_tg and linked_how in ('self', 'invite'); end if;
  select nick into n from public.discord_members where id = have;
  return jsonb_build_object('nick', n, 'on', (select started from private.tg_people where tg_id = p_tg));
end $$;
create function public.tg_silent(p_tg bigint) returns void
language sql security definer set search_path = ''
as $$ update private.tg_people set started = false where tg_id = p_tg $$;
create function public.tg_linked() returns table (tg_id text)
language sql stable security definer set search_path = ''
as $$ select p.tg_id::text from private.tg_people p where p.discord_id is not null $$;

-- Удаление: ещё раз сверяем с Discord в момент нажатия
create function public.tg_kick_check(p_user uuid, p_tg bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('ok', a.id is not null and coalesce(r.leave, false), 'admin', a.id is not null, 'chat', t.main_chat::text, 'by', a.display_name)
  from private.telegram t left join public.profiles a on a.id = p_user and a.access in ('admin', 'owner') left join private.tg_room() r on r.tg_id = p_tg
$$;
create function public.tg_kicked(p_tg bigint, p_by text) returns void
language sql security definer set search_path = ''
as $$ update private.tg_seats set inside = false, removed_by = p_by, removed_at = now(), seen_at = now() where tg_id = p_tg and chat_id = (select main_chat from private.telegram) $$;
create function public.tg_invite_check(p_user uuid, p_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('admin', a.id is not null, 'ok', a.id is not null and i.id is not null and private.clan_tier(m.roles) = 'citizen', 'chat', t.main_chat::text, 'by', a.display_name,
    'discord_id', i.discord_id, 'nick', m.nick, 'tg_id', p.tg_id::text, 'started', coalesce(p.started, false))
  from private.telegram t left join public.profiles a on a.id = p_user and a.access in ('admin', 'owner')
  left join private.tg_invites i on i.id = p_id and i.state = 'new' left join public.discord_members m on m.id = i.discord_id left join private.tg_people p on p.discord_id = i.discord_id
$$;
create function public.tg_invited(p_id uuid, p_via text, p_link text, p_by text) returns void
language sql security definer set search_path = ''
as $$ update private.tg_invites set state = 'sent', via = p_via, link_name = p_link, by_name = p_by, done_at = now() where id = p_id and state = 'new' $$;

-- Порция рассылки. Взятое в работу второй раз не выдаём: лучше не дослать, чем прислать дважды
create function public.notice_take(p_limit int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare res jsonb;
begin
  update private.notice_targets set state = 'error' where state = 'busy' and taken_at < now() - interval '5 minutes';
  -- Рассылает только одна функция за раз
  perform pg_advisory_xact_lock(815001);
  if exists (select 1 from private.notice_targets where state = 'busy') then return '[]'; end if;
  with x as (
      select t.notice_id, t.discord_id, t.via from private.notice_targets t where t.state = 'wait' order by t.via desc, t.name limit p_limit),
    u as (update private.notice_targets t set state = 'busy', taken_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'tg_id', p.tg_id::text, 'started', coalesce(p.started, false), 'body', n.body, 'pictures', n.pictures)) into res
    from u join private.notices n on n.id = u.notice_id left join private.tg_people p on p.discord_id = u.discord_id;
  return coalesce(res, '[]');
end $$;
create function public.notice_done(p_notice uuid, p_to text, p_via text, p_state text) returns void
language sql security definer set search_path = ''
as $$ update private.notice_targets set state = p_state where notice_id = p_notice and discord_id = p_to and via = p_via and state = 'busy' $$;
create function public.is_admin_user(p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$ select access::text from public.profiles where id = p_user and access in ('admin', 'owner') $$;

/* ---------- Доступ ---------- */
revoke execute on function private.need_admin(), private.tg_room() from public, anon, authenticated;
revoke execute on function public.tg_me(), public.tg_code(), public.tg_unlink(), public.tg_board(), public.tg_todo(), public.tg_match(bigint, text), public.tg_invite_skip(uuid), public.tg_main(bigint),
  public.notice_create(uuid, text, text[], jsonb), public.notices_list(), public.notice_stop(uuid) from public, anon;
grant execute on function public.tg_me(), public.tg_code(), public.tg_unlink(), public.tg_board(), public.tg_todo(), public.tg_match(bigint, text), public.tg_invite_skip(uuid), public.tg_main(bigint),
  public.notice_create(uuid, text, text[], jsonb), public.notices_list(), public.notice_stop(uuid) to authenticated;
revoke execute on function public.tg_state(), public.tg_connected(bigint, text), public.tg_chat_seen(bigint, text, boolean, boolean, boolean, bigint), public.tg_seen(bigint, jsonb), public.tg_start(text, bigint, text, text),
  public.tg_silent(bigint), public.tg_linked(), public.tg_kick_check(uuid, bigint), public.tg_kicked(bigint, text), public.tg_invite_check(uuid, uuid), public.tg_invited(uuid, text, text, text),
  public.notice_take(int), public.notice_done(uuid, text, text, text), public.is_admin_user(uuid) from public, anon, authenticated;
grant execute on function public.tg_state(), public.tg_connected(bigint, text), public.tg_chat_seen(bigint, text, boolean, boolean, boolean, bigint), public.tg_seen(bigint, jsonb), public.tg_start(text, bigint, text, text),
  public.tg_silent(bigint), public.tg_linked(), public.tg_kick_check(uuid, bigint), public.tg_kicked(bigint, text), public.tg_invite_check(uuid, uuid), public.tg_invited(uuid, text, text, text),
  public.notice_take(int), public.notice_done(uuid, text, text, text), public.is_admin_user(uuid) to service_role;

-- Если страницу закрыли посреди рассылки, её доделает расписание
select cron.schedule('spqr-notices', '* * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/telegram',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"work"}'::jsonb, timeout_milliseconds := 5000)
  where exists (select 1 from private.notice_targets where state in ('wait', 'busy'))
$cron$);
