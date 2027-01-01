-- «Кто в игре»: люди-невидимки по данным с серверов и время, сколько человек уже играет
-- Кого опрашивать, вместе с номером BattleMetrics, если админ указал его в карточке. Прежняя play_due больше не нужна
create function public.play_people() returns table (steam_id text, bm_id text)
language sql stable security definer set search_path = ''
as $$ select w.steam_id, p.bm_id from private.play_watched() w join public.players p on p.id = w.id $$;
revoke all on function public.play_people() from public, anon, authenticated;
grant execute on function public.play_people() to service_role;

-- rows: [{steam_id, rust, addr, name, since}] по каждому, кого вернул play_people. since: точное время входа, если оно известно
create or replace function public.play_apply(rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; o public.play_sessions; was timestamptz; begun timestamptz;
begin
  for r in select w.id, d.rust, d.addr, d.name, d.since from jsonb_to_recordset(rows) as d(steam_id text, rust boolean, addr text, name text, since timestamptz)
    join private.play_watched() w on w.steam_id = d.steam_id
  loop
    select * into o from public.play_sessions where player_id = r.id and ended_at is null for update;
    -- Опрос прерывался: что было в это время, неизвестно, поэтому сеанс закрываем на последней отметке
    if o.id is not null and o.seen_at < now() - interval '10 minutes' then
      update public.play_sessions set ended_at = seen_at where id = o.id;
      o := null;
    end if;
    -- Раньше прошлого сеанса новый начаться не мог
    select max(seen_at) into was from public.play_sessions where player_id = r.id and id is distinct from o.id;
    begun := case when r.since > now() - interval '36 hours' and r.since < now() then greatest(r.since, was) end;
    if r.rust and o.id is not null and (o.addr is not distinct from r.addr or (o.addr is null and o.started_at > now() - interval '10 minutes')) then
      -- Тот же сервер, или человек только что зашёл из меню игры
      update public.play_sessions set seen_at = now(), addr = coalesce(r.addr, addr), server = coalesce(r.name, server), started_at = least(started_at, coalesce(begun, started_at)) where id = o.id;
    elsif o.id is not null and r.addr is null and o.seen_at > now() - interval '3 minutes' then
      null; -- короткий обрыв или перезаход, ждём
    else
      if o.id is not null then update public.play_sessions set ended_at = seen_at where id = o.id; begun := greatest(begun, o.seen_at); end if;
      if r.rust then insert into public.play_sessions (player_id, addr, server, started_at) values (r.id, r.addr, r.name, coalesce(begun, now())); end if;
    end if;
  end loop;
  -- Кто отозвал согласие или ушёл из клана, того больше не опрашиваем
  update public.play_sessions set ended_at = seen_at where ended_at is null and seen_at < now() - interval '15 minutes';
end $$;

create or replace function public.home_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid := (select auth.uid()); adm boolean := (select private.is_admin());
begin
  perform private.need_member();
  return jsonb_build_object('all', adm, 'open', not exists (select 1 from private.play_hidden o where o.profile_id = me),
    'layout', (select h.layout from private.home_layout h where h.profile_id = me),
    -- Открытый сеанс важнее Steam: невидимок Steam не показывает вовсе, а сервер знает не всегда
    'playing', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'discord_id', p.discord_id, 'game', case when s.id is null then p.game_name else 'Rust' end, 'app', case when s.id is null then p.game_id else '252490' end,
        'rust', s.id is not null or p.game_id = '252490', 'server', case when s.addr is null then p.server_name else s.server end, 'addr', coalesce(s.addr, p.server_addr), 'since', s.started_at) order by coalesce(p.discord_nick, p.nickname))
      from public.players p left join public.play_sessions s on s.player_id = p.id and s.ended_at is null and s.seen_at > now() - interval '3 minutes' and coalesce(p.game_id, '252490') = '252490'
      where p.side = 'clan' and (p.game_id is not null or s.id is not null) and (adm or exists (
        select 1 from public.profiles f where (f.discord_id = p.discord_id or f.steam_id = p.steam_id) and f.agreed_version is not null
          and (f.id = me or not exists (select 1 from private.play_hidden o where o.profile_id = f.id))))), '[]'));
end $$;
