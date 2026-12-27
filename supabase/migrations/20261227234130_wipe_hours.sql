-- Часы в Rust хранятся рядом со счётчиками под именем rust_minutes.
-- Если на старте вайпа часов ещё не было, точкой отсчёта становится первое полученное значение
create or replace function public.stats_apply(rows jsonb) returns void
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
  on conflict (wipe_id, player_id) do update set
    -- Счётчики не пропадают, даже если Steam на этот раз отдал не все
    last = s.last || excluded.last,
    base = case when not s.base ? 'rust_minutes' and excluded.last ? 'rust_minutes'
      then s.base || jsonb_build_object('rust_minutes', excluded.last -> 'rust_minutes') else s.base end,
    updated_at = now()
    where s.last is distinct from s.last || excluded.last;
end $$;
