-- Вход в трекер аккаунтом сайта. Одна функция на все случаи: ищем по входу на сайт, по Discord или по Telegram.
-- В ответе только те, кому трекер открыт: граждане, сенаторы и владелец сайта
create function public.tracker_people(p_user uuid default null, p_discords text[] default '{}', p_tgs bigint[] default '{}') returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('discord', m.id, 'tg', t.tg_id::text, 'nick', m.nick, 'owner', coalesce(p.access = 'owner', false))), '[]')
  from public.discord_members m left join public.profiles p on p.discord_id = m.id left join private.tg_people t on t.discord_id = m.id
  where (p.id = p_user or m.id = any (p_discords) or t.tg_id = any (p_tgs)) and (private.clan_tier(m.roles) = 'citizen' or p.access = 'owner') $$;
revoke all on function public.tracker_people(uuid, text[], bigint[]) from public, anon, authenticated;
grant execute on function public.tracker_people(uuid, text[], bigint[]) to service_role;
