-- Человек уже в клане: есть роль клана в Discord или он в составе игроков. Ему не предлагаем заявку, даже если привязано не всё
create function private.in_clan(p_user uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce((select not private.is_banned(p.steam_id, p.discord_id) and (p.access <> 'pending' or p.held is not null or private.role_access(p.discord_id) is not null
      or exists (select 1 from public.discord_members m where m.id = p.discord_id and (s.reserve_role_id = any (m.roles) or s.recruit_role_id = any (m.roles)))
      or exists (select 1 from public.players x where x.side = 'clan' and (x.steam_id = p.steam_id or x.discord_id = p.discord_id)))
    from public.settings s, public.profiles p where p.id = p_user), false) $$;
revoke all on function private.in_clan(uuid) from public;

create or replace function public.my_logins() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', s.new_login, 'ok', p.access = 'owner' or private.links_ok(p.id), 'waits', p.held is not null, 'clan', private.in_clan(p.id),
    'google', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'),
    'discord', p.discord_id is not null, 'steam', p.steam_id is not null,
    'telegram', p.discord_id is not null and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id),
    'no_telegram', exists (select 1 from private.no_telegram n where n.profile_id = p.id))
  from public.settings s, public.profiles p where p.id = (select auth.uid()) $$;
