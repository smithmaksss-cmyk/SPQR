-- История людей на сайте: вошёл, вышел, привязал, отвязал, сменился доступ, ушёл с сервера Discord.
-- Видят админы и владелец. Хранится 12 месяцев. Входы и выходы самих админов не пишем
create table private.people_log (
  id bigint generated always as identity primary key,
  who uuid not null references public.profiles on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('new', 'in', 'out', 'link', 'unlink', 'access', 'left', 'back', 'gone')),
  what text check (length(what) <= 20),
  held boolean not null default false,
  by_id uuid, by_name text
);
create index people_log_who on private.people_log (who, id desc);
create index people_log_at on private.people_log (at);
alter table private.people_log enable row level security;
revoke all on private.people_log from public, anon, authenticated;

-- Ошибка в истории не должна мешать войти или привязать аккаунт
create function private.people_note(p_who uuid, p_kind text, p_what text default null, p_held boolean default false) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); other boolean := me is not null and me <> p_who and p_kind in ('access', 'link', 'unlink');
begin
  if p_who is null then return; end if;
  insert into private.people_log (who, kind, what, held, by_id, by_name)
  select p.id, p_kind, p_what, coalesce(p_held, false), case when other then me end,
    case when other then (select x.display_name from public.profiles x where x.id = me) end
  from public.profiles p where p.id = p_who;
exception when others then return;
end $$;

create function private.people_session() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare p public.profiles; l private.people_log;
begin
  select * into p from public.profiles where id = case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  if p.id is null or p.agreed_version is null or coalesce(p.held, p.access) in ('owner', 'admin') then return null; end if;
  if tg_op = 'DELETE' then
    select * into l from private.people_log where who = p.id and kind in ('in', 'out') order by id desc limit 1;
    if l.kind = 'out' and l.at > now() - interval '1 minute' then return null; end if;
    perform private.people_note(p.id, 'out');
  else
    -- Привязка аккаунта и повторный вход подряд открывают новый сеанс: это не отдельный вход
    select * into l from private.people_log where who = p.id and kind in ('new', 'in', 'out', 'link') order by id desc limit 1;
    if (l.kind in ('new', 'link') and l.at > now() - interval '2 minutes') or (l.kind = 'in' and l.at > now() - interval '10 minutes') then return null; end if;
    perform private.people_note(p.id, 'in');
  end if;
  return null;
exception when others then return null;
end $$;
create trigger spqr_people_log after insert or delete on auth.sessions for each row execute function private.people_session();

create function private.people_identity() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.provider in ('google', 'discord') then perform private.people_note(old.user_id, 'unlink', old.provider); end if;
  elsif new.provider = 'google' then perform private.people_note(new.user_id, 'link', 'google'); end if;
  return null;
exception when others then return null;
end $$;
-- Имя идёт после spqr_sync_profile: сначала появляется профиль, потом запись о нём
create trigger spqr_zz_people_log after insert or delete on auth.identities for each row execute function private.people_identity();

create function private.people_profile() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.people_note(new.id, 'new');
    if new.discord_id is not null then perform private.people_note(new.id, 'link', 'discord'); end if;
    if new.steam_id is not null then perform private.people_note(new.id, 'link', 'steam'); end if;
    return null;
  end if;
  if old.agreed_version is not null and new.agreed_version is null then
    delete from private.people_log where who = new.id;
    perform private.people_note(new.id, 'gone');
  end if;
  if old.discord_id is distinct from new.discord_id then perform private.people_note(new.id, case when new.discord_id is null then 'unlink' else 'link' end, 'discord'); end if;
  if old.steam_id is distinct from new.steam_id then perform private.people_note(new.id, case when new.steam_id is null then 'unlink' else 'link' end, 'steam'); end if;
  if (old.access, old.held) is distinct from (new.access, new.held) then
    perform private.people_note(new.id, 'access', coalesce(new.held, new.access)::text, new.held is not null);
  end if;
  return null;
exception when others then return null;
end $$;
create trigger people_log after insert or update of discord_id, steam_id, access, held, agreed_version on public.profiles for each row execute function private.people_profile();

create function private.people_telegram() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare a text := case when tg_op <> 'INSERT' then old.discord_id end; b text := case when tg_op <> 'DELETE' then new.discord_id end;
begin
  if a is not distinct from b then return null; end if;
  perform private.people_note(p.id, 'unlink', 'telegram') from public.profiles p where p.discord_id = a;
  perform private.people_note(p.id, 'link', 'telegram') from public.profiles p where p.discord_id = b;
  return null;
exception when others then return null;
end $$;
create trigger people_log after insert or delete or update of discord_id on private.tg_people for each row execute function private.people_telegram();

create function private.people_discord() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.people_note(p.id, case when tg_op = 'DELETE' then 'left' else 'back' end)
  from public.profiles p where p.discord_id = case when tg_op = 'DELETE' then old.id else new.id end;
  return null;
exception when others then return null;
end $$;
create trigger people_log after insert or delete on public.discord_members for each row execute function private.people_discord();

revoke all on function private.people_note(uuid, text, text, boolean), private.people_session(), private.people_identity(), private.people_profile(), private.people_telegram(), private.people_discord() from public, anon, authenticated;

-- Что уже известно: когда человек впервые вошёл и что привязал
insert into private.people_log (who, at, kind, what)
select x.who, x.at, x.kind, x.what from (
  select p.id as who, p.created_at as at, 'new' as kind, null as what, 0 as n from public.profiles p
  union all select i.user_id, i.created_at, 'link', i.provider, 1 from auth.identities i join public.profiles p on p.id = i.user_id where i.provider in ('google', 'discord')
  union all select p.id, t.linked_at, 'link', 'telegram', 1 from private.tg_people t join public.profiles p on p.discord_id = t.discord_id where t.linked_at is not null) x
order by x.at, x.n;

select cron.schedule('spqr-people-log', '47 3 * * *', $cron$ delete from private.people_log where at < now() - interval '12 months' $cron$);

create function private.people_rows(l private.people_log) returns jsonb
  language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', l.id, 'who', l.who, 'at', l.at, 'kind', l.kind, 'what', l.what, 'held', l.held, 'by', l.by_name) $$;
revoke all on function private.people_rows(private.people_log) from public, anon, authenticated;

-- Пометки к списку доступа и последние события
create function public.people_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return jsonb_build_object(
    'marks', (select coalesce(jsonb_object_agg(x.id, x.m), '{}') from (
      select p.id, jsonb_strip_nulls(jsonb_build_object(
        'out', case when s.used is null or s.used <= o.at then true end, 'out_at', case when s.used is null or s.used <= o.at then o.at end,
        'left', case when p.discord_id is not null and d.id is null then true end, 'left_at', case when p.discord_id is not null and d.id is null then g.at end,
        'lost', (select jsonb_object_agg(z.what, z.at) from (select distinct on (l.what) l.what, l.kind, l.at from private.people_log l
          where l.who = p.id and l.kind in ('link', 'unlink') order by l.what, l.id desc) z where z.kind = 'unlink'))) as m
      from public.profiles p
      left join public.discord_members d on d.id = p.discord_id
      left join lateral (select max(greatest(e.created_at, e.refreshed_at at time zone 'utc')) as used from auth.sessions e where e.user_id = p.id) s on true
      left join lateral (select l.at from private.people_log l where l.who = p.id and l.kind = 'out' order by l.id desc limit 1) o on true
      left join lateral (select l.at from private.people_log l where l.who = p.id and l.kind = 'left' order by l.id desc limit 1) g on true) x where x.m <> '{}'),
    'log', (select coalesce(jsonb_agg(private.people_rows(l) order by l.id desc), '[]') from (select * from private.people_log order by id desc limit 200) l));
end $$;

create function public.person_log(p_who uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(private.people_rows(l) order by l.id desc), '[]') from (select * from private.people_log where who = p_who order by id desc limit 200) l);
end $$;
revoke all on function public.people_board(), public.person_log(uuid) from public, anon;
grant execute on function public.people_board(), public.person_log(uuid) to authenticated;
