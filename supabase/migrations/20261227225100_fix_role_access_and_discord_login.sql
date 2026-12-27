-- least() в Postgres пропускает null, поэтому человек без ролей получал viewer.
-- Доступ теперь считает отдельная функция: нет роли с доступом, нет и доступа.
create function private.role_access(discord text) returns public.site_access
language sql stable security definer set search_path = ''
as $$
  select max(r.access) from public.discord_members m
  join public.ranks r on r.discord_role_id = any (m.roles)
  where m.id = discord
$$;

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
    select p.id, p.manual, private.role_access(p.discord_id) as own,
      (select private.role_access(x.discord_id) from public.players x where x.steam_id = p.steam_id) as linked,
      private.is_banned(p.steam_id, p.discord_id) as banned
    from public.profiles p where p.access <> 'owner'
  ), want as (
    select id, banned, case
        when banned then 'pending'
        when own = 'admin' then 'admin'
        when own = 'viewer' or linked in ('viewer', 'admin') then 'viewer'
        else 'pending' end::public.site_access as access
    from ids where banned or not manual
  )
  update public.profiles p set access = w.access, manual = p.manual and not w.banned
  from want w where p.id = w.id and (p.access <> w.access or (w.banned and p.manual));
end $$;

-- Вход через Discord остаётся рабочим: профиль появляется при первом входе
create or replace function private.sync_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  shown text := coalesce(nullif(new.identity_data -> 'custom_claims' ->> 'global_name', ''),
    nullif(new.identity_data ->> 'full_name', ''), nullif(new.identity_data ->> 'name', ''), new.provider_id);
begin
  if new.provider = 'discord' then
    update public.profiles p set display_name = shown, avatar_url = coalesce(new.identity_data ->> 'avatar_url', p.avatar_url)
    where p.id = new.user_id and p.steam_id is null;
    insert into public.profiles (id, discord_id, display_name, avatar_url)
    values (new.user_id, new.provider_id, shown, new.identity_data ->> 'avatar_url')
    on conflict do nothing;
  end if;
  return new;
end $$;

-- Личный профиль работает и для вошедших через Discord: карточка находится по привязке
create or replace function public.my_profile() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with me as (select * from public.profiles where id = (select auth.uid())),
  mine as (
    select p.* from public.players p, me
    where p.steam_id = me.steam_id or (me.steam_id is null and p.discord_id = me.discord_id)
    order by p.created_at limit 1
  )
  select jsonb_build_object(
    'player', (select to_jsonb(p) - 'note' - 'created_by' from mine p),
    'rank', (select jsonb_build_object('name', r.name, 'color', r.color) from mine p join public.ranks r on r.id = p.rank_id),
    'member', (select jsonb_build_object('id', m.id, 'nick', m.nick, 'username', m.username, 'avatar_url', m.avatar_url, 'joined_at', m.joined_at,
        'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'color', r.color) order by r.position desc)
          from public.discord_roles r where r.id = any (m.roles)), '[]'::jsonb))
      from public.discord_members m where m.id = coalesce(me.discord_id, (select p.discord_id from mine p))),
    'homes', coalesce((select jsonb_agg(b.name order by b.created_at) from public.authorizations a
      join public.buildings b on b.id = a.building_id join mine p on p.id = a.player_id), '[]'::jsonb),
    'wipe', coalesce((select jsonb_agg(l.building_name order by l.first_at) from public.wipe_log l
      join mine p on p.id = l.player_id), '[]'::jsonb))
  from me
$$;

revoke execute on function private.role_access(text) from public, anon, authenticated;
