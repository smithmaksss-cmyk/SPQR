-- Статистика сайта: какие разделы и действия используют.
-- За день клики копятся в очереди под случайным кодом вместо имени, ночью в базу переезжают только общие числа, очередь и коды стираются

create table private.usage_queue (day date not null, part text not null, who text not null, clicks int not null, primary key (day, part, who));
create table private.usage_salt (day date primary key, salt text not null default encode(extensions.gen_random_bytes(24), 'hex'));
create table private.usage_days (day date not null, part text not null, clicks int not null, people int not null, primary key (day, part));
alter table private.usage_queue enable row level security;
alter table private.usage_salt enable row level security;
alter table private.usage_days enable row level security;

create function private.usage_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/Moscow')::date $$;
revoke all on function private.usage_today() from public;

-- Страница присылает пачку раз в минуту: {"hq/plan": 3, "raid/main": 1}
create function public.usage_push(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); d date := private.usage_today(); code text; r record;
begin
  if me is null or jsonb_typeof(p) is distinct from 'object' or length(p::text) > 3000 then return; end if;
  if not exists (select 1 from public.profiles where id = me and agreed_version is not null) then return; end if;
  insert into private.usage_salt (day) values (d) on conflict do nothing;
  code := left(encode(extensions.digest(me::text || (select salt from private.usage_salt where day = d), 'sha256'), 'hex'), 20);
  for r in select key as part, least(value::int, 200) as n from jsonb_each_text(p)
      where key ~ '^(home|hq|chronicle|discord|chat|wipe|players|youtube|meets|telegram|settings|raid|genes|recycle|cams|enemies|auth|tickets|me|apply|act|dev)/[a-z]{2,14}$' and value ~ '^[1-9][0-9]{0,3}$' limit 40 loop
    -- Больше разных отметок за день у человека не бывает, лишнее не принимаем
    if (select count(*) from private.usage_queue q where q.day = d and q.who = code) >= 150
      and not exists (select 1 from private.usage_queue q where q.day = d and q.who = code and q.part = r.part) then continue; end if;
    insert into private.usage_queue as q (day, part, who, clicks) values (d, r.part, code, r.n)
      on conflict (day, part, who) do update set clicks = least(q.clicks + excluded.clicks, 5000);
  end loop;
end $$;
revoke all on function public.usage_push(jsonb) from public, anon;
grant execute on function public.usage_push(jsonb) to authenticated;

-- Итоги: отдельно по вкладке («hq/plan») и по всему разделу («hq»), чтобы человек, открывший две вкладки, считался один раз
create function private.usage_sums(p_from date, p_to date) returns table (day date, part text, clicks int, people int)
  language sql stable set search_path = '' as $$
  select q.day, x.part, sum(q.clicks)::int, count(distinct q.who)::int
  from private.usage_queue q cross join lateral (values (q.part), (split_part(q.part, '/', 1))) x (part)
  where q.day between p_from and p_to group by 1, 2 $$;
revoke all on function private.usage_sums(date, date) from public;

create function private.usage_roll() returns void
  language plpgsql security definer set search_path = '' as $$
declare d date := private.usage_today();
begin
  insert into private.usage_days (day, part, clicks, people) select s.day, s.part, s.clicks, s.people from private.usage_sums('2000-01-01', d - 1) s
    on conflict (day, part) do update set clicks = excluded.clicks, people = excluded.people;
  delete from private.usage_queue where day < d;
  delete from private.usage_salt where day < d;
  delete from private.usage_days where day < d - 400;
end $$;
revoke all on function private.usage_roll() from public, anon, authenticated;
-- 00:05 по Москве
select cron.schedule('spqr-usage', '5 21 * * *', $cron$ select private.usage_roll() $cron$);

create function public.usage_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare d date := private.usage_today();
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return jsonb_build_object('today', d,
    'since', least((select min(u.day) from private.usage_days u), (select min(q.day) from private.usage_queue q)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_array(t.day, t.part, t.clicks, t.people) order by t.day), '[]') from (
      select u.day, u.part, u.clicks, u.people from private.usage_days u where u.day > d - 90 and u.day < d
      union all select s.day, s.part, s.clicks, s.people from private.usage_sums(d, d) s) t));
end $$;
revoke all on function public.usage_board() from public, anon;
grant execute on function public.usage_board() to authenticated;
