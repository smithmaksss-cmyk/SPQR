-- Несколько Steam у одного человека: у дополнительного аккаунта указан основной
alter table public.players
  add column main_id uuid references public.players (id) on delete cascade,
  add constraint players_main_other check (main_id <> id);
create index on public.players (main_id) where main_id is not null;

-- Дополнительные аккаунты живут в том же клане и с тем же Discord, что и основной
create function private.group_follow() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.players set side = new.side, discord_id = new.discord_id
  where main_id = new.id and (side, discord_id) is distinct from (new.side, new.discord_id);
  return null;
end $$;
create trigger group_follow after update of side, discord_id on public.players
  for each row when (new.main_id is null and (old.side, old.discord_id) is distinct from (new.side, new.discord_id))
  execute function private.group_follow();

-- Остальные Steam тех людей, чьи аккаунты переданы
create function private.twins(ids text[]) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('steam_id', p.steam_id) order by p.created_at), '[]')
  from public.players p
  where p.steam_id <> all (ids) and coalesce(p.main_id, p.id) in (select coalesce(x.main_id, x.id) from public.players x where x.steam_id = any (ids))
$$;
revoke execute on function private.twins(text[]), private.group_follow() from public, anon, authenticated;

-- Добавляет ещё один Steam. Вызывает только функция steam-link, когда Steam подтвердил вход
create function public.steam_add(p_profile uuid, p_steam text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me public.profiles; main public.players; x public.players;
begin
  select * into me from public.profiles where id = p_profile for update;
  select * into main from public.players where steam_id = me.steam_id and main_id is null for update;
  if main.id is null then raise exception 'Сначала привяжи основной Steam'; end if;
  if p_steam = me.steam_id then raise exception 'Это твой основной аккаунт. На странице Steam нужно войти в другой'; end if;
  if private.is_banned(p_steam, me.discord_id) then raise exception 'Этот Steam привязать нельзя'; end if;
  if exists (select 1 from public.profiles where steam_id = p_steam) then raise exception 'Этот Steam уже привязан к другому профилю'; end if;
  select * into x from public.players where steam_id = p_steam for update;
  if x.main_id = main.id then return; end if;
  if x.main_id is not null or exists (select 1 from public.players where main_id = x.id) then
    raise exception 'Этот Steam уже добавлен другому игроку';
  end if;
  if x.discord_id is not null and x.discord_id is distinct from me.discord_id then
    raise exception 'Этот Steam записан за другим игроком. Напиши админу';
  end if;
  if (select count(*) from public.players where main_id = main.id) >= 5 then
    raise exception 'Можно добавить не больше пяти дополнительных аккаунтов';
  end if;
  if x.id is not null then
    update public.players set main_id = main.id, discord_id = main.discord_id, side = main.side where id = x.id;
  else
    insert into public.players (steam_id, side, discord_id, main_id) values (p_steam, main.side, main.discord_id, main.id);
  end if;
end $$;
revoke execute on function public.steam_add(uuid, text) from public, anon, authenticated;
grant execute on function public.steam_add(uuid, text) to service_role;

-- Дополнительный аккаунт админ убирает совсем, у основного освобождает место под другой Steam
create or replace function public.steam_detach(p_player uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pl public.players; pr public.profiles;
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  select * into pl from public.players where id = p_player for update;
  if not found then raise exception 'Этого игрока уже нет в базе'; end if;
  if pl.main_id is not null then
    select p.* into pr from public.profiles p join public.players m on m.steam_id = p.steam_id where m.id = pl.main_id;
    if pr.access in ('owner', 'admin') and not private.is_owner() and pr.id <> (select auth.uid()) then
      raise exception 'Steam админа отвязывает только владелец' using errcode = '42501';
    end if;
    delete from public.players where id = pl.id;
    return;
  end if;
  select * into pr from public.profiles where steam_id = pl.steam_id for update;
  if not found then raise exception 'Этот Steam никто не привязывал: его добавил админ'; end if;
  if pr.access in ('owner', 'admin') and not private.is_owner() and pr.id <> (select auth.uid()) then
    raise exception 'Steam админа отвязывает только владелец' using errcode = '42501';
  end if;
  if pr.discord_id is null then raise exception 'У этого профиля нет Discord, без Steam он потеряется'; end if;
  update public.players set steam_free = true, discord_id = pr.discord_id where id = pl.id;
  update public.profiles set steam_id = null where id = pr.id;
end $$;

create or replace function public.login_welcome(p_steam text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me public.profiles; old public.players; twin uuid;
begin
  select * into me from public.profiles where steam_id = p_steam;
  if not found then return; end if;
  select * into old from public.players where steam_free and discord_id = me.discord_id order by created_at limit 1 for update;
  if old.main_id is not null then old := null; end if;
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
      -- Дополнительный аккаунт стал основным, остальная группа переходит к нему
      update public.players set main_id = null where id = twin;
      update public.players set main_id = twin where main_id = old.id;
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

-- Враг народа: записываем и его дополнительные аккаунты
create or replace function public.ban_person(p_steam text, p_discord text, p_name text, p_reason text) returns uuid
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
    select * into pl from public.players where discord_id = d order by main_id nulls first, created_at limit 1;
    s := pl.steam_id;
  elsif s is not null then
    select * into pl from public.players where steam_id = s;
    d := coalesce(d, pl.discord_id, (select discord_id from public.profiles where steam_id = s));
  end if;
  if s is null and d is null then
    raise exception 'Нужен Steam или Discord';
  end if;
  -- Дополнительный аккаунт: врагом становится сам человек, вместе со всей группой
  if pl.main_id is not null then
    select * into pl from public.players where id = pl.main_id;
    s := pl.steam_id;
  end if;
  if private.is_banned(s, d) then
    raise exception 'Этот человек уже в списке врагов народа';
  end if;
  if exists (select 1 from public.profiles p where (p.steam_id = s or p.discord_id = d)
      and (p.id = (select auth.uid()) or p.access = 'owner' or (p.access = 'admin' and not private.is_owner()))) then
    raise exception 'Этого человека объявить врагом нельзя' using errcode = '42501';
  end if;
  select * into m from public.discord_members where id = d;
  insert into public.blacklist (steam_id, discord_id, accounts, name, steam_name, discord_name, avatar_url, reason, banned_by)
  values (s, d, private.twins(array[s]),
    left(coalesce(nullif(btrim(p_name), ''), pl.alias, pl.nickname, m.nick, pl.discord_nick, s, d), 80),
    pl.nickname, coalesce(m.nick, pl.discord_nick), coalesce(pl.avatar_url, m.avatar_url), coalesce(btrim(p_reason), ''),
    (select display_name from public.profiles where id = (select auth.uid())))
  returning id into made;
  delete from public.players where steam_id = s;
  return made;
end $$;

create or replace function public.enemy_save(p_id uuid, p_name text, p_steam text, p_bm text, p_accounts jsonb, p_notes text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  old public.blacklist; pl public.players; m public.discord_members;
  s text := nullif(btrim(p_steam), ''); bm text := nullif(btrim(p_bm), ''); d text;
  ids text[]; other text; made uuid;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  if nullif(btrim(p_name), '') is null then
    raise exception 'Впиши ник';
  end if;
  if not private.accounts_ok(p_accounts) then
    raise exception 'Проверь дополнительные аккаунты';
  end if;
  -- Другие Steam этого человека, известные сайту, записываем сами
  p_accounts := p_accounts || private.twins(array_remove(array_append(array(select x ->> 'steam_id' from jsonb_array_elements(p_accounts) x), s), null));
  ids := array_remove(array_append(array(select x ->> 'steam_id' from jsonb_array_elements(p_accounts) x), s), null);
  if (select count(distinct x) from unnest(ids) x) <> coalesce(array_length(ids, 1), 0) then
    raise exception 'Один и тот же Steam указан дважды';
  end if;
  if p_id is not null then
    select * into old from public.blacklist where id = p_id for update;
    if not found then raise exception 'Этой записи уже нет'; end if;
  end if;
  select b.name into other from public.blacklist b where b.id is distinct from p_id
    and (b.steam_id = any (ids) or exists (select 1 from jsonb_array_elements(b.accounts) x where x ->> 'steam_id' = any (ids))) limit 1;
  if other is not null then
    raise exception 'Этот Steam уже записан у врага «%»', other;
  end if;
  -- Discord берём сами, если человек был в базе игроков
  select * into pl from public.players where steam_id = any (ids) order by (steam_id = s) desc nulls last, created_at limit 1;
  d := coalesce(old.discord_id, pl.discord_id, (select discord_id from public.profiles where steam_id = any (ids) and discord_id is not null limit 1));
  if d is not null and exists (select 1 from public.blacklist b where b.discord_id = d and b.id is distinct from p_id) then d := old.discord_id; end if;
  if exists (select 1 from public.profiles p where (p.steam_id = any (ids) or p.discord_id = d)
      and (p.id = (select auth.uid()) or p.access = 'owner' or (p.access = 'admin' and not private.is_owner()))) then
    raise exception 'Этого человека объявить врагом нельзя' using errcode = '42501';
  end if;
  select * into m from public.discord_members where id = d;

  if p_id is null then
    insert into public.blacklist (steam_id, discord_id, bm_id, accounts, name, steam_name, discord_name, avatar_url, reason, banned_by)
    values (s, d, bm, p_accounts, btrim(p_name), pl.nickname, coalesce(m.nick, pl.discord_nick), coalesce(pl.avatar_url, m.avatar_url),
      coalesce(btrim(p_notes), ''), (select display_name from public.profiles where id = (select auth.uid())))
    returning id into made;
  else
    update public.blacklist set steam_id = s, discord_id = d, bm_id = bm, accounts = p_accounts, name = btrim(p_name), reason = coalesce(btrim(p_notes), ''),
      steam_name = coalesce(pl.nickname, case when old.steam_id is not distinct from s then old.steam_name end),
      discord_name = coalesce(m.nick, pl.discord_nick, old.discord_name),
      avatar_url = coalesce(pl.avatar_url, case when old.steam_id is not distinct from s then old.avatar_url end, m.avatar_url)
    where id = p_id returning id into made;
  end if;
  delete from public.players where steam_id = any (ids);
  return made;
end $$;

create or replace function public.my_profile() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with me as (select * from public.profiles where id = (select auth.uid())),
  mine as (
    select p.* from public.players p, me
    where p.steam_id = me.steam_id or (me.steam_id is null and p.discord_id = me.discord_id)
    order by p.main_id nulls first, p.created_at limit 1
  )
  select jsonb_build_object(
    'player', (select to_jsonb(p) - 'note' - 'created_by' from mine p),
    'rank', (select jsonb_build_object('name', r.name, 'color', r.color) from mine p join public.ranks r on r.id = p.rank_id),
    'member', (select jsonb_build_object('id', m.id, 'nick', m.nick, 'username', m.username, 'avatar_url', m.avatar_url, 'joined_at', m.joined_at,
        'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'color', r.color) order by r.position desc)
          from public.discord_roles r where r.id = any (m.roles)), '[]'::jsonb))
      from public.discord_members m where m.id = coalesce(me.discord_id, (select p.discord_id from mine p))),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'steam_id', p.steam_id, 'nickname', p.nickname, 'avatar_url', p.avatar_url,
        'steam_hours', p.steam_hours, 'rust_hours', p.rust_hours, 'synced_at', p.synced_at) order by p.created_at)
      from public.players p join mine m on p.main_id = m.id), '[]'::jsonb),
    'homes', coalesce((select jsonb_agg(b.name order by b.created_at) from public.authorizations a
      join public.buildings b on b.id = a.building_id join mine p on p.id = a.player_id), '[]'::jsonb),
    'wipe', coalesce((select jsonb_agg(l.building_name order by l.first_at) from public.wipe_log l
      join mine p on p.id = l.player_id), '[]'::jsonb))
  from me
$$;
