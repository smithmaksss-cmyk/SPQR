-- 1. Авторизация: просто есть или нет
alter table public.authorizations drop column in_tc, drop column in_lock;

-- 2. Игроки клана и враги народа в одной базе Steam
alter table public.players
  drop column rank_locked,
  add column side text not null default 'clan' check (side in ('clan', 'enemy')),
  add column enemy_clan text check (char_length(enemy_clan) <= 60),
  add column server_addr text,
  add column server_name text,
  add column steam_hours int,
  add column steam_hours_2w numeric,
  add column rust_hours_2w numeric,
  add column bm_id text check (bm_id ~ '^[0-9]{1,15}$'),
  add column bm_name text,
  add column bm_servers jsonb,
  add column bm_synced_at timestamptz,
  add column bm_error text;
grant insert (side, enemy_clan, bm_id), update (side, enemy_clan, bm_id) on public.players to authenticated;

create table public.game_servers (
  addr text primary key,
  name text,
  checked_at timestamptz not null default now()
);
alter table public.game_servers enable row level security;
revoke all on public.game_servers from anon, authenticated;

create function private.on_player_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.bm_id is distinct from old.bm_id then
    new.bm_name := null; new.bm_servers := null; new.bm_synced_at := null; new.bm_error := null;
  end if;
  if new.side = 'enemy' and old.side <> 'enemy' then
    new.rank_id := null;
    delete from public.authorizations where player_id = new.id;
  end if;
  return new;
end $$;
create trigger on_player_change before update of bm_id, side on public.players
  for each row execute function private.on_player_change();

-- 3. Копия участников сервера Discord
create table public.discord_members (
  id text primary key,
  username text not null,
  nick text not null,
  avatar_url text,
  roles text[] not null default '{}',
  joined_at timestamptz
);
create index discord_members_roles_idx on public.discord_members using gin (roles);
alter table public.discord_members enable row level security;
revoke all on public.discord_members from anon, authenticated;
grant select on public.discord_members to authenticated;
create policy "читают участники" on public.discord_members for select to authenticated using ((select private.is_member()));

drop policy "читают админы" on public.discord_roles;
create policy "читают участники" on public.discord_roles for select to authenticated using ((select private.is_member()));
-- dangerous: роль с правами модерации. editable: бот может её выдавать
alter table public.discord_roles
  add column dangerous boolean not null default false,
  add column editable boolean not null default false;

alter table public.ranks add column access public.site_access check (access in ('viewer', 'admin'));
grant insert (access), update (access) on public.ranks to authenticated;
update public.ranks set access = 'viewer' where discord_role_id is not null;

alter table public.settings drop column auto_access, add column discord_can_edit boolean not null default false;

-- 4. Пересчёт рангов и доступа по ролям
drop function public.discord_apply(text, jsonb, jsonb);

create function private.discord_recompute() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  with found as (
    select p.id, p.side, p.rank_id, m.id is not null as here, m.nick, m.avatar_url,
      (select r.id from public.ranks r where r.discord_role_id = any (m.roles) order by r.sort, r.id limit 1) as role_rank,
      exists (select 1 from public.ranks r where r.id = p.rank_id and r.discord_role_id is not null) as rank_from_discord
    from public.players p left join public.discord_members m on m.id = p.discord_id
    where p.discord_id is not null
  ), next as (
    select f.id, f.here, coalesce(f.nick, p.discord_nick) as nick,
      case when f.here then f.avatar_url else p.discord_avatar_url end as avatar,
      case when f.side <> 'clan' then null
        when f.role_rank is not null then f.role_rank
        when f.rank_from_discord then null
        else f.rank_id end as rank_id
    from found f join public.players p on p.id = f.id
  )
  update public.players p
  set in_discord = n.here, discord_nick = n.nick, discord_avatar_url = n.avatar, rank_id = n.rank_id
  from next n
  where p.id = n.id
    and (p.in_discord, p.discord_nick, p.discord_avatar_url, p.rank_id) is distinct from (n.here, n.nick, n.avatar, n.rank_id);

  with want as (
    select p.id, coalesce((
      select max(r.access) from public.discord_members m
      join public.ranks r on r.discord_role_id = any (m.roles)
      where m.id = p.discord_id), 'pending'::public.site_access) as access
    from public.profiles p where not p.manual and p.access <> 'owner'
  )
  update public.profiles p set access = w.access from want w where p.id = w.id and p.access <> w.access;
end $$;

create function private.recompute_after() returns trigger
language plpgsql security definer set search_path = ''
as $$ begin perform private.discord_recompute(); return null; end $$;

create trigger recompute_ranks after insert or delete or update of sort, discord_role_id, access on public.ranks
  for each statement execute function private.recompute_after();
create trigger recompute_players after update of discord_id, side on public.players
  for each statement execute function private.recompute_after();
create trigger recompute_new_players after insert on public.players
  for each statement execute function private.recompute_after();
create trigger recompute_new_profiles after insert on public.profiles
  for each statement execute function private.recompute_after();

-- Роль, которая делает админом сайта, меняет только владелец
create function private.guard_ranks() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or private.is_owner() then
    return coalesce(new, old);
  end if;
  if (tg_op <> 'DELETE' and new.access = 'admin')
    or (tg_op <> 'INSERT' and old.access = 'admin') then
    raise exception 'Ранг с правами админа меняет только владелец' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_ranks before insert or update or delete on public.ranks
  for each row execute function private.guard_ranks();

create function public.set_access_auto(target uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_access public.site_access;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  select access into old_access from public.profiles where id = target;
  if old_access = 'owner' or target = (select auth.uid()) then
    raise exception 'Этот доступ изменить нельзя' using errcode = '42501';
  end if;
  if old_access = 'admin' and not private.is_owner() then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  update public.profiles set manual = false where id = target;
  perform private.discord_recompute();
end $$;

create function public.discord_store(guild_name text, can_edit boolean, roles jsonb, members jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_array_length(members) = 0 then
    raise exception 'empty member list';
  end if;

  insert into public.discord_roles as d (id, name, color, position, dangerous, editable)
  select r.id, r.name, r.color, r.position, r.dangerous, r.editable
  from jsonb_to_recordset(roles) as r(id text, name text, color text, position int, dangerous boolean, editable boolean)
  on conflict (id) do update set name = excluded.name, color = excluded.color, position = excluded.position,
      dangerous = excluded.dangerous, editable = excluded.editable
    where (d.name, d.color, d.position, d.dangerous, d.editable)
      is distinct from (excluded.name, excluded.color, excluded.position, excluded.dangerous, excluded.editable);
  delete from public.discord_roles d
  where not exists (select 1 from jsonb_array_elements(roles) r where r ->> 'id' = d.id);

  insert into public.discord_members as d (id, username, nick, avatar_url, roles, joined_at)
  select m.id, m.username, m.nick, m.avatar, m.roles, m.joined_at
  from jsonb_to_recordset(members) as m(id text, username text, nick text, avatar text, roles text[], joined_at timestamptz)
  on conflict (id) do update set username = excluded.username, nick = excluded.nick,
      avatar_url = excluded.avatar_url, roles = excluded.roles, joined_at = excluded.joined_at
    where (d.username, d.nick, d.avatar_url, d.roles, d.joined_at)
      is distinct from (excluded.username, excluded.nick, excluded.avatar_url, excluded.roles, excluded.joined_at);
  delete from public.discord_members d
  where not exists (select 1 from jsonb_array_elements(members) m where m ->> 'id' = d.id);

  perform private.discord_recompute();

  -- Время пишем не каждую минуту, чтобы не будить все открытые вкладки
  update public.settings s set discord_guild_name = discord_store.guild_name, discord_can_edit = can_edit,
    discord_synced_at = now(), discord_error = null
  where s.id and ((s.discord_guild_name, s.discord_can_edit) is distinct from (discord_store.guild_name, can_edit)
    or s.discord_error is not null or s.discord_synced_at is null or s.discord_synced_at < now() - interval '4 minutes');
end $$;

create function public.discord_store_member(member jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.discord_members as d (id, username, nick, avatar_url, roles, joined_at)
  select m.id, m.username, m.nick, m.avatar, m.roles, m.joined_at
  from jsonb_to_record(member) as m(id text, username text, nick text, avatar text, roles text[], joined_at timestamptz)
  on conflict (id) do update set username = excluded.username, nick = excluded.nick,
    avatar_url = excluded.avatar_url, roles = excluded.roles, joined_at = excluded.joined_at;
  perform private.discord_recompute();
end $$;

-- 5. Steam: сервер, на котором человек сейчас
create or replace function public.steam_apply(rows jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  n int;
begin
  update public.players p set
    nickname = d.nickname, avatar_url = d.avatar_url, profile_url = d.profile_url,
    is_public = d.is_public, persona_state = d.persona_state,
    game_id = d.game_id, game_name = d.game_name, server_addr = d.server_addr, server_name = d.server_name,
    steam_created_at = coalesce(d.steam_created_at, p.steam_created_at),
    vac_bans = coalesce(d.vac_bans, p.vac_bans),
    game_bans = coalesce(d.game_bans, p.game_bans),
    days_since_ban = coalesce(d.days_since_ban, p.days_since_ban),
    synced_at = now()
  from jsonb_to_recordset(rows) as d(
    steam_id text, nickname text, avatar_url text, profile_url text, is_public boolean,
    persona_state int, game_id text, game_name text, server_addr text, server_name text, steam_created_at timestamptz,
    vac_bans int, game_bans int, days_since_ban int)
  where p.steam_id = d.steam_id
    and (p.synced_at is null
      or (p.nickname, p.avatar_url, p.profile_url, p.is_public, p.persona_state, p.game_id, p.game_name, p.server_addr, p.server_name)
        is distinct from
         (d.nickname, d.avatar_url, d.profile_url, d.is_public, d.persona_state, d.game_id, d.game_name, d.server_addr, d.server_name)
      or (d.vac_bans is not null and (p.vac_bans, p.game_bans, p.days_since_ban)
        is distinct from (d.vac_bans, d.game_bans, d.days_since_ban)));
  get diagnostics n = row_count;
  return n;
end $$;

-- 6. Главная страница: видна всем, правят админы
create table public.site (
  id boolean primary key default true check (id),
  tagline text not null default 'Клан в Rust' check (char_length(tagline) <= 120),
  about text not null default '' check (char_length(about) <= 3000),
  join_url text check (join_url ~ '^https://[^\s]+$')
);
insert into public.site default values;

create table public.news (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 140),
  body text not null default '' check (char_length(body) <= 8000),
  published_at timestamptz not null default now()
);

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  url text not null unique check (url ~ '^https://(www\.)?youtube\.com/(@[^/\s?#]+|channel/UC[\w-]{22})$'),
  sort int not null default 0,
  youtube_id text,
  title text,
  avatar_url text,
  error text,
  synced_at timestamptz
);

create table public.videos (
  id text primary key,
  channel_id uuid not null references public.channels (id) on delete cascade,
  title text not null,
  published_at timestamptz not null
);
create index videos_channel_idx on public.videos (channel_id, published_at desc);

do $$
declare t text;
begin
  foreach t in array array['site', 'news', 'channels', 'videos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('create policy "видно всем" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
end $$;
grant update (tagline, about, join_url) on public.site to authenticated;
grant insert (title, body, published_at), update (title, body, published_at), delete on public.news to authenticated;
grant insert (url, sort), update (sort), delete on public.channels to authenticated;
create policy "меняет админ" on public.site for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "добавляет админ" on public.news for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.news for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.news for delete to authenticated using ((select private.is_admin()));
create policy "добавляет админ" on public.channels for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.channels for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.channels for delete to authenticated using ((select private.is_admin()));

-- 7. Права на функции
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_access(), private.is_member(), private.is_admin(), private.is_owner() to authenticated;
revoke execute on function public.set_access_auto(uuid), public.discord_store(text, boolean, jsonb, jsonb), public.discord_store_member(jsonb) from public, anon, authenticated;
grant execute on function public.set_access_auto(uuid) to authenticated;
grant execute on function public.discord_store(text, boolean, jsonb, jsonb), public.discord_store_member(jsonb) to service_role;

alter publication supabase_realtime add table public.discord_members;

-- 8. Расписание: роли раз в минуту, видео раз в час
select cron.schedule('spqr-discord-sync', '* * * * *', (select command from cron.job where jobname = 'spqr-discord-sync'));
select cron.schedule('spqr-youtube', '17 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/youtube',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"sync"}'::jsonb,
    timeout_milliseconds := 30000
  )
$cron$);
