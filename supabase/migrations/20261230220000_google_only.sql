-- Новый вход только через Google: Яндекс не понадобился
create or replace function private.links_ok(p_user uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce((select not s.new_login or (p.discord_id is not null and p.steam_id is not null
      and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id)
      and exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'))
    from public.settings s, public.profiles p where p.id = p_user), false) $$;

create or replace function public.my_logins() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', s.new_login, 'ok', p.access = 'owner' or private.links_ok(p.id), 'waits', p.held is not null,
    'google', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'),
    'discord', p.discord_id is not null, 'steam', p.steam_id is not null,
    'telegram', p.discord_id is not null and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id))
  from public.settings s, public.profiles p where p.id = (select auth.uid()) $$;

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
  elsif new.provider = 'google' then
    insert into public.profiles (id, display_name) values (new.user_id, shown) on conflict do nothing;
    if tg_op = 'INSERT' then perform private.discord_recompute(); end if;
  end if;
  return new;
end $$;

create or replace function public.set_new_login(p_on boolean) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Это меняет только владелец сайта' using errcode = '42501'; end if;
  if coalesce(p_on, false) and not exists (select 1 from auth.identities i where i.user_id = (select auth.uid()) and i.provider = 'google') then
    raise exception 'Сначала привяжи Google к своему профилю: так проверим, что вход работает';
  end if;
  update public.settings set new_login = coalesce(p_on, false) where id;
  perform private.discord_recompute();
end $$;

create or replace function public.links_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(x.id, x.miss), '{}') from (
    select p.id, array_remove(array[
      case when not exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google') then 'google' end,
      case when p.discord_id is null then 'discord' end, case when p.steam_id is null then 'steam' end,
      case when not exists (select 1 from private.tg_people t where t.discord_id = p.discord_id) then 'telegram' end], null) as miss
    from public.profiles p where p.access <> 'owner') x where x.miss <> '{}');
end $$;
