-- Ранги из ролей Discord. Данные пишет только функция discord (service_role).

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.discord_roles (
  id text primary key check (id ~ '^[0-9]{15,21}$'),
  name text not null,
  color text,
  position int not null default 0
);

alter table public.ranks add constraint ranks_discord_role_fk
  foreign key (discord_role_id) references public.discord_roles (id) on delete set null;

alter table public.players
  add column discord_nick text,
  add column discord_avatar_url text,
  add column in_discord boolean;

-- Доступ, который человек выставил руками, синхронизация не трогает
alter table public.profiles add column manual boolean not null default false;
update public.profiles set manual = true where access <> 'pending';

alter table public.settings
  add column discord_guild_id text check (discord_guild_id ~ '^[0-9]{15,21}$'),
  add column discord_guild_name text,
  add column discord_synced_at timestamptz,
  add column discord_error text,
  add column auto_access boolean not null default false;

-- Сменили привязку: старые данные Discord больше не относятся к игроку
create function private.reset_discord() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.discord_nick := null;
  new.discord_avatar_url := null;
  new.in_discord := null;
  return new;
end $$;

create trigger reset_discord
  before update of discord_id on public.players
  for each row when (old.discord_id is distinct from new.discord_id)
  execute function private.reset_discord();

create or replace function public.set_access(target uuid, new_access public.site_access) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_access public.site_access;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  if target = (select auth.uid()) then
    raise exception 'Свой доступ изменить нельзя' using errcode = '42501';
  end if;
  select access into old_access from public.profiles where id = target for update;
  if not found then
    raise exception 'Человек не найден';
  end if;
  if old_access = 'owner' or new_access = 'owner' then
    raise exception 'Роль владельца на сайте не передаётся' using errcode = '42501';
  end if;
  if not private.is_owner() and (old_access = 'admin' or new_access = 'admin') then
    raise exception 'Админов назначает только владелец' using errcode = '42501';
  end if;
  update public.profiles set access = new_access, manual = true where id = target;
end $$;

-- Ограничитель частоты и пропуск для запуска по расписанию
create table private.discord_state (
  id boolean primary key default true check (id),
  last_run timestamptz not null default 'epoch',
  cron_token text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into private.discord_state default values;

create function public.discord_claim(min_seconds int) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.discord_state set last_run = now()
  where id and last_run < now() - make_interval(secs => min_seconds);
  return found;
end $$;

create function public.discord_cron_ok(token text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.discord_state where cron_token = token) $$;

-- members: только те, кто привязан к игрокам или входил на сайт.
-- Кого в списке нет, тот на сервере Discord не состоит.
create function public.discord_apply(guild_name text, roles jsonb, members jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.discord_roles as d (id, name, color, position)
  select r.id, r.name, r.color, r.position
  from jsonb_to_recordset(roles) as r(id text, name text, color text, position int)
  on conflict (id) do update set name = excluded.name, color = excluded.color, position = excluded.position
    where (d.name, d.color, d.position) is distinct from (excluded.name, excluded.color, excluded.position);
  delete from public.discord_roles d
  where not exists (select 1 from jsonb_array_elements(roles) r where r ->> 'id' = d.id);

  with m as (
    select * from jsonb_to_recordset(members) as x(id text, nick text, avatar text, roles jsonb)
  ), found as (
    select p.id, p.rank_id, p.rank_locked, m.id is not null as here, m.nick, m.avatar,
      (select r.id from public.ranks r
        where r.discord_role_id is not null and m.roles ? r.discord_role_id
        order by r.sort, r.id limit 1) as role_rank,
      exists (select 1 from public.ranks r where r.id = p.rank_id and r.discord_role_id is not null) as rank_from_discord
    from public.players p left join m on m.id = p.discord_id
    where p.discord_id is not null
  ), next as (
    select id, here, nick, avatar,
      case when rank_locked then rank_id
        when role_rank is not null then role_rank
        when rank_from_discord then null
        else rank_id end as rank_id
    from found
  )
  update public.players p set
    in_discord = n.here,
    discord_nick = coalesce(n.nick, p.discord_nick),
    discord_avatar_url = case when n.here then n.avatar else p.discord_avatar_url end,
    rank_id = n.rank_id
  from next n
  where p.id = n.id
    and (p.in_discord, p.discord_nick, p.discord_avatar_url, p.rank_id) is distinct from
      (n.here, coalesce(n.nick, p.discord_nick), case when n.here then n.avatar else p.discord_avatar_url end, n.rank_id);

  if (select auto_access from public.settings)
    and exists (select 1 from public.ranks where discord_role_id is not null) then
    with allowed as (
      select x.id from jsonb_to_recordset(members) as x(id text, roles jsonb)
      where exists (select 1 from public.ranks r where r.discord_role_id is not null and x.roles ? r.discord_role_id)
    )
    update public.profiles p
    set access = case when p.discord_id in (select id from allowed) then 'viewer' else 'pending' end::public.site_access
    where not p.manual and p.access in ('pending', 'viewer')
      and p.access <> case when p.discord_id in (select id from allowed) then 'viewer' else 'pending' end::public.site_access;
  end if;

  update public.settings s set discord_guild_name = discord_apply.guild_name, discord_synced_at = now(), discord_error = null where s.id;
end $$;

revoke execute on function private.reset_discord() from public, anon, authenticated;
revoke execute on function public.discord_claim(int), public.discord_cron_ok(text), public.discord_apply(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.discord_claim(int), public.discord_cron_ok(text), public.discord_apply(text, jsonb, jsonb) to service_role;

revoke all on public.discord_roles from anon, authenticated;
grant select on public.discord_roles to authenticated;
grant select, insert, update, delete on public.discord_roles to service_role;
grant update (auto_access) on public.settings to authenticated;
alter table public.discord_roles enable row level security;
create policy "читают админы" on public.discord_roles for select to authenticated using ((select private.is_admin()));
alter publication supabase_realtime add table public.discord_roles;

-- Раз в 5 минут, даже если сайт никто не открыл
select cron.schedule('spqr-discord-sync', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/discord',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"sync"}'::jsonb,
    timeout_milliseconds := 20000
  )
$cron$);
