-- Другие игры: часы по всей библиотеке Steam, статистика CS2 и Dota 2
create table public.player_games (
  player_id uuid primary key references public.players (id) on delete cascade,
  hidden boolean not null default false,
  total_minutes int, recent_minutes int, rust_minutes int, cs_minutes int, dota_minutes int,
  played int,
  games jsonb not null default '[]',
  synced_at timestamptz not null default now()
);
-- status: ok, hidden (закрыто настройками), none (в игру не играл)
create table public.game_stats (
  player_id uuid not null references public.players (id) on delete cascade,
  game text not null check (game in ('cs', 'dota')),
  status text not null check (status in ('ok', 'hidden', 'none')),
  stats jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (player_id, game)
);
alter table public.player_games enable row level security;
alter table public.game_stats enable row level security;
revoke all on public.player_games, public.game_stats from anon, authenticated;
grant select on public.player_games, public.game_stats to authenticated;
grant all on public.player_games, public.game_stats to service_role;
create policy "читают участники" on public.player_games for select to authenticated using ((select private.is_member()));
create policy "читают участники" on public.game_stats for select to authenticated using ((select private.is_member()));

create table private.games_state (
  id boolean primary key default true check (id),
  last_run timestamptz not null default 'epoch'
);
insert into private.games_state default values;

create function public.games_claim(min_seconds int) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.games_state set last_run = now()
  where last_run < now() - make_interval(secs => min_seconds);
  return found;
end $$;

-- Кого пора обновить: сначала те, кого ещё не смотрели
create function public.games_due(fresh_minutes int, max_rows int)
returns table (id uuid, steam_id text, dota_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.steam_id, d.updated_at
  from public.players p
  left join public.player_games g on g.player_id = p.id
  left join public.game_stats d on d.player_id = p.id and d.game = 'dota'
  where g.synced_at is null or g.synced_at < now() - make_interval(mins => fresh_minutes)
  order by g.synced_at nulls first
  limit max_rows
$$;

revoke execute on function public.games_claim(int), public.games_due(int, int) from public, anon, authenticated;
grant execute on function public.games_claim(int), public.games_due(int, int) to service_role;

select cron.schedule('spqr-games', '3,18,33,48 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/games',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"sync"}'::jsonb,
    timeout_milliseconds := 60000
  );
$cron$);
