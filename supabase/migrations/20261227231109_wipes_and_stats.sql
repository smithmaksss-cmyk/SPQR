-- Вайпы и статистика игроков за вайп по данным Steam
create table public.wipes (
  id uuid primary key default gen_random_uuid(),
  server_name text check (char_length(server_name) <= 160),
  server_addr text check (char_length(server_addr) <= 60),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index wipes_one_current on public.wipes ((true)) where ended_at is null;
insert into public.wipes (started_at) select wipe_started_at from public.settings;

-- base: счётчики на начало вайпа, last: последние. Разница и есть статистика за вайп
create table public.wipe_stats (
  wipe_id uuid not null references public.wipes (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  base jsonb not null,
  last jsonb not null,
  since timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (wipe_id, player_id)
);
create index wipe_stats_player_idx on public.wipe_stats (player_id);

alter table public.players
  add column stats_hidden boolean,
  add column stats_at timestamptz;

alter table public.wipes enable row level security;
alter table public.wipe_stats enable row level security;
revoke all on public.wipes, public.wipe_stats from anon, authenticated;
grant select on public.wipes, public.wipe_stats to authenticated;
grant update (server_name, server_addr) on public.wipes to authenticated;
create policy "читают участники" on public.wipes for select to authenticated using ((select private.is_member()));
create policy "меняет админ" on public.wipes for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "читают участники" on public.wipe_stats for select to authenticated using ((select private.is_member()));

create table private.stats_state (
  id boolean primary key default true check (id),
  last_run timestamptz not null default 'epoch'
);
insert into private.stats_state default values;

create function public.stats_claim(min_seconds int) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.stats_state set last_run = now()
  where id and last_run < now() - make_interval(secs => min_seconds);
  return found;
end $$;

-- rows: [{steam_id, stats}], stats = null, если статистика скрыта
create function public.stats_apply(rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  w uuid := (select id from public.wipes where ended_at is null);
begin
  update public.players p set stats_hidden = (d.stats is null), stats_at = now()
  from jsonb_to_recordset(rows) as d(steam_id text, stats jsonb)
  where p.steam_id = d.steam_id;

  insert into public.wipe_stats as s (wipe_id, player_id, base, last)
  select w, p.id, d.stats, d.stats
  from jsonb_to_recordset(rows) as d(steam_id text, stats jsonb)
  join public.players p on p.steam_id = d.steam_id
  where d.stats is not null and jsonb_typeof(d.stats) = 'object'
  on conflict (wipe_id, player_id) do update set last = excluded.last, updated_at = now()
    where s.last is distinct from excluded.last;
end $$;

drop function public.reset_wipe();
create function public.start_wipe(p_server text, p_addr text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_id uuid; new_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  delete from public.authorizations where true;
  delete from public.wipe_log where true;
  delete from public.buildings where true;
  update public.wipes set ended_at = now() where ended_at is null returning id into old_id;
  insert into public.wipes (server_name, server_addr)
  values (nullif(left(btrim(p_server), 160), ''), nullif(left(btrim(p_addr), 60), '')) returning id into new_id;
  insert into public.wipe_stats (wipe_id, player_id, base, last)
  select new_id, player_id, last, last from public.wipe_stats where wipe_id = old_id;
  update public.settings set wipe_started_at = now() where id;
end $$;

revoke execute on function public.stats_claim(int), public.stats_apply(jsonb), public.start_wipe(text, text) from public, anon, authenticated;
grant execute on function public.start_wipe(text, text) to authenticated;
grant execute on function public.stats_claim(int), public.stats_apply(jsonb) to service_role;

alter publication supabase_realtime add table public.wipes, public.wipe_stats;

select cron.schedule('spqr-rust-stats', '7,37 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/rust-stats',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"sync"}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
