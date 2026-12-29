-- События сайта в формате Kafka: топик, ключ, сообщение, порядковый номер. Описание формата: docs/events.md
-- Сейчас журнал лежит в базе. Захотим настоящую Kafka: поменяются отправка и чтение, формат и всё после него останутся
create table private.events (
  "offset" bigint generated always as identity primary key,
  topic text not null,
  key text not null,
  value jsonb not null,
  at timestamptz not null default now()
);
alter table private.events enable row level security;
create index events_key on private.events (topic, key, at);
-- Повторная отправка той же пачки ничего не удвоит
create unique index events_once on private.events (topic, (value ->> 'id'));

-- Итоги по людям. По именам хранятся 90 дней, общие числа в usage_days дольше
create table private.usage_people (day date not null, who uuid not null references public.profiles (id) on delete cascade, part text not null, clicks int not null, last_at timestamptz not null, primary key (day, who, part));
alter table private.usage_people enable row level security;
create index usage_people_who on private.usage_people (who);

-- Отправка. Тело как у Kafka REST Proxy: топик и records: [{"value": {...}}]. Ключ ставит база, подделать его нельзя
create function public.events_push(p_topic text, p_records jsonb) returns int
  language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); n int := 0; r jsonb; e jsonb; t timestamptz; had int;
  midnight timestamptz := private.usage_today()::timestamp at time zone 'Europe/Moscow';
begin
  if me is null or p_topic is distinct from 'site.usage.v1' or jsonb_typeof(p_records) is distinct from 'array' or length(p_records::text) > 40000 then return 0; end if;
  -- Владельца и админов нет: они ходят по сайту по работе. Исключённых и тех, кто не принял согласие с этим пунктом, тоже не записываем
  if not exists (select 1 from public.profiles x where x.id = me and x.agreed_version >= '2026-12-31' and coalesce(x.held, x.access) not in ('admin', 'owner') and not private.is_banned(x.steam_id, x.discord_id)) then return 0; end if;
  select count(*) into had from private.events where topic = p_topic and key = me::text and at >= midnight;
  for r in select x from jsonb_array_elements(p_records) x limit 150 loop
    exit when had + n >= 3000;
    e := r -> 'value';
    if coalesce(e ->> 'v', '') <> '1' or coalesce(e ->> 'id', '') !~ '^[0-9a-f-]{36}$' or not coalesce(case e ->> 'type'
        when 'page_view' then e ->> 'name' ~ '^(home|hq|chronicle|discord|chat|wipe|players|youtube|meets|telegram|settings|raid|genes|recycle|cams|enemies|auth|tickets|me|apply)/[a-z]{2,14}$'
        when 'action' then e ->> 'name' ~ '^[a-z]{2,14}$' when 'visit' then e ->> 'name' in ('phone', 'desk') end, false) then continue; end if;
    -- Часам на чужом компьютере не верим: время не раньше десяти минут назад, не из будущего и не из уже закрытых суток
    begin t := (e ->> 'at')::timestamptz; exception when others then t := now(); end;
    t := least(greatest(coalesce(t, now()), now() - interval '10 minutes', midnight), now());
    insert into private.events (topic, key, value, at) values (p_topic, me::text, jsonb_build_object('id', e ->> 'id', 'v', 1, 'type', e ->> 'type', 'name', e ->> 'name', 'at', t), t)
      on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.events_push(text, jsonb) from public, anon;
grant execute on function public.events_push(text, jsonb) to authenticated;

-- Чтение топика: события одного человека за день, сложенные по отметкам «раздел/вкладка», act/… и dev/…
create function private.usage_marks(p_from date, p_to date) returns table (day date, who uuid, part text, clicks int, last_at timestamptz)
  language sql stable set search_path = '' as $$
  select (e.at at time zone 'Europe/Moscow')::date, x.id, case e.value ->> 'type' when 'action' then 'act/' when 'visit' then 'dev/' else '' end || (e.value ->> 'name'), count(*)::int, max(e.at)
  from private.events e join public.profiles x on x.id::text = e.key
  where e.topic = 'site.usage.v1' and (e.at at time zone 'Europe/Moscow')::date between p_from and p_to group by 1, 2, 3 $$;
revoke all on function private.usage_marks(date, date) from public;

create or replace function private.usage_sums(p_from date, p_to date) returns table (day date, part text, clicks int, people int)
  language sql stable set search_path = '' as $$
  select q.day, x.part, sum(q.clicks)::int, count(distinct q.who)::int
  from private.usage_marks(p_from, p_to) q cross join lateral (values (q.part), (split_part(q.part, '/', 1))) x (part) group by 1, 2 $$;

-- Раз в сутки: журнал прошедших дней переезжает в таблицы итогов и стирается
create or replace function private.usage_roll() returns void
  language plpgsql security definer set search_path = '' as $$
declare d date := private.usage_today();
begin
  insert into private.usage_days (day, part, clicks, people) select s.day, s.part, s.clicks, s.people from private.usage_sums('2000-01-01', d - 1) s
    on conflict (day, part) do update set clicks = excluded.clicks, people = excluded.people;
  insert into private.usage_people (day, who, part, clicks, last_at) select m.day, m.who, m.part, m.clicks, m.last_at from private.usage_marks('2000-01-01', d - 1) m
    on conflict (day, who, part) do update set clicks = excluded.clicks, last_at = excluded.last_at;
  delete from private.events where topic = 'site.usage.v1' and (at at time zone 'Europe/Moscow')::date < d;
  delete from private.usage_people where day <= d - 90;
  delete from private.usage_days where day < d - 400;
end $$;

create or replace function public.usage_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare d date := private.usage_today();
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return jsonb_build_object('today', d,
    'since', least((select min(u.day) from private.usage_days u), (select min(m.day) from private.usage_marks(d, d) m)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_array(t.day, t.part, t.clicks, t.people) order by t.day), '[]') from (
      select u.day, u.part, u.clicks, u.people from private.usage_days u where u.day > d - 90 and u.day < d
      union all select s.day, s.part, s.clicks, s.people from private.usage_sums(d, d) s) t));
end $$;

create function public.usage_people(p_days int) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare d date := private.usage_today();
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (
    with raw as (
      select u.day, u.who, u.part, u.clicks, u.last_at from private.usage_people u where u.day > d - least(greatest(p_days, 1), 90) and u.day < d
      union all select m.day, m.who, m.part, m.clicks, m.last_at from private.usage_marks(d, d) m),
    parts as (select r.who, r.part, sum(r.clicks) as n from raw r group by 1, 2),
    days as (select r.who, r.day, sum(r.clicks) filter (where r.part !~ '^(act|dev)/') as n from raw r group by 1, 2)
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(m.nick, x.display_name), 'avatar', coalesce(m.avatar_url, x.avatar_url),
        'last', (select max(r.last_at) from raw r where r.who = x.id),
        'parts', (select jsonb_object_agg(t.part, t.n) from parts t where t.who = x.id),
        'days', (select jsonb_object_agg(t.day, coalesce(t.n, 0)) from days t where t.who = x.id))), '[]')
    from public.profiles x left join public.discord_members m on m.id = x.discord_id where x.id in (select r.who from raw r));
end $$;
revoke all on function public.usage_people(int) from public, anon;
grant execute on function public.usage_people(int) to authenticated;

-- Отозвал согласие: стираем всё, что записано на его имя. Общие числа остаются, по ним человека не узнать
create function private.usage_forget() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from private.usage_people where who = new.id;
  delete from private.events where key = new.id::text;
  return new;
end $$;
revoke all on function private.usage_forget() from public;
create trigger usage_forget after update of agreed_version on public.profiles for each row
  when (old.agreed_version is not null and new.agreed_version is null) execute function private.usage_forget();
