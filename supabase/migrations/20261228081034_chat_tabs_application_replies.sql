/* Чат отдельной вкладкой меню и список чатов, открытых текущему человеку по его ролям в Discord */
alter table public.chats add column tab boolean not null default false;
update public.chats set tab = true where channel_id = '1099315924525396128';

create function public.my_chats() returns table (id uuid, name text, tab boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.tab from public.chats c
  join public.profiles p on p.id = (select auth.uid()) and p.access <> 'pending'
  join public.discord_members m on m.id = p.discord_id
  where m.roles && c.role_ids
  order by c.sort, c.created_at
$$;

/* Заявки: подаются после входа через Discord, ответ приходит туда же и виден на сайте */
alter table public.applications
  add column reply text check (char_length(reply) <= 1800),
  add column replied_at timestamptz,
  add column delivery text check (delivery in ('sent', 'closed', 'error'));
grant select, update on public.applications to service_role;

create or replace function public.send_application(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  k text; v text; clean jsonb := '{}'; h jsonb; sender text; s text; me uuid;
begin
  select id into me from public.profiles where id = (select auth.uid()) and discord_id is not null;
  if me is null then raise exception 'Сначала войдите через Discord'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Заполните анкету'; end if;
  if p -> 'agree' is distinct from 'true'::jsonb then raise exception 'Нужно принять все соглашения'; end if;
  foreach k in array array['full_name', 'invited', 'phone', 'age', 'hours', 'servers', 'clans', 'loot', 'daily', 'nick', 'zone', 'steam_url'] loop
    v := btrim(coalesce(p ->> k, ''));
    if v = '' then raise exception 'Ответьте на все вопросы'; end if;
    if char_length(v) > 600 then raise exception 'Один из ответов слишком длинный'; end if;
    clean := clean || jsonb_build_object(k, v);
  end loop;
  if clean ->> 'age' !~ '^[0-9]{1,2}$' then raise exception 'Возраст впишите числом'; end if;
  s := btrim(coalesce(p ->> 'steam_id', ''));
  if s !~ '^7656119[0-9]{10}$' then raise exception 'Steam ID: 17 цифр, начинается с 7656119'; end if;
  if clean ->> 'steam_url' !~* '^https://steamcommunity\.com/(id|profiles)/[a-z0-9_-]{2,64}/?$' then raise exception 'Нужна ссылка на профиль Steam'; end if;

  h := nullif(current_setting('request.headers', true), '')::jsonb;
  sender := encode(extensions.digest(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-forwarded-for', 'none') || (select salt from private.apply_salt), 'sha256'), 'hex');
  perform pg_advisory_xact_lock(7421);
  if exists (select 1 from public.applications a where a.status = 'new' and (a.steam_id = s or a.profile_id = me)) then
    raise exception 'Ваша заявка уже ждёт ответа';
  end if;
  delete from private.apply_log where at < now() - interval '1 day';
  if (select count(*) from private.apply_log l where l.who in (sender, me::text)) >= 3 or (select count(*) from private.apply_log) >= 100 then
    raise exception 'Слишком много заявок за сутки. Попробуйте завтра';
  end if;
  insert into private.apply_log (who) values (sender);
  insert into public.applications (answers, steam_id, profile_id) values (clean, s, me);
end $$;
revoke execute on function public.send_application(jsonb) from anon;

-- Своя последняя заявка: только решение, без ответов анкеты
create function public.my_application() returns table (status text, created_at timestamptz, reply text, replied_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.status, a.created_at, a.reply, a.replied_at from public.applications a
  where a.profile_id = (select auth.uid()) order by a.created_at desc limit 1
$$;

create function public.decide_application(p_id uuid, p_status text, p_reply text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status not in ('accepted', 'declined') then raise exception 'Неизвестное решение'; end if;
  perform public.decide_application(p_id, p_status);
  update public.applications set reply = nullif(btrim(p_reply), ''), replied_at = now(), delivery = null where id = p_id;
end $$;

revoke execute on function public.my_chats(), public.my_application(), public.decide_application(uuid, text, text) from public, anon, authenticated;
grant execute on function public.my_chats(), public.my_application(), public.decide_application(uuid, text, text) to authenticated;
