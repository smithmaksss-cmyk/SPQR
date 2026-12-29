-- Вход через Яндекс и Google. Discord, Telegram и Steam становятся обязательными привязками.
-- Всё включается одной отметкой settings.new_login: пока она выключена, сайт работает как раньше

alter table public.settings add column new_login boolean not null default false;
-- Доступ, который человеку положен, но ждёт привязок. Пока он ждёт, access = 'pending', и закрыто всё разом
alter table public.profiles add column held public.site_access;

create function private.links_ok(p_user uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce((select not s.new_login or (p.discord_id is not null and p.steam_id is not null
      and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id)
      and exists (select 1 from auth.identities i where i.user_id = p.id and i.provider in ('google', 'custom:yandex')))
    from public.settings s, public.profiles p where p.id = p_user), false) $$;
revoke all on function private.links_ok(uuid) from public;

-- Что у меня уже привязано
create function public.my_logins() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', s.new_login, 'ok', p.access = 'owner' or private.links_ok(p.id), 'waits', p.held is not null,
    'yandex', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'custom:yandex'),
    'google', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'),
    'discord', p.discord_id is not null, 'steam', p.steam_id is not null,
    'telegram', p.discord_id is not null and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id))
  from public.settings s, public.profiles p where p.id = (select auth.uid()) $$;
revoke all on function public.my_logins() from public, anon;
grant execute on function public.my_logins() to authenticated;

-- Профиль появляется при первом входе любым способом. Discord потом дописывается в него же
create or replace function private.sync_profile() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  shown text := left(coalesce(nullif(new.identity_data -> 'custom_claims' ->> 'global_name', ''),
    nullif(new.identity_data ->> 'full_name', ''), nullif(new.identity_data ->> 'name', ''), new.provider_id), 100);
begin
  if new.provider = 'discord' then
    if exists (select 1 from public.profiles p where p.discord_id = new.provider_id and p.id <> new.user_id) then
      raise exception 'Этот Discord уже привязан к другому профилю';
    end if;
    update public.profiles p set discord_id = new.provider_id, display_name = shown, avatar_url = coalesce(new.identity_data ->> 'avatar_url', p.avatar_url)
    where p.id = new.user_id and p.discord_id is null;
    if not found then
      update public.profiles p set display_name = shown, avatar_url = coalesce(new.identity_data ->> 'avatar_url', p.avatar_url)
      where p.id = new.user_id and p.steam_id is null;
    end if;
    insert into public.profiles (id, discord_id, display_name, avatar_url)
    values (new.user_id, new.provider_id, shown, new.identity_data ->> 'avatar_url')
    on conflict do nothing;
  elsif new.provider in ('google', 'custom:yandex') then
    insert into public.profiles (id, display_name) values (new.user_id, shown) on conflict do nothing;
    if tg_op = 'INSERT' then perform private.discord_recompute(); end if;
  end if;
  return new;
end $$;

create or replace function private.discord_recompute() returns void
  language plpgsql security definer set search_path = '' as $$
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
    select p.id, p.manual, coalesce(p.held, p.access) as had, private.links_ok(p.id) as whole, private.role_access(p.discord_id) as own,
      (select private.role_access(x.discord_id) from public.players x where x.steam_id = p.steam_id) as linked,
      private.is_banned(p.steam_id, p.discord_id) as banned
    from public.profiles p where p.access <> 'owner'
  ), due as (
    select id, banned, whole, case
        when banned then 'pending'
        when manual then had
        when own = 'admin' then 'admin'
        when own = 'viewer' or linked in ('viewer', 'admin') then 'viewer'
        else 'pending' end::public.site_access as access
    from ids
  ), want as (
    -- Не всё привязано: доступ ждёт, но не теряется
    select id, banned, case when whole then access else 'pending' end::public.site_access as access,
      case when not whole and access <> 'pending' then access end as held
    from due
  )
  update public.profiles p set access = w.access, held = w.held, manual = p.manual and not w.banned
  from want w where p.id = w.id and ((p.access, p.held) is distinct from (w.access, w.held) or (w.banned and p.manual));
end $$;

create trigger recompute_tg_links after insert or update of discord_id or delete on private.tg_people
  for each statement execute function private.recompute_after();

create or replace function private.tier_of(p_user uuid) returns text
  language sql stable security definer set search_path = '' as $$
  select case
    when p.access <> 'pending' then 'full'
    when p.manual or private.is_banned(p.steam_id, p.discord_id) or not private.links_ok(p.id) then null
    when s.reserve_role_id = any (m.roles) then 'reserve'
    when s.recruit_role_id = any (m.roles) then 'recruit' end
  from public.profiles p cross join public.settings s
  left join public.discord_members m on m.id = p.discord_id
  where p.id = p_user $$;

create or replace function public.set_access(target uuid, new_access public.site_access) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles; had public.site_access;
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
  had := coalesce(t.held, t.access);
  if had = 'owner' or new_access = 'owner' then
    raise exception 'Роль владельца на сайте не передаётся' using errcode = '42501';
  end if;
  if not private.is_owner() and (had = 'admin' or new_access = 'admin') then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  if new_access <> 'pending' and private.is_banned(t.steam_id, t.discord_id) then
    raise exception 'Человек в списке врагов народа. Сначала убери его оттуда';
  end if;
  if new_access = 'pending' or private.links_ok(target) then
    update public.profiles set access = new_access, held = null, manual = true where id = target;
  else
    update public.profiles set access = 'pending', held = new_access, manual = true where id = target;
  end if;
end $$;

create or replace function public.set_access_auto(target uuid) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  old_access public.site_access;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  select coalesce(held, access) into old_access from public.profiles where id = target;
  if old_access = 'owner' or target = (select auth.uid()) then
    raise exception 'Этот доступ изменить нельзя' using errcode = '42501';
  end if;
  if old_access = 'admin' and not private.is_owner() then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  update public.profiles set manual = false where id = target;
  perform private.discord_recompute();
end $$;

-- Админ, который ещё не всё привязал, остаётся админом для всех проверок «кого нельзя трогать»
do $$
declare r record; src text; fresh text;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('ban_person', 'enemy_save', 'steam_detach', 'status_applied') loop
    src := pg_get_functiondef(r.oid);
    fresh := replace(replace(replace(src, 'p.access = ''admin''', 'coalesce(p.held, p.access) = ''admin'''), 'pr.access in (', 'coalesce(pr.held, pr.access) in ('), 'and manual and access not in (', 'and manual and coalesce(held, access) not in (');
    if fresh = src then raise exception 'не нашёл проверку в %', r.proname; end if;
    execute fresh;
  end loop;
  src := pg_get_functiondef('private.snapshot_take()'::regprocedure);
  fresh := replace(src, '''access'', p.access,', '''access'', p.access, ''held'', p.held,');
  if fresh = src then raise exception 'не нашёл снимок'; end if;
  execute fresh;
end $$;

-- Код для бота. Раньше его получали только участники, теперь Telegram привязывает каждый, у кого уже есть Discord
create or replace function public.tg_code() returns text
  language plpgsql security definer set search_path = '' as $$
declare me public.profiles; k text := replace(gen_random_uuid()::text, '-', ''); fresh boolean := (select new_login from public.settings);
begin
  select * into me from public.profiles where id = (select auth.uid());
  if me.id is null then raise exception 'Сначала войди на сайт' using errcode = '42501'; end if;
  if me.discord_id is null then raise exception 'Сначала привяжи Discord'; end if;
  if private.is_banned(me.steam_id, me.discord_id) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  if not fresh and (private.tier_of(me.id) is null or not exists (select 1 from public.discord_members where id = me.discord_id)) then
    raise exception 'Telegram привязывают только участники клана' using errcode = '42501';
  end if;
  if (select bot_username from private.telegram) is null then raise exception 'Бот Telegram ещё не подключён'; end if;
  insert into private.tg_codes values (me.id, k, now() + interval '20 minutes')
    on conflict (profile_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return k;
end $$;

-- Включает новый вход только владелец и только после того, как сам им воспользовался: значит, ключи работают
create function public.set_new_login(p_on boolean) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Это меняет только владелец сайта' using errcode = '42501'; end if;
  if coalesce(p_on, false) and not exists (select 1 from auth.identities i where i.user_id = (select auth.uid()) and i.provider = 'custom:yandex') then
    raise exception 'Сначала привяжи Яндекс к своему профилю: так проверим, что вход работает';
  end if;
  update public.settings set new_login = coalesce(p_on, false) where id;
  perform private.discord_recompute();
end $$;
revoke all on function public.set_new_login(boolean) from public, anon;
grant execute on function public.set_new_login(boolean) to authenticated;

-- Одно «да или нет» для страницы входа: остальные настройки гостю недоступны
create function public.new_login_on() returns boolean
  language sql stable security definer set search_path = '' as $$ select new_login from public.settings limit 1 $$;
revoke all on function public.new_login_on() from public;
grant execute on function public.new_login_on() to anon, authenticated;

-- Кому чего не хватает для нового входа. Админ видит это в списке доступа ещё до включения
create function public.links_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(x.id, x.miss), '{}') from (
    select p.id, array_remove(array[
      case when not exists (select 1 from auth.identities i where i.user_id = p.id and i.provider in ('google', 'custom:yandex')) then 'login' end,
      case when p.discord_id is null then 'discord' end, case when p.steam_id is null then 'steam' end,
      case when not exists (select 1 from private.tg_people t where t.discord_id = p.discord_id) then 'telegram' end], null) as miss
    from public.profiles p where p.access <> 'owner') x where x.miss <> '{}');
end $$;
revoke all on function public.links_board() from public, anon;
grant execute on function public.links_board() to authenticated;

-- Страница входа узнаёт, какие кнопки показать, вместе с главной. Своё состояние привязок приходит вместе с базой
do $$
declare src text; fresh text;
begin
  src := pg_get_functiondef('public.home_page()'::regprocedure);
  fresh := replace(src, 'select jsonb_build_object(
    ''site''', 'select jsonb_build_object(''new_login'', public.new_login_on(),
    ''site''');
  if fresh = src then raise exception 'не нашёл главную'; end if;
  execute fresh;
  src := pg_get_functiondef('public.bootstrap()'::regprocedure);
  fresh := replace(src, '''links'', public.my_links(),', '''links'', public.my_links(), ''logins'', public.my_logins(),');
  if fresh = src then raise exception 'не нашёл базу'; end if;
  execute fresh;
end $$;

-- Заявка: Discord нужен всегда, при новом входе ещё Telegram и Steam. Steam берём из привязки, вписать чужой нельзя
do $$
declare src text; fresh text;
begin
  src := pg_get_functiondef('public.send_application(jsonb)'::regprocedure);
  fresh := replace(src, 'raise exception ''Сначала войдите через Discord''; end if;', 'raise exception ''Сначала привяжите Discord''; end if;
  if not private.links_ok(me) then raise exception ''Сначала привяжите Discord, Telegram и Steam''; end if;
  if exists (select 1 from public.profiles where id = me and steam_id is not null and steam_id <> btrim(coalesce(p ->> ''steam_id'', ''''))) then
    raise exception ''Впишите тот Steam, который привязан к вашему профилю''; end if;');
  if fresh = src then raise exception 'не нашёл анкету'; end if;
  execute fresh;
end $$;
