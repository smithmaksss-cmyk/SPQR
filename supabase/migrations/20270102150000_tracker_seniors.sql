-- Трекер: за людьми клана следят только сенаторы и выше. senior: сенатор, админ сайта или владелец
create or replace function public.tracker_people(p_user uuid default null, p_discords text[] default '{}', p_tgs bigint[] default '{}') returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('discord', m.id, 'tg', t.tg_id::text, 'nick', m.nick, 'owner', coalesce(p.access = 'owner', false),
    'senior', coalesce(p.access in ('owner', 'admin'), false) or coalesce((select s.senate_role_id from public.settings s) = any (m.roles), false))), '[]')
  from public.discord_members m left join public.profiles p on p.discord_id = m.id left join private.tg_people t on t.discord_id = m.id
  where (p.id = p_user or m.id = any (p_discords) or t.tg_id = any (p_tgs)) and (private.clan_tier(m.roles) = 'citizen' or p.access = 'owner') $$;

-- Все известные аккаунты Steam граждан, вместе с дополнительными
create function public.tracker_clan() returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(distinct q.steam_id), '[]') from (
    select p.steam_id from public.players p left join public.players b on b.id = p.main_id left join public.discord_members m on m.id = coalesce(b.discord_id, p.discord_id)
      where p.side = 'clan' or private.clan_tier(m.roles) = 'citizen'
    union select f.steam_id from public.profiles f join public.discord_members m on m.id = f.discord_id where private.clan_tier(m.roles) = 'citizen') q where q.steam_id ~ '^7656119[0-9]{10}$' $$;
revoke all on function public.tracker_clan() from public, anon, authenticated;
grant execute on function public.tracker_clan() to service_role;
