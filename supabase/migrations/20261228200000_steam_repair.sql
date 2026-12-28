-- Админ отвязал Steam: карточка ждёт, пока человек привяжет другой
alter table public.players add column steam_free boolean not null default false;

-- Отвязывает Steam от профиля. Карточка, ранг, заметка и авторизации остаются
create function public.steam_detach(p_player uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pl public.players; pr public.profiles;
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  select * into pl from public.players where id = p_player for update;
  if not found then raise exception 'Этого игрока уже нет в базе'; end if;
  select * into pr from public.profiles where steam_id = pl.steam_id for update;
  if not found then raise exception 'Этот Steam никто не привязывал: его добавил админ'; end if;
  if pr.access in ('owner', 'admin') and not private.is_owner() and pr.id <> (select auth.uid()) then
    raise exception 'Steam админа отвязывает только владелец' using errcode = '42501';
  end if;
  if pr.discord_id is null then raise exception 'У этого профиля нет Discord, без Steam он потеряется'; end if;
  update public.players set steam_free = true, discord_id = pr.discord_id where id = pl.id;
  update public.profiles set steam_id = null where id = pr.id;
end $$;

-- Удаляет игрока и отвязывает Steam, чтобы человек мог привязать его заново
create function public.player_delete(p_player uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s text;
begin
  if not private.is_owner() then raise exception 'Удаляет только владелец' using errcode = '42501'; end if;
  delete from public.players where id = p_player returning steam_id into s;
  if s is null then raise exception 'Этого игрока уже нет в базе'; end if;
  update public.profiles set steam_id = null where steam_id = s and discord_id is not null;
end $$;

revoke execute on function public.steam_detach(uuid), public.player_delete(uuid) from public, anon, authenticated;
grant execute on function public.steam_detach(uuid), public.player_delete(uuid) to authenticated;

-- После привязки: карточка, которая ждала новый Steam, переходит на него
create or replace function public.login_welcome(p_steam text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me public.profiles; old public.players; twin uuid;
begin
  select * into me from public.profiles where steam_id = p_steam;
  if not found then return; end if;
  select * into old from public.players where steam_free and discord_id = me.discord_id order by created_at limit 1 for update;
  if old.id is not null and not private.is_banned(p_steam, me.discord_id) then
    select id into twin from public.players where steam_id = p_steam and id <> old.id;
    if old.steam_id = p_steam then
      update public.players set steam_free = false where id = old.id;
    elsif twin is not null then
      -- Новый Steam уже был в списке: переносим на него авторизации и заметку
      update public.authorizations a set player_id = twin where a.player_id = old.id
        and not exists (select 1 from public.authorizations b where b.player_id = twin and b.building_id = a.building_id);
      update public.wipe_log a set player_id = twin where a.player_id = old.id
        and not exists (select 1 from public.wipe_log b where b.player_id = twin and b.building_id = a.building_id);
      update public.players set alias = coalesce(alias, old.alias), note = coalesce(note, old.note), rank_id = coalesce(rank_id, old.rank_id), side = old.side where id = twin;
      delete from public.players where id = old.id;
    else
      -- Часы и статистика старого аккаунта к новому не относятся
      delete from public.wipe_stats where player_id = old.id;
      delete from public.player_games where player_id = old.id;
      delete from public.game_stats where player_id = old.id;
      update public.players set steam_id = p_steam, steam_free = false, nickname = null, avatar_url = null, profile_url = null, is_public = null,
        persona_state = null, game_id = null, game_name = null, server_addr = null, server_name = null, steam_created_at = null,
        rust_hours = null, rust_hours_2w = null, steam_hours = null, steam_hours_2w = null, vac_bans = null, game_bans = null, days_since_ban = null,
        synced_at = null, hours_synced_at = null, stats_hidden = default, stats_at = null, bm_id = null
      where id = old.id;
    end if;
  end if;
  insert into public.players (steam_id, side, discord_id, created_by)
  values (p_steam, case when me.access = 'pending' then 'guest' else 'clan' end, me.discord_id, null)
  on conflict (steam_id) do nothing;
end $$;
