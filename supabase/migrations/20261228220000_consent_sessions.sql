-- Правила сайта и согласие на обработку данных
alter table public.profiles add column agreed_at timestamptz, add column agreed_version text;
-- Журнал согласий: когда дано и когда отозвано
create table private.consents (
  id bigint generated always as identity primary key,
  profile_id uuid references public.profiles (id) on delete set null,
  discord_id text, version text not null, given_at timestamptz not null default now(), withdrawn_at timestamptz
);
create index on private.consents (profile_id);

create function public.accept_terms(p_version text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception 'Профиль не найден'; end if;
  if p_version is null or p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Неверный запрос'; end if;
  if me.agreed_version = p_version then return me.agreed_at; end if;
  update public.profiles set agreed_at = now(), agreed_version = p_version where id = me.id;
  insert into private.consents (profile_id, discord_id, version) values (me.id, me.discord_id, p_version);
  return now();
end $$;

-- Сеансы в Rust. Пишет только функция sessions, читают только админы
create table public.play_sessions (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  addr text, server text,
  started_at timestamptz not null default now(), seen_at timestamptz not null default now(), ended_at timestamptz
);
create index on public.play_sessions (player_id, started_at desc);
create unique index on public.play_sessions (player_id) where ended_at is null;
alter table public.play_sessions enable row level security;
revoke all on public.play_sessions from anon, authenticated;
grant all on public.play_sessions to service_role;

create function public.withdraw_terms() returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception 'Профиль не найден'; end if;
  delete from public.play_sessions s using public.players p, public.players m
  where s.player_id = p.id and m.steam_id = me.steam_id and (p.id = m.id or p.main_id = m.id);
  update public.profiles set agreed_at = null, agreed_version = null where id = me.id;
  update private.consents set withdrawn_at = now() where profile_id = me.id and withdrawn_at is null;
end $$;

-- Кого записываем: сам привязал Steam, дал согласие и состоит в клане. Дополнительные аккаунты идут вместе с основным
create function private.play_watched() returns table (id uuid, steam_id text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.steam_id from public.players p
  join public.players m on m.id = coalesce(p.main_id, p.id)
  join public.profiles pr on pr.steam_id = m.steam_id
  where pr.agreed_at is not null and p.side = 'clan'
$$;
create function public.play_due() returns table (steam_id text)
language sql stable security definer set search_path = ''
as $$ select steam_id from private.play_watched() $$;

-- rows: [{steam_id, rust, addr, name}] по каждому, кого вернул play_due
create function public.play_apply(rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; o public.play_sessions;
begin
  for r in select w.id, d.rust, d.addr, d.name from jsonb_to_recordset(rows) as d(steam_id text, rust boolean, addr text, name text)
    join private.play_watched() w on w.steam_id = d.steam_id
  loop
    select * into o from public.play_sessions where player_id = r.id and ended_at is null for update;
    -- Опрос прерывался: что было в это время, неизвестно, поэтому сеанс закрываем на последней отметке
    if o.id is not null and o.seen_at < now() - interval '10 minutes' then
      update public.play_sessions set ended_at = seen_at where id = o.id;
      o := null;
    end if;
    if r.rust and o.id is not null and (o.addr is not distinct from r.addr or (o.addr is null and o.started_at > now() - interval '10 minutes')) then
      -- Тот же сервер, или человек только что зашёл из меню игры
      update public.play_sessions set seen_at = now(), addr = coalesce(r.addr, addr), server = coalesce(r.name, server) where id = o.id;
    elsif o.id is not null and r.addr is null and o.seen_at > now() - interval '3 minutes' then
      null; -- короткий обрыв или перезаход, ждём
    else
      if o.id is not null then update public.play_sessions set ended_at = seen_at where id = o.id; end if;
      if r.rust then insert into public.play_sessions (player_id, addr, server) values (r.id, r.addr, r.name); end if;
    end if;
  end loop;
  -- Кто отозвал согласие или ушёл из клана, того больше не опрашиваем
  update public.play_sessions set ended_at = seen_at where ended_at is null and seen_at < now() - interval '15 minutes';
end $$;

create function public.play_history(p_player uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare pl public.players; pr public.profiles; ids uuid[];
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  select * into pl from public.players where id = p_player;
  if not found then raise exception 'Этого игрока уже нет в базе'; end if;
  select p.* into pr from public.profiles p join public.players m on m.steam_id = p.steam_id where m.id = coalesce(pl.main_id, pl.id);
  -- В карточке основного показываем все аккаунты человека, в карточке дополнительного только его
  ids := array(select id from public.players where id = pl.id or main_id = pl.id);
  return jsonb_build_object('linked', pr.id is not null, 'since', pr.agreed_at,
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'player_id', s.player_id, 'addr', s.addr, 'server', s.server, 'from', s.started_at, 'to', s.seen_at, 'live', s.ended_at is null) order by s.started_at desc), '[]')
      from public.play_sessions s where s.player_id = any (ids) and s.seen_at > now() - interval '60 days' and s.seen_at - s.started_at >= interval '1 minute'),
    'servers', (select coalesce(jsonb_agg(t order by t.minutes desc), '[]') from (
      select s.addr, (array_agg(s.server order by s.started_at desc) filter (where s.server is not null))[1] as server,
        round(sum(extract(epoch from s.seen_at - s.started_at)) / 60)::int as minutes, count(*)::int as times, max(s.seen_at) as last
      from public.play_sessions s where s.player_id = any (ids) and s.seen_at - s.started_at >= interval '1 minute' group by s.addr) t));
end $$;

revoke execute on function public.accept_terms(text), public.withdraw_terms(), public.play_due(), public.play_apply(jsonb), public.play_history(uuid), private.play_watched() from public, anon, authenticated;
grant execute on function public.accept_terms(text), public.withdraw_terms(), public.play_history(uuid) to authenticated;
grant execute on function public.play_due(), public.play_apply(jsonb) to service_role;

select cron.schedule('spqr-sessions', '* * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/sessions',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  where exists (select 1 from private.play_watched())
$cron$);
select cron.schedule('spqr-sessions-old', '41 3 * * *', $cron$ delete from public.play_sessions where seen_at < now() - interval '12 months' $cron$);
