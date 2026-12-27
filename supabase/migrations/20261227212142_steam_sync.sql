-- Служебные функции для Edge Function steam. Вызывает только service_role.

create table private.steam_state (
  id boolean primary key default true check (id),
  last_run timestamptz not null default 'epoch'
);
insert into private.steam_state default values;

-- Общий ограничитель: сколько бы вкладок ни было открыто,
-- полный опрос Steam идёт не чаще раза в min_seconds.
create function public.steam_claim(min_seconds int) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.steam_state set last_run = now()
  where id and last_run < now() - make_interval(secs => min_seconds);
  return found;
end $$;

-- Записывает данные Steam. Строки без изменений не трогает,
-- чтобы не рассылать лишние обновления.
create function public.steam_apply(rows jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  n int;
begin
  update public.players p set
    nickname = d.nickname, avatar_url = d.avatar_url, profile_url = d.profile_url,
    is_public = d.is_public, persona_state = d.persona_state,
    game_id = d.game_id, game_name = d.game_name,
    steam_created_at = coalesce(d.steam_created_at, p.steam_created_at),
    vac_bans = coalesce(d.vac_bans, p.vac_bans),
    game_bans = coalesce(d.game_bans, p.game_bans),
    days_since_ban = coalesce(d.days_since_ban, p.days_since_ban),
    synced_at = now()
  from jsonb_to_recordset(rows) as d(
    steam_id text, nickname text, avatar_url text, profile_url text, is_public boolean,
    persona_state int, game_id text, game_name text, steam_created_at timestamptz,
    vac_bans int, game_bans int, days_since_ban int)
  where p.steam_id = d.steam_id
    and (p.synced_at is null
      or (p.nickname, p.avatar_url, p.profile_url, p.is_public, p.persona_state, p.game_id, p.game_name)
        is distinct from
         (d.nickname, d.avatar_url, d.profile_url, d.is_public, d.persona_state, d.game_id, d.game_name)
      or (d.vac_bans is not null and (p.vac_bans, p.game_bans, p.days_since_ban)
        is distinct from (d.vac_bans, d.game_bans, d.days_since_ban)));
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.steam_claim(int), public.steam_apply(jsonb) from public, anon, authenticated;
grant execute on function public.steam_claim(int), public.steam_apply(jsonb) to service_role;
