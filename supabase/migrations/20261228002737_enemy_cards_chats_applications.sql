/* 1. Удаление вайпа. Прошлый исчезает из истории. Если удаляют текущий, прошлый снова становится текущим */
create function public.delete_wipe(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  t public.wipes; prev public.wipes;
begin
  if not private.is_owner() then
    raise exception 'Удалять вайпы может только владелец' using errcode = '42501';
  end if;
  perform 1 from public.wipes for update;
  select * into t from public.wipes where id = p_id;
  if not found then
    raise exception 'Такого вайпа уже нет';
  end if;
  if t.ended_at is null then
    select * into prev from public.wipes where id <> p_id order by started_at desc limit 1;
    if not found then
      raise exception 'Единственный вайп удалить нельзя';
    end if;
    -- Счёт прошлого вайпа продолжается: его начало остаётся, последние значения берём из удаляемого
    insert into public.wipe_stats as s (wipe_id, player_id, base, last, since)
    select prev.id, c.player_id, c.base, c.last, c.since from public.wipe_stats c where c.wipe_id = p_id
    on conflict (wipe_id, player_id) do update set
      last = s.last || excluded.last,
      base = case when not s.base ? 'rust_minutes' and excluded.base ? 'rust_minutes'
        then s.base || jsonb_build_object('rust_minutes', excluded.base -> 'rust_minutes') else s.base end,
      updated_at = now();
    delete from public.wipes where id = p_id;
    update public.wipes set ended_at = null where id = prev.id;
    update public.settings set wipe_started_at = prev.started_at where id;
  else
    delete from public.wipes where id = p_id;
  end if;
end $$;

/* 2. Враги народа: обязателен только ник, остальное по желанию. Дополнительные аккаунты того же человека */
create function private.accounts_ok(a jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare x jsonb;
begin
  if a is null or jsonb_typeof(a) <> 'array' or jsonb_array_length(a) > 20 then return false; end if;
  for x in select * from jsonb_array_elements(a) loop
    if jsonb_typeof(x) <> 'object' or (x - 'steam_id' - 'bm_id') <> '{}'::jsonb
      or coalesce(x ->> 'steam_id', x ->> 'bm_id') is null
      or coalesce(x ->> 'steam_id', '76561190000000000') !~ '^7656119[0-9]{10}$'
      or coalesce(x ->> 'bm_id', '1') !~ '^[0-9]{1,15}$' then return false; end if;
  end loop;
  return true;
end $$;
alter table public.blacklist
  drop constraint blacklist_check,
  drop constraint blacklist_reason_check,
  add constraint blacklist_reason_check check (char_length(reason) <= 10000),
  add column bm_id text check (bm_id ~ '^[0-9]{1,15}$'),
  add column accounts jsonb not null default '[]' check (private.accounts_ok(accounts));

create or replace function private.is_banned(steam text, discord text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.blacklist b where b.steam_id = steam or b.discord_id = discord
    or (steam is not null and b.accounts @> jsonb_build_array(jsonb_build_object('steam_id', steam))))
$$;
drop trigger recompute_blacklist on public.blacklist;
create trigger recompute_blacklist after insert or delete or update of steam_id, discord_id, accounts on public.blacklist
  for each statement execute function private.recompute_after();

create function public.enemy_save(p_id uuid, p_name text, p_steam text, p_bm text, p_accounts jsonb, p_notes text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  old public.blacklist; pl public.players; m public.discord_members;
  s text := nullif(btrim(p_steam), ''); bm text := nullif(btrim(p_bm), ''); d text;
  ids text[]; other text; made uuid;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  if nullif(btrim(p_name), '') is null then
    raise exception 'Впиши ник';
  end if;
  if not private.accounts_ok(p_accounts) then
    raise exception 'Проверь дополнительные аккаунты';
  end if;
  ids := array_remove(array_append(array(select x ->> 'steam_id' from jsonb_array_elements(p_accounts) x), s), null);
  if (select count(distinct x) from unnest(ids) x) <> coalesce(array_length(ids, 1), 0) then
    raise exception 'Один и тот же Steam указан дважды';
  end if;
  if p_id is not null then
    select * into old from public.blacklist where id = p_id for update;
    if not found then raise exception 'Этой записи уже нет'; end if;
  end if;
  select b.name into other from public.blacklist b where b.id is distinct from p_id
    and (b.steam_id = any (ids) or exists (select 1 from jsonb_array_elements(b.accounts) x where x ->> 'steam_id' = any (ids))) limit 1;
  if other is not null then
    raise exception 'Этот Steam уже записан у врага «%»', other;
  end if;
  -- Discord берём сами, если человек был в базе игроков
  select * into pl from public.players where steam_id = any (ids) order by (steam_id = s) desc nulls last, created_at limit 1;
  d := coalesce(old.discord_id, pl.discord_id, (select discord_id from public.profiles where steam_id = any (ids) and discord_id is not null limit 1));
  if d is not null and exists (select 1 from public.blacklist b where b.discord_id = d and b.id is distinct from p_id) then d := old.discord_id; end if;
  if exists (select 1 from public.profiles p where (p.steam_id = any (ids) or p.discord_id = d)
      and (p.id = (select auth.uid()) or p.access = 'owner' or (p.access = 'admin' and not private.is_owner()))) then
    raise exception 'Этого человека объявить врагом нельзя' using errcode = '42501';
  end if;
  select * into m from public.discord_members where id = d;

  if p_id is null then
    insert into public.blacklist (steam_id, discord_id, bm_id, accounts, name, steam_name, discord_name, avatar_url, reason, banned_by)
    values (s, d, bm, p_accounts, btrim(p_name), pl.nickname, coalesce(m.nick, pl.discord_nick), coalesce(pl.avatar_url, m.avatar_url),
      coalesce(btrim(p_notes), ''), (select display_name from public.profiles where id = (select auth.uid())))
    returning id into made;
  else
    update public.blacklist set steam_id = s, discord_id = d, bm_id = bm, accounts = p_accounts, name = btrim(p_name), reason = coalesce(btrim(p_notes), ''),
      steam_name = coalesce(pl.nickname, case when old.steam_id is not distinct from s then old.steam_name end),
      discord_name = coalesce(m.nick, pl.discord_nick, old.discord_name),
      avatar_url = coalesce(pl.avatar_url, case when old.steam_id is not distinct from s then old.avatar_url end, m.avatar_url)
    where id = p_id returning id into made;
  end if;
  delete from public.players where steam_id = any (ids);
  return made;
end $$;

/* 3. Чаты Discord. Здесь только настройка: какой канал кому показывать. Сообщения в базе не хранятся */
create table public.chats (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null unique check (channel_id ~ '^[0-9]{15,21}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  role_ids text[] not null default '{}' check (cardinality(role_ids) <= 20),
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.chats enable row level security;
revoke all on public.chats from anon, authenticated;
grant select, insert, update, delete on public.chats to authenticated;
grant select on public.chats to service_role;
create policy "только владелец" on public.chats for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));

/* 4. Заявки на вступление. Читает только владелец: внутри личные данные */
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'accepted', 'declined')),
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  steam_id text not null check (steam_id ~ '^7656119[0-9]{10}$'),
  profile_id uuid references public.profiles (id) on delete set null
);
create index applications_profile_idx on public.applications (profile_id);
alter table public.applications enable row level security;
revoke all on public.applications from anon, authenticated;
grant select, delete on public.applications to authenticated;
create policy "читает владелец" on public.applications for select to authenticated using ((select private.is_owner()));
create policy "удаляет владелец" on public.applications for delete to authenticated using ((select private.is_owner()));
alter publication supabase_realtime add table public.applications, public.chats;

-- Адреса хранятся хешем и не дольше суток, только чтобы ограничить поток заявок
create table private.apply_log (who text not null, at timestamptz not null default now());
create table private.apply_salt (id boolean primary key default true check (id), salt text not null default encode(extensions.gen_random_bytes(16), 'hex'));
insert into private.apply_salt default values;

create function public.send_application(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  k text; v text; clean jsonb := '{}'; h jsonb; sender text; s text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Заполни анкету'; end if;
  if p -> 'agree' is distinct from 'true'::jsonb then raise exception 'Нужно принять все соглашения'; end if;
  foreach k in array array['full_name', 'invited', 'phone', 'age', 'hours', 'servers', 'clans', 'loot', 'daily', 'nick', 'zone', 'steam_url'] loop
    v := btrim(coalesce(p ->> k, ''));
    if v = '' then raise exception 'Ответь на все вопросы'; end if;
    if char_length(v) > 600 then raise exception 'Один из ответов слишком длинный'; end if;
    clean := clean || jsonb_build_object(k, v);
  end loop;
  if clean ->> 'age' !~ '^[0-9]{1,2}$' then raise exception 'Возраст впиши числом'; end if;
  s := btrim(coalesce(p ->> 'steam_id', ''));
  if s !~ '^7656119[0-9]{10}$' then raise exception 'Steam ID: 17 цифр, начинается с 7656119'; end if;
  if clean ->> 'steam_url' !~* '^https://steamcommunity\.com/(id|profiles)/[a-z0-9_-]{2,64}/?$' then raise exception 'Нужна ссылка на профиль Steam'; end if;

  h := nullif(current_setting('request.headers', true), '')::jsonb;
  sender := encode(extensions.digest(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-forwarded-for', 'none') || (select salt from private.apply_salt), 'sha256'), 'hex');
  perform pg_advisory_xact_lock(7421);
  delete from private.apply_log where at < now() - interval '1 day';
  if (select count(*) from private.apply_log l where l.who = sender) >= 3 or (select count(*) from private.apply_log) >= 100 then
    raise exception 'Слишком много заявок за сутки. Попробуй завтра';
  end if;
  if exists (select 1 from public.applications a where a.steam_id = s and a.status = 'new') then
    raise exception 'Заявка с этим Steam уже ждёт ответа';
  end if;
  insert into private.apply_log (who) values (sender);
  insert into public.applications (answers, steam_id, profile_id)
  values (clean, s, (select id from public.profiles where id = (select auth.uid())));
end $$;

create function public.decide_application(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare a public.applications;
begin
  if not private.is_owner() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  update public.applications set status = p_status where id = p_id returning * into a;
  if not found then raise exception 'Этой заявки уже нет'; end if;
  if p_status = 'accepted' then
    if private.is_banned(a.steam_id, (select discord_id from public.profiles where id = a.profile_id)) then
      raise exception 'Этот человек в списке врагов народа';
    end if;
    insert into public.players (steam_id, side) values (a.steam_id, 'clan') on conflict (steam_id) do update set side = 'clan';
  end if;
end $$;

revoke execute on function public.delete_wipe(uuid), public.enemy_save(uuid, text, text, text, jsonb, text),
  public.send_application(jsonb), public.decide_application(uuid, text), private.accounts_ok(jsonb) from public, anon, authenticated;
grant execute on function public.delete_wipe(uuid), public.enemy_save(uuid, text, text, text, jsonb, text),
  public.decide_application(uuid, text) to authenticated;
grant execute on function public.send_application(jsonb) to anon, authenticated;
-- Проверка таблицы вызывает функцию от имени того, кто пишет
grant usage on schema private to authenticated;
grant execute on function private.accounts_ok(jsonb) to authenticated;
