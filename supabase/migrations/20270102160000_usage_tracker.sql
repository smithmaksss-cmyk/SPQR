-- Статистика: вкладка «Трекер» и нажатия внутри самого трекера. Его отметки хранятся рядом, с приставкой «t.»
create function private.usage_take(p_me uuid, p_records jsonb, p_site text) returns integer language plpgsql security definer set search_path = '' as $$
declare
  n int := 0; r jsonb; e jsonb; t timestamptz; had int;
  midnight timestamptz := private.usage_today()::timestamp at time zone 'Europe/Moscow';
begin
  if p_me is null or jsonb_typeof(p_records) is distinct from 'array' or length(p_records::text) > 40000 then return 0; end if;
  -- Владельца и админов нет: они ходят по сайту по работе. Исключённых и тех, кто не принял согласие с этим пунктом, тоже не записываем
  if not exists (select 1 from public.profiles x where x.id = p_me and x.agreed_version >= '2026-12-31' and coalesce(x.held, x.access) not in ('admin', 'owner') and not private.is_banned(x.steam_id, x.discord_id)) then return 0; end if;
  select count(*) into had from private.events where topic = 'site.usage.v1' and key = p_me::text and at >= midnight;
  for r in select x from jsonb_array_elements(p_records) x limit 150 loop
    exit when had + n >= 3000;
    e := r -> 'value';
    if coalesce(e ->> 'v', '') <> '1' or coalesce(e ->> 'id', '') !~ '^[0-9a-f-]{36}$' or not coalesce(case e ->> 'type'
        when 'page_view' then e ->> 'name' ~ case p_site when 'tracker' then '^(players|player|squads|squad|search|events|servers|server|alerts|settings)/(main|all|top)$'
          else '^(home|hq|chronicle|discord|chat|wipe|players|youtube|meets|telegram|settings|raid|genes|recycle|cams|enemies|base|auth|tickets|me|apply|support|tracker)/[a-z]{2,14}$' end
        when 'action' then e ->> 'name' ~ '^[a-z]{2,14}$' when 'visit' then e ->> 'name' in ('phone', 'desk') end, false) then continue; end if;
    -- Часам на чужом компьютере не верим: время не раньше десяти минут назад, не из будущего и не из уже закрытых суток
    begin t := (e ->> 'at')::timestamptz; exception when others then t := now(); end;
    t := least(greatest(coalesce(t, now()), now() - interval '10 minutes', midnight), now());
    insert into private.events (topic, key, value, at) values ('site.usage.v1', p_me::text, jsonb_strip_nulls(jsonb_build_object('id', e ->> 'id', 'v', 1, 'type', e ->> 'type', 'name', e ->> 'name', 'at', t, 'site', nullif(p_site, 'site'))), t)
      on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function private.usage_take(uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.events_push(p_topic text, p_records jsonb) returns integer language sql security definer set search_path = ''
as $$ select case when p_topic = 'site.usage.v1' then private.usage_take((select auth.uid()), p_records, 'site') else 0 end $$;

-- Пачку из трекера приносит бот: кто это, трекер узнал при входе через SPQR
create function public.tracker_usage(p_discord text, p_records jsonb) returns integer language sql security definer set search_path = ''
as $$ select private.usage_take((select p.id from public.profiles p where p.discord_id = p_discord limit 1), p_records, 'tracker') $$;
revoke all on function public.tracker_usage(text, jsonb) from public, anon, authenticated;
grant execute on function public.tracker_usage(text, jsonb) to service_role;

create or replace function private.usage_marks(p_from date, p_to date) returns table (day date, who uuid, part text, clicks integer, last_at timestamptz)
language sql stable set search_path = '' as $$
  select (e.at at time zone 'Europe/Moscow')::date, x.id, case when e.value ->> 'site' = 'tracker' then 't.' else '' end || case e.value ->> 'type' when 'action' then 'act/' when 'visit' then 'dev/' else '' end || (e.value ->> 'name'), count(*)::int, max(e.at)
  from private.events e join public.profiles x on x.id::text = e.key
  where e.topic = 'site.usage.v1' and (e.at at time zone 'Europe/Moscow')::date between p_from and p_to group by 1, 2, 3 $$;

-- p_site: site или tracker. Приставку снимаем, дальше обе статистики устроены одинаково
create function public.usage_board(p_site text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d date := private.usage_today(); tr boolean := p_site = 'tracker';
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return jsonb_build_object('today', d,
    'since', least((select min(u.day) from private.usage_days u where starts_with(u.part, 't.') = tr), (select min(m.day) from private.usage_marks(d, d) m where starts_with(m.part, 't.') = tr)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_array(t.day, case when tr then substr(t.part, 3) else t.part end, t.clicks, t.people) order by t.day), '[]') from (
      select u.day, u.part, u.clicks, u.people from private.usage_days u where u.day > d - 90 and u.day < d
      union all select s.day, s.part, s.clicks, s.people from private.usage_sums(d, d) s) t where starts_with(t.part, 't.') = tr));
end $$;
create function public.usage_people(p_days integer, p_site text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d date := private.usage_today(); tr boolean := p_site = 'tracker';
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (
    with both_sites as (
      select u.day, u.who, u.part, u.clicks, u.last_at from private.usage_people u where u.day > d - least(greatest(p_days, 1), 90) and u.day < d
      union all select m.day, m.who, m.part, m.clicks, m.last_at from private.usage_marks(d, d) m),
    raw as (select b.day, b.who, case when tr then substr(b.part, 3) else b.part end as part, b.clicks, b.last_at from both_sites b where starts_with(b.part, 't.') = tr),
    parts as (select r.who, r.part, sum(r.clicks) as n from raw r group by 1, 2),
    days as (select r.who, r.day, sum(r.clicks) filter (where r.part !~ '^(act|dev)/') as n from raw r group by 1, 2)
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(m.nick, x.display_name), 'avatar', coalesce(m.avatar_url, x.avatar_url),
        'last', (select max(r.last_at) from raw r where r.who = x.id),
        'parts', (select jsonb_object_agg(t.part, t.n) from parts t where t.who = x.id),
        'days', (select jsonb_object_agg(t.day, coalesce(t.n, 0)) from days t where t.who = x.id))), '[]')
    from public.profiles x left join public.discord_members m on m.id = x.discord_id where x.id in (select r.who from raw r));
end $$;
revoke all on function public.usage_board(text), public.usage_people(integer, text) from public, anon;
grant execute on function public.usage_board(text), public.usage_people(integer, text) to authenticated, service_role;

-- Страницы, открытые до обновления, ещё спрашивают по-старому
create or replace function public.usage_board() returns jsonb language sql stable security definer set search_path = '' as $$ select public.usage_board('site') $$;
create or replace function public.usage_people(p_days integer) returns jsonb language sql stable security definer set search_path = '' as $$ select public.usage_people(p_days, 'site') $$;
