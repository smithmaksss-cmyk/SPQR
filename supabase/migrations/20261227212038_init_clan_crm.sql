-- SPQR: игроки, постройки, авторизации, список за вайп, ранги, доступ к сайту

create type public.site_access as enum ('pending', 'viewer', 'admin', 'owner');

-- Кто входит на сайт. Строка появляется сама после входа через Discord.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  discord_id text not null unique,
  display_name text not null default '',
  avatar_url text,
  access public.site_access not null default 'pending',
  created_at timestamptz not null default now()
);

-- Ранги клана. С доступом к сайту не связаны.
create table public.ranks (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default '#d9a441' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort int not null default 0,
  discord_role_id text unique,
  created_at timestamptz not null default now()
);

create table public.players (
  id uuid primary key default gen_random_uuid(),
  steam_id text not null unique check (steam_id ~ '^7656119[0-9]{10}$'),
  alias text check (char_length(alias) <= 60),
  discord_id text check (discord_id ~ '^[0-9]{15,21}$'),
  note text check (char_length(note) <= 2000),
  rank_id uuid references public.ranks (id) on delete set null,
  rank_locked boolean not null default false,
  -- дальше только данные Steam, их пишет функция steam
  nickname text,
  avatar_url text,
  profile_url text,
  is_public boolean,
  persona_state int,
  game_id text,
  game_name text,
  steam_created_at timestamptz,
  rust_hours int,
  vac_bans int,
  game_bans int,
  days_since_ban int,
  synced_at timestamptz,
  hours_synced_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null
);
create index players_rank_id_idx on public.players (rank_id);
create index players_created_by_idx on public.players (created_by);

create table public.buildings (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now()
);

-- Кто авторизован сейчас. Один человек = одна строка на постройку.
create table public.authorizations (
  building_id uuid not null references public.buildings (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  in_tc boolean not null default true,
  in_lock boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (building_id, player_id),
  check (in_tc or in_lock)
);
create index authorizations_player_id_idx on public.authorizations (player_id);

-- Кто был авторизован хотя бы раз за вайп. Название хранится копией:
-- запись остаётся, даже если постройку удалили.
create table public.wipe_log (
  player_id uuid not null references public.players (id) on delete cascade,
  building_id uuid not null,
  building_name text not null,
  first_at timestamptz not null default now(),
  primary key (player_id, building_id)
);

create table public.settings (
  id boolean primary key default true check (id),
  free_players int not null default 4 check (free_players >= 0),
  mid_players int not null default 6 check (mid_players >= 0),
  mid_rate numeric not null default 2 check (mid_rate >= 0),
  high_rate numeric not null default 4 check (high_rate >= 0),
  max_percent numeric not null default 300 check (max_percent >= 0),
  wipe_started_at timestamptz not null default now()
);

insert into public.settings default values;
insert into public.ranks (name, color, sort) values
  ('Сенатор', '#e0b04a', 1),
  ('Гражданин', '#b9a58c', 2);

-- Проверки прав. Схема private через API недоступна.
create schema private;
grant usage on schema private to authenticated;

create function private.my_access() returns public.site_access
language sql stable security definer set search_path = ''
as $$ select access from public.profiles where id = (select auth.uid()) $$;

create function private.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_access() in ('viewer', 'admin', 'owner'), false) $$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_access() in ('admin', 'owner'), false) $$;

create function private.is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_access() = 'owner', false) $$;

-- Профиль берётся из auth.identities: эти данные пользователь подменить не может.
create function private.sync_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.provider = 'discord' then
    insert into public.profiles (id, discord_id, display_name, avatar_url)
    values (
      new.user_id,
      new.provider_id,
      coalesce(
        nullif(new.identity_data -> 'custom_claims' ->> 'global_name', ''),
        nullif(new.identity_data ->> 'full_name', ''),
        nullif(new.identity_data ->> 'name', ''),
        new.provider_id
      ),
      new.identity_data ->> 'avatar_url'
    )
    on conflict (id) do update
      set display_name = excluded.display_name, avatar_url = excluded.avatar_url;
  end if;
  return new;
end $$;

create trigger spqr_sync_profile
  after insert or update on auth.identities
  for each row execute function private.sync_profile();

create function private.log_authorization() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.wipe_log (player_id, building_id, building_name)
  select new.player_id, b.id, b.name from public.buildings b where b.id = new.building_id
  on conflict do nothing;
  return new;
end $$;

create trigger log_authorization
  after insert on public.authorizations
  for each row execute function private.log_authorization();

create function private.rename_in_log() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.wipe_log set building_name = new.name where building_id = new.id;
  return new;
end $$;

create trigger rename_in_log
  after update of name on public.buildings
  for each row execute function private.rename_in_log();

-- Владелец меняет любой доступ, кроме своего. Админ может только
-- одобрить новичка или отозвать просмотр.
create function public.set_access(target uuid, new_access public.site_access) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_access public.site_access;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  if target = (select auth.uid()) then
    raise exception 'Свой доступ изменить нельзя' using errcode = '42501';
  end if;
  select access into old_access from public.profiles where id = target for update;
  if not found then
    raise exception 'Человек не найден';
  end if;
  if old_access = 'owner' or new_access = 'owner' then
    raise exception 'Роль владельца на сайте не передаётся' using errcode = '42501';
  end if;
  if not private.is_owner() and (old_access = 'admin' or new_access = 'admin') then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  update public.profiles set access = new_access where id = target;
end $$;

-- Новый вайп: постройки, авторизации и список за вайп. Игроки остаются.
create function public.reset_wipe() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  delete from public.authorizations where true;
  delete from public.wipe_log where true;
  delete from public.buildings where true;
  update public.settings set wipe_started_at = now() where id;
end $$;

-- Права: сначала закрыть всё, потом открыть нужное
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

grant execute on function private.my_access(), private.is_member(), private.is_admin(), private.is_owner() to authenticated;
grant execute on function public.set_access(uuid, public.site_access), public.reset_wipe() to authenticated;

grant select on public.profiles, public.ranks, public.players, public.buildings,
  public.authorizations, public.wipe_log, public.settings to authenticated;
grant insert, delete on public.ranks to authenticated;
grant update (name, color, sort, discord_role_id) on public.ranks to authenticated;
grant insert (steam_id, alias, discord_id, note, rank_id, rank_locked) on public.players to authenticated;
grant update (alias, discord_id, note, rank_id, rank_locked) on public.players to authenticated;
grant delete on public.players to authenticated;
grant insert (name), update (name), delete on public.buildings to authenticated;
grant insert (building_id, player_id, in_tc, in_lock), update (in_tc, in_lock), delete on public.authorizations to authenticated;
grant delete on public.wipe_log to authenticated;
grant update (free_players, mid_players, mid_rate, high_rate, max_percent) on public.settings to authenticated;

alter table public.profiles enable row level security;
alter table public.ranks enable row level security;
alter table public.players enable row level security;
alter table public.buildings enable row level security;
alter table public.authorizations enable row level security;
alter table public.wipe_log enable row level security;
alter table public.settings enable row level security;

create policy "свой профиль или админ" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

create policy "читают участники" on public.ranks for select to authenticated using ((select private.is_member()));
create policy "добавляет админ" on public.ranks for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.ranks for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.ranks for delete to authenticated using ((select private.is_admin()));

create policy "читают участники" on public.players for select to authenticated using ((select private.is_member()));
create policy "добавляет админ" on public.players for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.players for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет владелец" on public.players for delete to authenticated using ((select private.is_owner()));

create policy "читают участники" on public.buildings for select to authenticated using ((select private.is_member()));
create policy "добавляет админ" on public.buildings for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.buildings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.buildings for delete to authenticated using ((select private.is_admin()));

create policy "читают участники" on public.authorizations for select to authenticated using ((select private.is_member()));
create policy "добавляет админ" on public.authorizations for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.authorizations for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.authorizations for delete to authenticated using ((select private.is_admin()));

create policy "читают участники" on public.wipe_log for select to authenticated using ((select private.is_member()));
create policy "удаляет админ" on public.wipe_log for delete to authenticated using ((select private.is_admin()));

create policy "читают участники" on public.settings for select to authenticated using ((select private.is_member()));
create policy "меняет админ" on public.settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Обновления у всех сразу
alter publication supabase_realtime add table public.profiles, public.ranks, public.players,
  public.buildings, public.authorizations, public.wipe_log, public.settings;
