-- 1. Профиль сайта держится на Steam, Discord к нему привязывается
alter table public.profiles
  alter column discord_id drop not null,
  add column steam_id text unique check (steam_id ~ '^7656119[0-9]{10}$');

-- 2. guest: вошёл через Steam, но в клан ещё не принят. Вместо отслеживания врагов
-- теперь отдельный список исключённых
alter table public.players drop constraint players_side_check;
update public.players set side = 'clan' where side <> 'clan';
alter table public.players
  add constraint players_side_check check (side in ('clan', 'guest')),
  drop column enemy_clan;

create or replace function private.on_player_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.bm_name := null; new.bm_servers := null; new.bm_synced_at := null; new.bm_error := null;
  return new;
end $$;
drop trigger on_player_change on public.players;
create trigger on_player_change before update of bm_id on public.players
  for each row when (old.bm_id is distinct from new.bm_id) execute function private.on_player_change();

create table public.blacklist (
  id uuid primary key default gen_random_uuid(),
  steam_id text unique check (steam_id ~ '^7656119[0-9]{10}$'),
  discord_id text unique check (discord_id ~ '^[0-9]{15,21}$'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  steam_name text,
  discord_name text,
  avatar_url text,
  reason text not null default '' check (char_length(reason) <= 2000),
  banned_at timestamptz not null default now(),
  banned_by text,
  check (steam_id is not null or discord_id is not null)
);
alter table public.blacklist enable row level security;
revoke all on public.blacklist from anon, authenticated;
grant select, delete on public.blacklist to authenticated;
grant update (name, reason) on public.blacklist to authenticated;
create policy "читают участники" on public.blacklist for select to authenticated using ((select private.is_member()));
create policy "меняет админ" on public.blacklist for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет владелец" on public.blacklist for delete to authenticated using ((select private.is_owner()));
alter publication supabase_realtime add table public.blacklist;

create function private.is_banned(steam text, discord text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.blacklist b where b.steam_id = steam or b.discord_id = discord) $$;

-- Исключённого нельзя случайно вернуть в базу игроков
create function private.skip_banned() returns trigger
language plpgsql security definer set search_path = ''
as $$ begin
  if private.is_banned(new.steam_id, new.discord_id) then return null; end if;
  return new;
end $$;
create trigger skip_banned before insert on public.players for each row execute function private.skip_banned();

-- 3. Пересчёт рангов и доступа
create or replace function private.discord_recompute() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  with found as (
    select p.id, p.rank_id, m.id is not null as here,
      coalesce(m.nick, p.discord_nick) as nick,
      case when m.id is not null then m.avatar_url else p.discord_avatar_url end as avatar,
      (select r.id from public.ranks r where r.discord_role_id = any (m.roles) order by r.sort, r.id limit 1) as role_rank,
      exists (select 1 from public.ranks r where r.id = p.rank_id and r.discord_role_id is not null) as rank_from_discord
    from public.players p left join public.discord_members m on m.id = p.discord_id
    where p.discord_id is not null
  ), next as (
    select id, here, nick, avatar,
      case when role_rank is not null then role_rank when rank_from_discord then null else rank_id end as rank_id
    from found
  )
  update public.players p
  set in_discord = n.here, discord_nick = n.nick, discord_avatar_url = n.avatar, rank_id = n.rank_id
  from next n
  where p.id = n.id
    and (p.in_discord, p.discord_nick, p.discord_avatar_url, p.rank_id) is distinct from (n.here, n.nick, n.avatar, n.rank_id);

  -- Discord, который человек подтвердил сам, может дать и права админа.
  -- Связь, поставленная админом вручную, даёт не больше просмотра.
  with ids as (
    select p.id, p.manual, p.discord_id as own,
      (select x.discord_id from public.players x where x.steam_id = p.steam_id) as linked,
      private.is_banned(p.steam_id, p.discord_id) as banned
    from public.profiles p where p.access <> 'owner'
  ), want as (
    select i.id, i.banned, case when i.banned then 'pending'::public.site_access else coalesce(greatest(
      (select max(r.access) from public.discord_members m join public.ranks r on r.discord_role_id = any (m.roles) where m.id = i.own),
      (select least(max(r.access), 'viewer') from public.discord_members m join public.ranks r on r.discord_role_id = any (m.roles) where m.id = i.linked)
    ), 'pending') end as access
    from ids i where i.banned or not i.manual
  )
  update public.profiles p set access = w.access, manual = p.manual and not w.banned
  from want w where p.id = w.id and (p.access <> w.access or (w.banned and p.manual));
end $$;

create trigger recompute_blacklist after insert or delete on public.blacklist
  for each statement execute function private.recompute_after();
create trigger recompute_profile_ids after update of steam_id, discord_id on public.profiles
  for each statement execute function private.recompute_after();

-- Принятый в клан гость становится игроком. Подтверждённый Discord переходит в карточку
create function private.profile_to_player() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.steam_id is null then return null; end if;
  if new.access <> 'pending' then
    update public.players set side = 'clan' where steam_id = new.steam_id and side = 'guest';
  end if;
  if new.discord_id is not null then
    update public.players set discord_id = new.discord_id where steam_id = new.steam_id and discord_id is distinct from new.discord_id;
  end if;
  return null;
end $$;
create trigger profile_to_player after insert or update of access, steam_id, discord_id on public.profiles
  for each row execute function private.profile_to_player();

-- Вход через Discord сам по себе профиль больше не создаёт: он нужен только для привязки
create or replace function private.sync_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.provider = 'discord' then
    update public.profiles p set
      display_name = coalesce(nullif(new.identity_data -> 'custom_claims' ->> 'global_name', ''),
        nullif(new.identity_data ->> 'full_name', ''), nullif(new.identity_data ->> 'name', ''), p.display_name),
      avatar_url = coalesce(new.identity_data ->> 'avatar_url', p.avatar_url)
    where p.id = new.user_id and p.steam_id is null;
  end if;
  return new;
end $$;

create or replace function public.set_access(target uuid, new_access public.site_access) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  t public.profiles;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  if target = (select auth.uid()) then
    raise exception 'Свой доступ изменить нельзя' using errcode = '42501';
  end if;
  select * into t from public.profiles where id = target for update;
  if not found then
    raise exception 'Человек не найден';
  end if;
  if t.access = 'owner' or new_access = 'owner' then
    raise exception 'Роль владельца на сайте не передаётся' using errcode = '42501';
  end if;
  if not private.is_owner() and (t.access = 'admin' or new_access = 'admin') then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  if new_access <> 'pending' and private.is_banned(t.steam_id, t.discord_id) then
    raise exception 'Человек в списке врагов народа. Сначала убери его оттуда';
  end if;
  update public.profiles set access = new_access, manual = true where id = target;
end $$;

-- 4. Объявить врагом: запись с причиной, без карточки игрока и без слежения
create function public.ban_person(p_steam text, p_discord text, p_name text, p_reason text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  pl public.players; m public.discord_members; s text; d text; made uuid;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  s := nullif(btrim(p_steam), ''); d := nullif(btrim(p_discord), '');
  if s is null and d is not null then
    select * into pl from public.players where discord_id = d order by created_at limit 1;
    s := pl.steam_id;
  elsif s is not null then
    select * into pl from public.players where steam_id = s;
    d := coalesce(d, pl.discord_id, (select discord_id from public.profiles where steam_id = s));
  end if;
  if s is null and d is null then
    raise exception 'Нужен Steam или Discord';
  end if;
  if private.is_banned(s, d) then
    raise exception 'Этот человек уже в списке врагов народа';
  end if;
  if exists (select 1 from public.profiles p where (p.steam_id = s or p.discord_id = d)
      and (p.id = (select auth.uid()) or p.access = 'owner' or (p.access = 'admin' and not private.is_owner()))) then
    raise exception 'Этого человека объявить врагом нельзя' using errcode = '42501';
  end if;
  select * into m from public.discord_members where id = d;
  insert into public.blacklist (steam_id, discord_id, name, steam_name, discord_name, avatar_url, reason, banned_by)
  values (s, d,
    left(coalesce(nullif(btrim(p_name), ''), pl.alias, pl.nickname, m.nick, pl.discord_nick, s, d), 80),
    pl.nickname, coalesce(m.nick, pl.discord_nick), coalesce(pl.avatar_url, m.avatar_url), coalesce(btrim(p_reason), ''),
    (select display_name from public.profiles where id = (select auth.uid())))
  returning id into made;
  delete from public.players where steam_id = s;
  return made;
end $$;

-- 5. Личный профиль: каждый видит только себя
create function public.my_profile() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'player', (select to_jsonb(p) - 'note' - 'created_by' from public.players p where p.steam_id = me.steam_id),
    'rank', (select jsonb_build_object('name', r.name, 'color', r.color) from public.players p join public.ranks r on r.id = p.rank_id where p.steam_id = me.steam_id),
    'member', (select jsonb_build_object('id', m.id, 'nick', m.nick, 'username', m.username, 'avatar_url', m.avatar_url, 'joined_at', m.joined_at,
        'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'color', r.color) order by r.position desc)
          from public.discord_roles r where r.id = any (m.roles)), '[]'::jsonb))
      from public.discord_members m
      where m.id = coalesce(me.discord_id, (select p.discord_id from public.players p where p.steam_id = me.steam_id))),
    'homes', coalesce((select jsonb_agg(b.name order by b.created_at) from public.authorizations a
      join public.buildings b on b.id = a.building_id join public.players p on p.id = a.player_id where p.steam_id = me.steam_id), '[]'::jsonb),
    'wipe', coalesce((select jsonb_agg(l.building_name order by l.first_at) from public.wipe_log l
      join public.players p on p.id = l.player_id where p.steam_id = me.steam_id), '[]'::jsonb))
  from public.profiles me where me.id = (select auth.uid())
$$;

-- 6. Вход: одноразовые коды и объединение профилей. Вызывает только функция login
create table private.login_tickets (
  hash text primary key,
  kind text not null check (kind in ('steam', 'discord')),
  steam_id text,
  profile_id uuid references public.profiles (id) on delete cascade,
  expires_at timestamptz not null
);

create function public.ticket_create(p_kind text, p_steam text, p_profile uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  code text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from private.login_tickets where expires_at < now();
  insert into private.login_tickets values (encode(extensions.digest(code, 'sha256'), 'hex'), p_kind, p_steam, p_profile, now() + interval '10 minutes');
  return code;
end $$;

create function public.ticket_use(p_code text, p_kind text) returns table (steam_id text, profile_id uuid)
language sql security definer set search_path = ''
as $$
  delete from private.login_tickets t
  where t.hash = encode(extensions.digest(p_code, 'sha256'), 'hex') and t.kind = p_kind and t.expires_at > now()
  returning t.steam_id, t.profile_id
$$;

create function public.login_welcome(p_steam text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.players (steam_id, side, discord_id, created_by)
  select p.steam_id, case when p.access = 'pending' then 'guest' else 'clan' end, p.discord_id, null
  from public.profiles p where p.steam_id = p_steam
  on conflict (steam_id) do nothing
$$;

create function public.merge_profiles(p_keep uuid, p_drop uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  k public.profiles; d public.profiles; closed boolean; acc public.site_access;
begin
  select * into k from public.profiles where id = p_keep for update;
  select * into d from public.profiles where id = p_drop for update;
  if k.id is null or d.id is null or k.id = d.id then
    raise exception 'Профиль не найден';
  end if;
  if k.steam_id is not null and d.steam_id is not null then
    raise exception 'Этот аккаунт уже привязан к другому Steam';
  end if;
  if k.discord_id is not null and d.discord_id is not null then
    raise exception 'К профилю уже привязан другой Discord';
  end if;
  closed := (k.access = 'pending' and k.manual) or (d.access = 'pending' and d.manual);
  acc := greatest(k.access, d.access);
  if closed and acc <> 'owner' then acc := 'pending'; end if;
  update public.players set created_by = k.id where created_by = d.id;
  delete from public.profiles where id = d.id;
  update public.profiles set
    steam_id = coalesce(k.steam_id, d.steam_id), discord_id = coalesce(k.discord_id, d.discord_id),
    access = acc, manual = k.manual or d.manual
  where id = k.id;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_access(), private.is_member(), private.is_admin(), private.is_owner() to authenticated;
revoke execute on function public.ban_person(text, text, text, text), public.my_profile(),
  public.ticket_create(text, text, uuid), public.ticket_use(text, text), public.login_welcome(text), public.merge_profiles(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.ban_person(text, text, text, text), public.my_profile() to authenticated;
grant execute on function public.ticket_create(text, text, uuid), public.ticket_use(text, text), public.login_welcome(text), public.merge_profiles(uuid, uuid) to service_role;
