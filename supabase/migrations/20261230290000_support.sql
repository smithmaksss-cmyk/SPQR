-- Помощь сайту: ссылка на DonationAlerts, цель сбора и записи, кто сколько помог.
-- Деньги принимает DonationAlerts, данных карт у сайта нет. aim: на что собираем, это же слово люди пишут в сообщении
create table private.support (
  id boolean primary key default true check (id), link text, note text, aim text, goal int, by_name text, updated_at timestamptz not null default now()
);
insert into private.support (id, aim, goal) values (true, 'BattleMetrics', 3500);
create table private.gifts (
  id uuid primary key default gen_random_uuid(), da_id bigint unique, discord_id text, name text not null, amount numeric(12, 2) not null check (amount > 0 and amount <= 10000000),
  aim text, day date not null, hidden boolean not null default false, gone boolean not null default false, by_name text, created_at timestamptz not null default now()
);
-- Доступ к списку донатов DonationAlerts. Ключи видит только серверная функция
create table private.da (
  id boolean primary key default true check (id), state text, state_till timestamptz, access text, refresh text, since_id bigint not null default 0, checked_at timestamptz, error text
);
insert into private.da (id) values (true);
alter table private.support enable row level security;
alter table private.gifts enable row level security;
alter table private.da enable row level security;
create index gifts_day on private.gifts (day desc, created_at desc) where not gone;

create function public.support_page() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare boss boolean := private.is_admin();
begin
  if not private.is_member() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return (select jsonb_build_object('link', s.link, 'note', s.note, 'goal', s.goal, 'aim', s.aim, 'total', (select coalesce(sum(g.amount), 0) from private.gifts g where not g.gone),
    'got', (select coalesce(sum(g.amount), 0) from private.gifts g where not g.gone and (s.aim is null or g.aim = lower(s.aim))),
    'auto', case when boss then (select jsonb_build_object('on', d.refresh is not null, 'at', d.checked_at, 'error', d.error) from private.da d) end,
    -- Кто просил не называть, того видят только админы
    'gifts', (select coalesce(jsonb_agg(jsonb_build_object('id', case when boss then g.id end, 'who', case when boss or not g.hidden then g.discord_id end, 'name', case when boss or not g.hidden then coalesce(m.nick, g.name) end,
        'avatar', case when boss or not g.hidden then m.avatar_url end, 'amount', g.amount, 'aim', case when g.aim = lower(s.aim) then s.aim else g.aim end, 'day', g.day, 'hidden', g.hidden, 'by', case when boss then g.by_name end) order by g.day desc, g.created_at desc), '[]')
      from private.gifts g left join public.discord_members m on m.id = g.discord_id where not g.gone))
    from private.support s);
end $$;

create function public.support_set(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
declare l text := btrim(coalesce(p ->> 'link', ''));
begin
  if not (select private.is_owner()) then raise exception 'Сбор настраивает только владелец сайта' using errcode = '42501'; end if;
  -- Только DonationAlerts: чужой адрес сюда не попадёт даже по ошибке
  if l <> '' and l !~ '^https://(www\.)?(donationalerts\.com|dalink\.to)/[A-Za-z0-9_./-]{1,120}$' then raise exception 'Нужна ссылка вида https://www.donationalerts.com/r/твой_ник'; end if;
  if coalesce(p ->> 'goal', '') !~ '^\d{0,8}$' then raise exception 'Цель впиши целым числом рублей'; end if;
  update private.support set link = nullif(l, ''), note = nullif(left(btrim(p ->> 'note'), 400), ''), aim = nullif(left(btrim(p ->> 'aim'), 40), ''), goal = nullif(nullif(p ->> 'goal', '')::int, 0), by_name = private.need_admin(), updated_at = now() where id;
end $$;

create function public.gift_save(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
declare boss text := private.need_admin(); k uuid := nullif(p ->> 'id', '')::uuid; d text := nullif(p ->> 'who', ''); n text := btrim(coalesce(p ->> 'name', '')); a numeric; t date; w text := nullif(lower(left(btrim(p ->> 'aim'), 40)), '');
begin
  if coalesce(p ->> 'amount', '') !~ '^\d{1,8}(\.\d{1,2})?$' then raise exception 'Впиши сумму в рублях'; end if;
  a := (p ->> 'amount')::numeric;
  if a <= 0 or a > 10000000 then raise exception 'Впиши сумму в рублях'; end if;
  begin t := (p ->> 'day')::date; exception when others then t := null; end;
  t := coalesce(t, private.usage_today());
  if t > private.usage_today() or t < '2020-01-01' then raise exception 'Проверь дату'; end if;
  if d is not null then select m.nick into n from public.discord_members m where m.id = d; if n is null then raise exception 'Такого человека нет на сервере Discord'; end if; end if;
  if n = '' then raise exception 'Впиши, кто помог'; end if;
  if k is null then
    insert into private.gifts (discord_id, name, amount, aim, day, hidden, by_name) values (d, left(n, 60), a, w, t, coalesce((p ->> 'hidden')::boolean, false), boss);
  else
    update private.gifts set discord_id = d, name = left(n, 60), amount = a, aim = w, day = t, hidden = coalesce((p ->> 'hidden')::boolean, false), by_name = boss where id = k and not gone;
    if not found then raise exception 'Этой записи уже нет'; end if;
  end if;
end $$;

-- Донат из DonationAlerts только прячем: иначе он вернётся при следующей проверке
create function public.gift_drop(p_id uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_admin();
  delete from private.gifts where id = p_id and da_id is null;
  update private.gifts set gone = true, name = '-', discord_id = null where id = p_id;
end $$;

create function public.da_off() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  update private.da set access = null, refresh = null, state = null, state_till = null, error = null, checked_at = null;
end $$;
revoke all on function public.support_page(), public.support_set(jsonb), public.gift_save(jsonb), public.gift_drop(uuid), public.da_off() from public, anon;
grant execute on function public.support_page(), public.support_set(jsonb), public.gift_save(jsonb), public.gift_drop(uuid), public.da_off() to authenticated;

/* ---------- Для серверной функции donations ---------- */
create function public.da_state(p_state text) returns void language sql security definer set search_path = '' as $$
  update private.da set state = p_state, state_till = now() + interval '10 minutes' $$;
create function public.da_take(p_state text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update private.da set state = null, state_till = null where state = p_state and state_till > now();
  return found;
end $$;
create function public.da_get() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('access', d.access, 'refresh', d.refresh, 'since', d.since_id) from private.da d $$;
create function public.da_keep(p_access text, p_refresh text, p_since bigint) returns void language sql security definer set search_path = '' as $$
  update private.da set access = p_access, refresh = p_refresh, since_id = coalesce(p_since, since_id), error = null $$;
-- Новые донаты. Ник сверяем с сервером клана, слово из сообщения с целью сбора. Сами сообщения не храним
create function public.da_import(p_rows jsonb, p_error text) returns int
  language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; w text := (select lower(aim) from private.support); said text; tag text; d text; t timestamptz;
begin
  for r in select x from jsonb_array_elements(coalesce(p_rows, '[]')) x loop
    tag := left(btrim(coalesce(r ->> 'name', '')), 60);
    select case when count(*) = 1 then min(m.id) end into d from public.discord_members m
      where tag <> '' and lower(tag) in (lower(m.nick), lower(m.username), lower(btrim(split_part(m.nick, '(', 1))));
    begin t := (r ->> 'at')::timestamp at time zone 'UTC'; exception when others then t := now(); end;
    said := lower(coalesce(r ->> 'message', ''));
    insert into private.gifts (da_id, discord_id, name, amount, aim, day)
      values ((r ->> 'id')::bigint, d, coalesce(nullif(tag, ''), 'Без имени'), round((r ->> 'amount')::numeric, 2),
        case when position(left(w, greatest(length(w) - 2, 3)) in said) > 0 or (w = 'battlemetrics' and said ~ '(battle|metric|бат+л|метрик|\mбм\M|\mbm\M)') then w end, least((coalesce(t, now()) at time zone 'Europe/Moscow')::date, private.usage_today()))
      on conflict (da_id) do nothing;
    if found then n := n + 1; end if;
    update private.da set since_id = greatest(since_id, (r ->> 'id')::bigint);
  end loop;
  update private.da set checked_at = now(), error = left(p_error, 200);
  return n;
end $$;
revoke all on function public.da_state(text), public.da_take(text), public.da_get(), public.da_keep(text, text, bigint), public.da_import(jsonb, text) from public, anon, authenticated;
grant execute on function public.da_state(text), public.da_take(text), public.da_get(), public.da_keep(text, text, bigint), public.da_import(jsonb, text) to service_role;

select cron.schedule('spqr-donations', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/donations',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{}'::jsonb, timeout_milliseconds := 5000)
  where exists (select 1 from private.da where refresh is not null)
$cron$);

-- Записи о помощи попадают в ночную копию. Новая страница считается в статистике
do $do$
begin
  execute replace(pg_get_functiondef('private.snapshot_take()'::regprocedure), '''private.hq''', '''private.hq'', ''private.gifts''');
  execute replace(pg_get_functiondef('public.events_push(text, jsonb)'::regprocedure), '|me|apply)/', '|me|apply|support)/');
end $do$;
