-- Ручная привязка Telegram админом и личные ссылки. Писать бот по-прежнему может только тому, кто нажал «Старт».
-- quiet: человек сам отключил бота. Пока он снова не нажмёт «Старт», админ включить ему письма не может
alter table private.tg_people add column quiet boolean not null default false;
create table private.tg_passes (
  discord_id text primary key, code text not null unique, expires_at timestamptz not null, by_name text not null
);

create or replace function public.tg_silent(p_tg bigint) returns void
language sql security definer set search_path = ''
as $$ update private.tg_people set started = false, quiet = true where tg_id = p_tg $$;

create or replace function public.tg_start(p_code text, p_tg bigint, p_name text, p_username text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare d text; h text := 'self'; have text; n text; ok boolean;
begin
  insert into private.tg_people (tg_id, name, username) values (p_tg, left(p_name, 130), p_username)
    on conflict (tg_id) do update set name = excluded.name, username = excluded.username, quiet = false;
  if p_code is not null then
    select p.discord_id into d from private.tg_codes c join public.profiles p on p.id = c.profile_id where c.code = p_code and c.expires_at > now() for update of c;
    if d is not null then update private.tg_codes set expires_at = now() where code = p_code;
    else
      -- Личная ссылка, которую человеку передал админ
      update private.tg_passes set expires_at = now() where code = p_code and expires_at > now() returning discord_id into d;
      h := 'invite';
    end if;
    if d is null then return jsonb_build_object('bad_code', true); end if;
    update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false where discord_id = d and tg_id <> p_tg;
    update private.tg_people set discord_id = d, linked_how = h, linked_at = now() where tg_id = p_tg;
  end if;
  update private.tg_people set started = discord_id is not null where tg_id = p_tg returning discord_id, started into have, ok;
  select nick into n from public.discord_members where id = have;
  return jsonb_build_object('nick', n, 'on', ok);
end $$;

-- Карточка участника: какой Telegram привязан
create function public.tg_person(p_discord text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  return (select jsonb_build_object('bot', t.bot_username, 'tg_id', p.tg_id::text, 'name', p.name, 'username', p.username, 'how', p.linked_how, 'started', coalesce(p.started, false), 'quiet', coalesce(p.quiet, false))
    from private.telegram t left join private.tg_people p on p.discord_id = p_discord);
end $$;
create function public.tg_pass(p_discord text) returns text
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); k text := replace(gen_random_uuid()::text, '-', '');
begin
  if (select bot_username from private.telegram) is null then raise exception 'Бот Telegram ещё не подключён'; end if;
  if not exists (select 1 from public.discord_members where id = p_discord and private.clan_tier(roles) is not null) then raise exception 'У этого человека нет роли клана в Discord'; end if;
  insert into private.tg_passes values (p_discord, k, now() + interval '7 days', who)
    on conflict (discord_id) do update set code = excluded.code, expires_at = excluded.expires_at, by_name = excluded.by_name;
  return k;
end $$;

/* ---------- Для самого бота ---------- */
create function public.tg_by_name(p_username text) returns text
language sql stable security definer set search_path = ''
as $$ select tg_id::text from private.tg_people where lower(username) = lower(p_username) limit 1 $$;
-- p_open: бот проверил, что человек уже нажимал «Старт»
create function public.tg_link(p_user uuid, p_tg bigint, p_discord text, p_name text, p_username text, p_open boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare other text; n text; ok boolean;
begin
  if not exists (select 1 from public.profiles where id = p_user and access in ('admin', 'owner')) then return jsonb_build_object('error', 'Нет доступа'); end if;
  select nick into n from public.discord_members where id = p_discord;
  if n is null then return jsonb_build_object('error', 'Такого человека нет на сервере Discord'); end if;
  if exists (select 1 from private.tg_people where discord_id = p_discord and tg_id <> p_tg) then return jsonb_build_object('error', 'К этому человеку уже привязан другой Telegram. Сначала отвяжи его'); end if;
  select coalesce(m.nick, 'другому человеку') into other from private.tg_people p left join public.discord_members m on m.id = p.discord_id where p.tg_id = p_tg and p.discord_id <> p_discord;
  if other is not null then return jsonb_build_object('error', 'Этот Telegram уже привязан: ' || other); end if;
  insert into private.tg_people (tg_id, name, username) values (p_tg, left(coalesce(p_name, ''), 130), p_username)
    on conflict (tg_id) do update set name = excluded.name, username = excluded.username where excluded.name <> '';
  update private.tg_people set discord_id = p_discord, linked_how = case when discord_id = p_discord then linked_how else 'admin' end,
    linked_at = case when discord_id = p_discord then linked_at else now() end, started = p_open and not quiet where tg_id = p_tg returning started into ok;
  return jsonb_build_object('ok', true, 'nick', n, 'started', ok);
end $$;

-- Отозвал согласие: рвём связь и гасим выданную ссылку
create or replace function private.tg_forget() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.tg_people set discord_id = null, linked_how = null, linked_at = null, started = false where discord_id = new.discord_id;
  update private.tg_passes set expires_at = now() where discord_id = new.discord_id;
  return new;
end $$;

revoke execute on function public.tg_person(text), public.tg_pass(text) from public, anon;
grant execute on function public.tg_person(text), public.tg_pass(text) to authenticated;
revoke execute on function public.tg_by_name(text), public.tg_link(uuid, bigint, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.tg_by_name(text), public.tg_link(uuid, bigint, text, text, text, boolean) to service_role;
