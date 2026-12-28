-- Кто что видит. Гражданин и выше: база клана. Резерв: свой чат и летопись. Рекрут: только свой чат.
-- Для резерва и рекрутов доступ к базе остаётся закрытым (pending), им открыто лишь перечисленное здесь
alter table public.settings add column recruit_role_id text, add column senate_role_id text;
update public.settings set
  recruit_role_id = (select id from public.discord_roles where name = 'Рекрут' limit 1),
  senate_role_id = (select id from public.discord_roles where name = 'Сенатор' limit 1);

-- Ранги без доступа: подписывают человека в списках
insert into public.ranks (name, color, sort, discord_role_id)
select v.name, v.color, v.sort, v.role from (
  select 'Рекрут' as name, '#8fa36b' as color, 3 as sort, s.recruit_role_id as role from public.settings s
  union all select 'Резерв', '#8d93a1', 4, s.reserve_role_id from public.settings s) v
where v.role is not null and not exists (select 1 from public.ranks r where r.discord_role_id = v.role);

create function private.tier_of(p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when p.access <> 'pending' then 'full'
    when p.manual or private.is_banned(p.steam_id, p.discord_id) then null
    when s.reserve_role_id = any (m.roles) then 'reserve'
    when s.recruit_role_id = any (m.roles) then 'recruit' end
  from public.profiles p cross join public.settings s
  left join public.discord_members m on m.id = p.discord_id
  where p.id = p_user
$$;
create function private.is_reserve() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.tier_of((select auth.uid())) = 'reserve', false) $$;
revoke execute on function private.tier_of(uuid), private.is_reserve() from public, anon;
grant execute on function private.is_reserve() to authenticated;

-- Чаты, открытые человеку. Резерв и рекруты видят только те, где выбрана именно их роль
create function private.open_chats(p_user uuid) returns setof public.chats
language sql stable security definer set search_path = ''
as $$
  select c.* from public.profiles p
  join public.discord_members m on m.id = p.discord_id
  cross join public.settings s
  join public.chats c on m.roles && c.role_ids
  where p.id = p_user and case private.tier_of(p.id)
    when 'full' then true
    when 'reserve' then s.reserve_role_id = any (c.role_ids)
    when 'recruit' then s.recruit_role_id = any (c.role_ids)
    else false end
$$;
revoke execute on function private.open_chats(uuid) from public, anon, authenticated;
create or replace function public.my_chats() returns table (id uuid, name text, tab boolean)
language sql stable security definer set search_path = ''
as $$ select c.id, c.name, c.tab from private.open_chats((select auth.uid())) c order by c.sort, c.created_at $$;

-- Пропуск в чат для серверной функции: всё одним запросом
create function public.chat_gate(p_user uuid, p_chat uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('channel_id', c.channel_id, 'role_ids', c.role_ids, 'discord_id', p.discord_id, 'roles', m.roles,
    'guild_id', s.discord_guild_id, 'full', p.access <> 'pending',
    'need', case private.tier_of(p.id) when 'reserve' then array[s.reserve_role_id] when 'recruit' then array[s.recruit_role_id] else c.role_ids end)
  from private.open_chats(p_user) c
  join public.profiles p on p.id = p_user
  join public.discord_members m on m.id = p.discord_id
  cross join public.settings s
  where c.id = p_chat
$$;
revoke execute on function public.chat_gate(uuid, uuid) from public, anon, authenticated;
grant execute on function public.chat_gate(uuid, uuid) to service_role;

-- Летопись для резерва: читать, комментировать, прикладывать картинки
create policy "читает резерв" on public.chronicle for select to authenticated using ((select private.is_reserve()));
create policy "читает резерв" on public.chronicle_comments for select to authenticated using ((select private.is_reserve()));
create policy "пишет резерв" on public.chronicle_comments for insert to authenticated with check ((select private.is_reserve()));
create policy "резерв удаляет своё" on public.chronicle_comments for delete to authenticated using (author_id = (select auth.uid()) and (select private.is_reserve()));
create policy "картинки: видит резерв" on storage.objects for select to authenticated using (bucket_id = 'pictures' and (select private.is_reserve()));
create policy "картинки: резерв убирает своё" on storage.objects for delete to authenticated
  using (bucket_id = 'pictures' and (select private.is_reserve()) and split_part(name, '/', 1) = (select auth.uid())::text);
create or replace function private.can_upload(p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select (private.is_member() or private.is_reserve())
    and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png|gif)$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text
    and (select count(*) from storage.objects o where o.bucket_id = 'pictures' and o.name like (select auth.uid())::text || '/%' and o.created_at > now() - interval '1 day') < 80
    and (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o where o.bucket_id = 'pictures') < 950000000
$$;

-- Чат сената в Telegram
alter table public.clan_links add column tg_senate text check (tg_senate ~ '^https://(t\.me|telegram\.me)/[^\s<>"]{2,200}$');
grant update (tg_senate) on public.clan_links to authenticated;
create or replace function public.my_links() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'tg_clan', case when p.access <> 'pending' then l.tg_clan end,
    'tg_reserve', case when p.access in ('admin', 'owner') or private.tier_of(p.id) = 'reserve' then l.tg_reserve end,
    'tg_senate', case when p.access in ('admin', 'owner') or (p.access <> 'pending' and s.senate_role_id = any (m.roles)) then l.tg_senate end)
  from public.profiles p
  cross join public.clan_links l cross join public.settings s
  left join public.discord_members m on m.id = p.discord_id
  where p.id = (select auth.uid())
$$;

create function public.my_tier() returns text
language sql stable security definer set search_path = ''
as $$ select private.tier_of((select auth.uid())) $$;
create function public.my_guild() returns text
language sql stable security definer set search_path = ''
as $$ select discord_guild_name from public.settings where private.tier_of((select auth.uid())) is not null limit 1 $$;

create function public.set_status_roles(p_citizen text, p_reserve text, p_recruit text, p_senate text) returns void
language plpgsql security definer set search_path = ''
as $$
declare want text[] := array_remove(array[p_citizen, p_reserve, p_recruit, p_senate], '');
begin
  if not private.is_owner() then raise exception 'Роли статусов меняет только владелец' using errcode = '42501'; end if;
  if cardinality(want) <> (select count(distinct r) from unnest(want) r) then raise exception 'Для каждого статуса нужна своя роль'; end if;
  if exists (select 1 from unnest(want) r where not exists (select 1 from public.discord_roles d where d.id = r and not d.dangerous)) then
    raise exception 'Такую роль выбрать нельзя: её нет или она даёт права управления сервером';
  end if;
  update public.settings set citizen_role_id = nullif(p_citizen, ''), reserve_role_id = nullif(p_reserve, ''),
    recruit_role_id = nullif(p_recruit, ''), senate_role_id = nullif(p_senate, '') where id;
end $$;

-- Роль рекрута после одобрения заявки бот выдаёт сам, один раз. Старые заявки не трогаем
alter table public.applications add column recruit_at timestamptz;
update public.applications set recruit_at = now() where status = 'accepted';
create function public.recruits_due() returns table (application_id uuid, discord_id text)
language plpgsql security definer set search_path = ''
as $$
begin
  -- Кому роль уже выдали руками, тем второй раз не выдаём
  update public.applications a set recruit_at = now()
  from public.profiles p join public.discord_members m on m.id = p.discord_id cross join public.settings s
  where p.id = a.profile_id and a.status = 'accepted' and a.recruit_at is null
    and m.roles && array_remove(array[s.citizen_role_id, s.reserve_role_id, s.recruit_role_id], null);
  return query
    select a.id, p.discord_id from public.applications a
    join public.profiles p on p.id = a.profile_id
    join public.discord_members m on m.id = p.discord_id
    cross join public.settings s
    where a.status = 'accepted' and a.recruit_at is null and a.replied_at > now() - interval '30 days'
      and s.recruit_role_id is not null and not private.is_banned(p.steam_id, p.discord_id)
    order by a.replied_at limit 5;
end $$;

create or replace function public.status_applied(p_discord text, p_in_clan boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.players set side = case when p_in_clan then 'clan' else 'guest' end
  where discord_id = p_discord and side <> case when p_in_clan then 'clan' else 'guest' end;
  -- Доступ, выданный вручную, иначе пережил бы исключение
  update public.profiles set manual = false where discord_id = p_discord and manual and access not in ('owner', 'admin');
  -- Решение принято вручную: роль рекрута по старой заявке уже не нужна
  update public.applications a set recruit_at = now() from public.profiles p
  where p.id = a.profile_id and p.discord_id = p_discord and a.status = 'accepted' and a.recruit_at is null;
  perform private.discord_recompute();
end $$;

create or replace function public.bootstrap() returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  me jsonb := (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid()));
  tier text;
begin
  if me is null or me ->> 'access' = 'pending' then
    tier := public.my_tier();
    return jsonb_build_object('me', me, 'links', public.my_links(), 'tier', tier, 'guild', public.my_guild(),
      'my_chats', (select coalesce(jsonb_agg(t), '[]') from public.my_chats() t),
      'chronicle', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle t),
      'chronicle_comments', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle_comments t));
  end if;
  return jsonb_build_object(
    'me', me, 'links', public.my_links(), 'tier', 'full',
    'settings', (select to_jsonb(t) from public.settings t limit 1),
    'players', public.players_list(),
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
    'chronicle', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle t),
    'chronicle_comments', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle_comments t),
    'my_chats', (select coalesce(jsonb_agg(t), '[]') from public.my_chats() t));
end $$;

revoke execute on function public.my_tier(), public.my_guild(), public.set_status_roles(text, text, text, text), public.recruits_due() from public, anon, authenticated;
grant execute on function public.my_tier(), public.my_guild(), public.set_status_roles(text, text, text, text) to authenticated;
grant execute on function public.recruits_due() to service_role;
