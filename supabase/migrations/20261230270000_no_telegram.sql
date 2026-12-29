-- Пустить человека без Telegram: у кого-то он не работает. Решает владелец, остальные привязки остаются обязательными
create table private.no_telegram (profile_id uuid primary key references public.profiles (id) on delete cascade, by_name text not null, at timestamptz not null default now());
alter table private.no_telegram enable row level security;

create or replace function private.links_ok(p_user uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce((select not s.new_login or (p.discord_id is not null and p.steam_id is not null
      and (exists (select 1 from private.tg_people t where t.discord_id = p.discord_id) or exists (select 1 from private.no_telegram n where n.profile_id = p.id))
      and exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'))
    from public.settings s, public.profiles p where p.id = p_user), false) $$;

create or replace function public.my_logins() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', s.new_login, 'ok', p.access = 'owner' or private.links_ok(p.id), 'waits', p.held is not null,
    'google', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'),
    'discord', p.discord_id is not null, 'steam', p.steam_id is not null,
    'telegram', p.discord_id is not null and exists (select 1 from private.tg_people t where t.discord_id = p.discord_id),
    'no_telegram', exists (select 1 from private.no_telegram n where n.profile_id = p.id))
  from public.settings s, public.profiles p where p.id = (select auth.uid()) $$;

-- Чего не хватает каждому. no_telegram: Telegram не привязан, но владелец пустил без него
create or replace function public.links_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(x.id, x.miss), '{}') from (
    select p.id, array_remove(array[
      case when not exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google') then 'google' end,
      case when p.discord_id is null then 'discord' end, case when p.steam_id is null then 'steam' end,
      case when not exists (select 1 from private.tg_people t where t.discord_id = p.discord_id) then
        case when exists (select 1 from private.no_telegram n where n.profile_id = p.id) then 'no_telegram' else 'telegram' end end], null) as miss
    from public.profiles p where p.access <> 'owner') x where x.miss <> '{}');
end $$;

create function public.set_no_telegram(p_who uuid, p_on boolean) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Пускать без Telegram может только владелец сайта' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_who and access <> 'owner') then raise exception 'Человек не найден'; end if;
  if coalesce(p_on, false) then
    insert into private.no_telegram (profile_id, by_name) select p_who, x.display_name from public.profiles x where x.id = (select auth.uid()) on conflict do nothing;
  else
    delete from private.no_telegram where profile_id = p_who;
  end if;
  perform private.discord_recompute();
end $$;
revoke all on function public.set_no_telegram(uuid, boolean) from public, anon;
grant execute on function public.set_no_telegram(uuid, boolean) to authenticated;
