-- Часы в карточке игрока берём из той же загрузки, что и список игр, чтобы они не расходились
create function private.hours_from_games() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  two int := (select (g ->> 'two')::int from jsonb_array_elements(new.games) g where g ->> 'id' = '252490' limit 1);
begin
  if not new.hidden and new.total_minutes > 0 then
    update public.players set
      steam_hours = round(new.total_minutes / 60.0), steam_hours_2w = round(coalesce(new.recent_minutes, 0) / 60.0, 1),
      rust_hours = case when new.rust_minutes > 0 then round(new.rust_minutes / 60.0) else rust_hours end,
      rust_hours_2w = case when new.rust_minutes > 0 then round(coalesce(two, 0) / 60.0, 1) else rust_hours_2w end,
      hours_synced_at = new.synced_at
    where id = new.player_id;
  end if;
  return null;
end $$;
create trigger player_games_hours after insert or update on public.player_games
  for each row execute function private.hours_from_games();
-- Тем, кто уже загружен
update public.player_games set synced_at = synced_at;
