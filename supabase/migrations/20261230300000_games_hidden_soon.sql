-- Статистика CS2 или список игр были закрыты: перепроверяем раз в полчаса, а не раз в шесть. Человек открыл профиль и скоро увидит цифры
create or replace function public.games_due(fresh_minutes integer, max_rows integer) returns table (id uuid, steam_id text, dota_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select p.id, p.steam_id, d.updated_at
  from public.players p
  left join public.player_games g on g.player_id = p.id
  left join public.game_stats d on d.player_id = p.id and d.game = 'dota'
  left join public.game_stats c on c.player_id = p.id and c.game = 'cs'
  where g.synced_at is null or g.synced_at < now() - make_interval(mins => case when g.hidden or c.status = 'hidden' then least(fresh_minutes, 29) else fresh_minutes end)
  order by g.synced_at nulls first
  limit max_rows
$$;
