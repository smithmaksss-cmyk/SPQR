-- Кто сейчас сидит в голосовых каналах Discord. Хранится только текущий момент: история не ведётся,
-- а когда страницу с Discord никто не смотрит, список пуст.
create table private.voice (
  id boolean primary key default true check (id),
  -- [{id, name, sees: [Discord ID тех, кому канал открыт], people: [{id, mute, deaf, live, cam, bot, name}]}]
  channels jsonb not null default '[]',
  lease uuid,
  lease_until timestamptz not null default '-infinity',
  started_at timestamptz not null default '-infinity',
  seen_at timestamptz not null default '-infinity'
);
insert into private.voice default values;

-- Список для гражданина: только каналы, которые открыты ему в самом Discord
create function public.voice_now() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare me text; v private.voice;
begin
  select p.discord_id into me from public.profiles p join public.discord_members m on m.id = p.discord_id
    where p.id = (select auth.uid()) and p.access <> 'pending';
  if me is null then raise exception 'Нет доступа' using errcode = '42501'; end if;
  update private.voice set seen_at = now() where seen_at < now() - interval '10 seconds';
  select * into v from private.voice;
  if v.lease_until < now() then return jsonb_build_object('live', false); end if;
  return jsonb_build_object('live', true, 'guild', (select discord_guild_id from public.settings), 'channels', coalesce((
    select jsonb_agg(c - 'sees' order by n) from jsonb_array_elements(v.channels) with ordinality x(c, n) where c -> 'sees' ? me), '[]'));
end $$;
revoke execute on function public.voice_now() from public, anon;
grant execute on function public.voice_now() to authenticated;

-- Одно подключение к Discord на всех зрителей и не чаще раза в минуту
create function public.voice_start(p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare k uuid := gen_random_uuid(); g text;
begin
  if not exists (select 1 from public.profiles p join public.discord_members m on m.id = p.discord_id where p.id = p_user and p.access <> 'pending') then
    return jsonb_build_object('denied', true); end if;
  select discord_guild_id into g from public.settings;
  if g is null then return jsonb_build_object('denied', true); end if;
  update private.voice set lease = k, lease_until = now() + interval '15 seconds', started_at = now(), seen_at = now(), channels = '[]'
    where lease_until < now() and started_at < now() - interval '60 seconds';
  if not found then return jsonb_build_object('busy', true); end if;
  return jsonb_build_object('lease', k, 'guild', g, 'viewers', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'roles', m.roles)), '[]')
    from public.profiles p join public.discord_members m on m.id = p.discord_id where p.access <> 'pending'));
end $$;

-- Обновить список и продлить подключение. false: страницу больше никто не смотрит
create function public.voice_keep(p_lease uuid, p_channels jsonb) returns boolean
language sql volatile security definer set search_path = ''
as $$
  update private.voice set lease_until = now() + interval '30 seconds', channels = coalesce(p_channels, channels)
    where lease = p_lease returning seen_at > now() - interval '45 seconds'
$$;
create function public.voice_stop(p_lease uuid) returns void
language sql volatile security definer set search_path = ''
as $$ update private.voice set lease = null, lease_until = '-infinity', channels = '[]' where lease = p_lease $$;
revoke execute on function public.voice_start(uuid), public.voice_keep(uuid, jsonb), public.voice_stop(uuid) from public, anon, authenticated;
grant execute on function public.voice_start(uuid), public.voice_keep(uuid, jsonb), public.voice_stop(uuid) to service_role;
