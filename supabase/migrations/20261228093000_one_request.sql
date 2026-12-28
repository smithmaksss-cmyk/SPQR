-- Всё для первого экрана одним запросом вместо пятнадцати.
-- Права обычные (invoker): каждый получает ровно те строки, которые видит и напрямую
create function public.bootstrap() returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  me jsonb := (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid()));
begin
  if me is null or me ->> 'access' = 'pending' then
    return jsonb_build_object('me', me);
  end if;
  return jsonb_build_object(
    'me', me,
    'settings', (select to_jsonb(t) from public.settings t limit 1),
    'players', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.players t),
    'ranks', (select coalesce(jsonb_agg(t order by t.sort, t.id), '[]') from public.ranks t),
    'buildings', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.buildings t),
    'authorizations', (select coalesce(jsonb_agg(t order by t.created_at, t.player_id, t.building_id), '[]') from public.authorizations t),
    'wipe_log', (select coalesce(jsonb_agg(t order by t.first_at, t.player_id, t.building_id), '[]') from public.wipe_log t),
    'profiles', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.profiles t),
    'discord_roles', (select coalesce(jsonb_agg(t order by t.position, t.id), '[]') from public.discord_roles t),
    'discord_members', (select coalesce(jsonb_agg(t order by t.nick, t.id), '[]') from public.discord_members t),
    'blacklist', (select coalesce(jsonb_agg(t order by t.banned_at, t.id), '[]') from public.blacklist t),
    'wipes', (select coalesce(jsonb_agg(t order by t.started_at, t.id), '[]') from public.wipes t),
    'applications', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.applications t),
    'chats', (select coalesce(jsonb_agg(t order by t.sort, t.id), '[]') from public.chats t),
    'my_chats', (select coalesce(jsonb_agg(t), '[]') from public.my_chats() t));
end $$;

create function public.home_page() returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'site', (select to_jsonb(t) from public.site t limit 1),
    'news', (select coalesce(jsonb_agg(t order by t.published_at desc), '[]') from (select * from public.news order by published_at desc limit 100) t),
    'channels', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.channels t),
    'videos', (select coalesce(jsonb_agg(t order by t.published_at desc), '[]') from (select * from public.videos order by published_at desc limit 100) t))
$$;

revoke execute on function public.bootstrap(), public.home_page() from public, anon, authenticated;
grant execute on function public.bootstrap() to authenticated;
grant execute on function public.home_page() to anon, authenticated;
