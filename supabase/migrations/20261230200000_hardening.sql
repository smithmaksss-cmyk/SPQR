-- Проверка безопасности: кто какие картинки видит, пределы для частых действий, снимок базы на случай ошибки

-- Раньше любой гражданин и резерв могли получить список всех картинок хранилища, в том числе из рассылок и планов Штаба.
-- Теперь каждая картинка открыта только там, где её показывает сайт
create function private.picture_open(p_name text) returns boolean
  language plpgsql stable security definer set search_path = '' as $$
declare a public.site_access := private.my_access(); inside boolean;
begin
  if a in ('admin', 'owner') then return true; end if;
  inside := coalesce(a = 'viewer', false);
  if not inside and not private.is_reserve() then return false; end if;
  if split_part(p_name, '/', 1) = (select auth.uid())::text then return true; end if;
  if exists (select 1 from public.chronicle c where p_name = any (c.pictures)) or exists (select 1 from public.chronicle_comments c where p_name = any (c.pictures)) then return true; end if;
  return inside and exists (select 1 from private.plans p where p.gone_at is null and p.picture ->> 'path' = p_name);
end $$;
revoke all on function private.picture_open(text) from public;
grant execute on function private.picture_open(text) to authenticated;
alter policy "картинки: видят участники" on storage.objects using (bucket_id = 'pictures' and private.picture_open(name));
alter policy "картинки: видит резерв" on storage.objects using (bucket_id = 'pictures' and private.picture_open(name));

-- В записи и комментарии можно прикладывать только свои картинки: чужую закрытую так не открыть
create function private.own_pictures() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or cardinality(new.pictures) = 0 then return new; end if;
  if exists (select 1 from unnest(new.pictures) x where split_part(x, '/', 1) <> (select auth.uid())::text
      and (tg_op = 'INSERT' or not x = any (old.pictures))) then raise exception 'Прикладывать можно только свои картинки'; end if;
  return new;
end $$;
revoke all on function private.own_pictures() from public;
create trigger own_pictures before insert or update of pictures on public.chronicle for each row execute function private.own_pictures();
create trigger own_pictures before insert on public.chronicle_comments for each row execute function private.own_pictures();

-- Тикеты: не больше 15 новых за сутки от одного человека, иначе их можно открывать и закрывать без конца
create or replace function public.ticket_open(p_kind text, p_subject text, p_body text) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid())) then raise exception 'Профиль не найден'; end if;
  if (select count(*) from public.tickets where profile_id = (select auth.uid()) and status <> 'closed') >= 5 then
    raise exception 'У тебя уже пять открытых тикетов. Дождись ответа или закрой лишние';
  end if;
  if (select count(*) from public.tickets where profile_id = (select auth.uid()) and created_at > now() - interval '1 day') >= 15 then
    raise exception 'За сутки можно создать не больше 15 тикетов. Продолжи в уже открытом';
  end if;
  insert into public.tickets (profile_id, kind, subject) values ((select auth.uid()), p_kind, btrim(p_subject)) returning id into made;
  perform private.ticket_say(made, p_body, false);
  return made;
end $$;

-- Согласие: редакция идёт только вперёд. Иначе перебором дат можно забить журнал согласий
create or replace function public.accept_terms(p_version text) returns timestamptz
  language plpgsql security definer set search_path = '' as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception 'Профиль не найден'; end if;
  if p_version is null or p_version !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or p_version > to_char(now() + interval '2 days', 'YYYY-MM-DD') then raise exception 'Неверный запрос'; end if;
  if me.agreed_version >= p_version then return me.agreed_at; end if;
  if (select count(*) from private.consents c where c.profile_id = me.id and c.version = p_version) >= 5 then raise exception 'Слишком много попыток'; end if;
  update public.profiles set agreed_at = now(), agreed_version = p_version where id = me.id;
  insert into private.consents (profile_id, discord_id, version) values (me.id, me.discord_id, p_version);
  return now();
end $$;

-- Тяжёлые действия: одно и то же не чаще, чем раз в N секунд, сколько бы людей ни нажимали
create table private.slots (key text primary key, at timestamptz not null default now());
alter table private.slots enable row level security;
create function public.slot_take(p_key text, p_seconds int) returns boolean
  language plpgsql security definer set search_path = '' as $$
begin
  delete from private.slots where at < now() - interval '1 day';
  insert into private.slots as s (key) values (left(p_key, 200)) on conflict (key) do update set at = now() where s.at < now() - make_interval(secs => p_seconds);
  return found;
end $$;
revoke all on function public.slot_take(text, int) from public, anon, authenticated;
grant execute on function public.slot_take(text, int) to service_role;

-- Страница сначала спрашивает базу, пора ли обновлять Steam, и лишний раз функцию не запускает
create function public.steam_due() returns boolean
  language sql stable security definer set search_path = '' as $$
  select private.is_member() and exists (select 1 from private.steam_state where last_run < now() - interval '110 seconds') $$;
revoke all on function public.steam_due() from public, anon;
grant execute on function public.steam_due() to authenticated;

-- Ночной снимок клановых данных. Лежит неделю, наружу не отдаётся.
-- Анкет, тикетов, Telegram и паролей из указов в нём нет
create table private.snapshots (day date primary key, at timestamptz not null default now(), data jsonb not null);
alter table private.snapshots enable row level security;
create function private.snapshot_take() returns void
  language plpgsql security definer set search_path = '' as $$
declare t text; d jsonb := '{}'; r jsonb;
begin
  foreach t in array array['public.players', 'public.ranks', 'public.buildings', 'public.authorizations', 'public.wipe_log', 'public.wipes', 'public.wipe_stats', 'public.settings', 'public.site', 'public.news',
    'public.channels', 'public.chats', 'public.clan_links', 'public.chronicle', 'public.chronicle_comments', 'public.blacklist', 'private.plans', 'private.plan_marks', 'private.stock',
    'private.meets', 'private.meet_answers', 'private.meet_came', 'private.hq'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %s x', t) into r;
    d := d || jsonb_build_object(t, r);
  end loop;
  d := d || jsonb_build_object('public.profiles', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'access', p.access, 'manual', p.manual, 'steam_id', p.steam_id, 'discord_id', p.discord_id)), '[]') from public.profiles p),
    'private.orders', (select coalesce(jsonb_agg(to_jsonb(o) - 'passes'), '[]') from private.orders o));
  insert into private.snapshots (day, data) values (current_date, d) on conflict (day) do update set at = now(), data = excluded.data;
  delete from private.snapshots where day < current_date - 7;
end $$;
revoke all on function private.snapshot_take() from public, anon, authenticated;
select cron.schedule('spqr-snapshot', '23 2 * * *', $cron$ select private.snapshot_take() $cron$);
