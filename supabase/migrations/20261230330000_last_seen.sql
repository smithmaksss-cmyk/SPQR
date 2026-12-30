-- Последний раз в сети: Telegram, Steam, Discord. Храним только последнюю отметку, без истории,
-- и только по тем, кто сам вошёл на сайт и дал согласие. Видят владелец и админы
create table private.last_seen (
  profile_id uuid not null references public.profiles on delete cascade,
  src text not null check (src in ('telegram', 'steam', 'discord')),
  at timestamptz not null,
  how text not null check (how in ('chat', 'bot', 'button', 'reaction', 'online', 'rust', 'message', 'voice')),
  primary key (profile_id, src)
);
create table private.seen_channels (channel_id text primary key, last_id text not null);
alter table private.last_seen enable row level security;
alter table private.seen_channels enable row level security;
revoke all on private.last_seen, private.seen_channels from public, anon, authenticated;

create function private.mark_seen(p_who uuid, p_src text, p_at timestamptz, p_how text) returns void
  language sql security definer set search_path = '' as $$
  insert into private.last_seen as l (profile_id, src, at, how)
  select p.id, p_src, least(p_at, now()), p_how from public.profiles p where p.id = p_who and p.agreed_version is not null and p_at is not null
  on conflict (profile_id, src) do update set at = excluded.at, how = excluded.how where excluded.at > l.at $$;

create function private.seen_forget() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin delete from private.last_seen where profile_id = new.id; return new; end $$;
create trigger seen_forget after update of agreed_version on public.profiles for each row
  when (old.agreed_version is not null and new.agreed_version is null) execute function private.seen_forget();
revoke all on function private.mark_seen(uuid, text, timestamptz, text), private.seen_forget() from public, anon, authenticated;

-- Бот Telegram: человек написал в чат клана или боту, нажал кнопку, поставил реакцию. Самого сообщения здесь нет
create function public.tg_active(p_tg bigint, p_how text) returns void
  language sql security definer set search_path = '' as $$
  select private.mark_seen(p.id, 'telegram', now(), p_how) from private.tg_people t join public.profiles p on p.discord_id = t.discord_id where t.tg_id = p_tg $$;

-- Кого и где проверить: участники Discord, их Steam и до какого сообщения уже дочитано
create function public.seen_due() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('guild', (select discord_guild_id from public.settings),
    'channels', (select coalesce(jsonb_object_agg(channel_id, last_id), '{}') from private.seen_channels),
    'discord', (select coalesce(jsonb_agg(p.discord_id), '[]') from public.profiles p join public.discord_members m on m.id = p.discord_id where p.agreed_version is not null),
    'steam', (select coalesce(jsonb_agg(distinct x.steam_id), '[]') from public.profiles p join public.players m on m.steam_id = p.steam_id
      join public.players x on x.id = m.id or x.main_id = m.id where p.agreed_version is not null)) $$;

-- rows: [{src, id, at, how}], id это Discord или SteamID; channels: {канал: последнее сообщение}
create function public.seen_store(p_rows jsonb, p_channels jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.mark_seen(p.id, 'discord', r.at, r.how) from jsonb_to_recordset(p_rows) r(src text, id text, at timestamptz, how text)
    join public.profiles p on p.discord_id = r.id where r.src = 'discord';
  perform private.mark_seen(p.id, 'steam', r.at, r.how) from jsonb_to_recordset(p_rows) r(src text, id text, at timestamptz, how text)
    join public.players x on x.steam_id = r.id join public.players m on m.id = coalesce(x.main_id, x.id)
    join public.profiles p on p.steam_id = m.steam_id where r.src = 'steam';
  insert into private.seen_channels (channel_id, last_id) select key, value from jsonb_each_text(p_channels)
    on conflict (channel_id) do update set last_id = excluded.last_id;
end $$;
revoke all on function public.tg_active(bigint, text), public.seen_due(), public.seen_store(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.tg_active(bigint, text), public.seen_due(), public.seen_store(jsonb, jsonb) to service_role;

-- Steam: до этого дня знаем только игру в Rust
select private.mark_seen(p.id, 'steam', max(s.seen_at), 'rust') from public.play_sessions s join public.players x on x.id = s.player_id
  join public.players m on m.id = coalesce(x.main_id, x.id) join public.profiles p on p.steam_id = m.steam_id group by p.id;

create function public.last_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(m.nick, p.display_name), 'avatar', coalesce(m.avatar_url, p.avatar_url),
        'has', jsonb_build_object('telegram', exists (select 1 from private.tg_people t where t.discord_id = p.discord_id), 'steam', p.steam_id is not null, 'discord', p.discord_id is not null),
        'seen', (select coalesce(jsonb_object_agg(l.src, jsonb_build_object('at', l.at, 'how', l.how)), '{}') from private.last_seen l where l.profile_id = p.id),
        'site', (select max(greatest(e.created_at, e.refreshed_at at time zone 'utc')) from auth.sessions e where e.user_id = p.id))), '[]')
      from public.profiles p left join public.discord_members m on m.id = p.discord_id where p.agreed_version is not null),
    -- Бот их знает, но согласия они не давали: отметок по ним нет
    'silent', (select coalesce(jsonb_agg(coalesce(m.nick, t.name) order by coalesce(m.nick, t.name)), '[]') from private.tg_people t left join public.discord_members m on m.id = t.discord_id
      where not exists (select 1 from public.profiles p where p.discord_id = t.discord_id and p.agreed_version is not null)));
end $$;
revoke all on function public.last_board() from public, anon;
grant execute on function public.last_board() to authenticated;

select cron.schedule('spqr-last-seen', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/last-seen',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$cron$);
