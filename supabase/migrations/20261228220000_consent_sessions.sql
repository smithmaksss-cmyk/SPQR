-- Правила сайта и согласие на обработку данных
alter table public.profiles add column agreed_at timestamptz, add column agreed_version text;
-- Журнал согласий: когда дано и когда отозвано
create table private.consents (
  id bigint generated always as identity primary key,
  profile_id uuid references public.profiles (id) on delete set null,
  discord_id text, version text not null, given_at timestamptz not null default now(), withdrawn_at timestamptz
);
create index on private.consents (profile_id);

create function public.accept_terms(p_version text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception 'Профиль не найден'; end if;
  if p_version is null or p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Неверный запрос'; end if;
  if me.agreed_version = p_version then return me.agreed_at; end if;
  update public.profiles set agreed_at = now(), agreed_version = p_version where id = me.id;
  insert into private.consents (profile_id, discord_id, version) values (me.id, me.discord_id, p_version);
  return now();
end $$;

-- Сеансы в Rust. Пишет только функция sessions, читают только админы
create table public.play_sessions (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  addr text, server text,
  started_at timestamptz not null default now(), seen_at timestamptz not null default now(), ended_at timestamptz
);
create index on public.play_sessions (player_id, started_at desc);
create unique index on public.play_sessions (player_id) where ended_at is null;
alter table public.play_sessions enable row level security;
revoke all on public.play_sessions from anon, authenticated;
grant all on public.play_sessions to service_role;

-- Обращения к администрации. Пишут и читают только через функции ниже
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('bug', 'question', 'idea', 'complaint', 'data', 'withdraw', 'other')),
  subject text not null check (length(btrim(subject)) between 1 and 120),
  status text not null default 'new' check (status in ('new', 'work', 'closed')),
  user_unread boolean not null default false, staff_unread boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.ticket_messages (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  author_name text not null default '', author_avatar text, staff boolean not null,
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index on public.tickets (profile_id);
create index on public.ticket_messages (ticket_id, id);
create index on public.ticket_messages (author_id);
alter table public.tickets enable row level security;
alter table public.ticket_messages enable row level security;
revoke all on public.tickets, public.ticket_messages from anon, authenticated;
grant select on public.tickets to authenticated;
grant all on public.tickets, public.ticket_messages to service_role;
create policy "свои или админ" on public.tickets for select to authenticated using (profile_id = (select auth.uid()) or (select private.is_admin()));
alter publication supabase_realtime add table public.tickets;

create function private.ticket_say(p_ticket uuid, p_body text, p_staff boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid());
  if (select count(*) from public.ticket_messages where author_id = me.id and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'Слишком много сообщений подряд. Подожди минуту';
  end if;
  insert into public.ticket_messages (ticket_id, author_id, author_name, author_avatar, staff, body)
  values (p_ticket, me.id, coalesce((select nick from public.discord_members where id = me.discord_id), me.display_name, ''),
    coalesce((select avatar_url from public.discord_members where id = me.discord_id), me.avatar_url), p_staff, btrim(p_body));
end $$;

create function public.ticket_open(p_kind text, p_subject text, p_body text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare made uuid;
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid())) then raise exception 'Профиль не найден'; end if;
  if (select count(*) from public.tickets where profile_id = (select auth.uid()) and status <> 'closed') >= 5 then
    raise exception 'У тебя уже пять открытых тикетов. Дождись ответа или закрой лишние';
  end if;
  insert into public.tickets (profile_id, kind, subject) values ((select auth.uid()), p_kind, btrim(p_subject)) returning id into made;
  perform private.ticket_say(made, p_body, false);
  return made;
end $$;

-- Ответ автора открывает закрытый тикет снова, ответ админа берёт новый в работу
create function public.ticket_reply(p_ticket uuid, p_body text) returns void
language plpgsql security definer set search_path = ''
as $$
declare t public.tickets; own boolean;
begin
  select * into t from public.tickets where id = p_ticket for update;
  own := t.profile_id = (select auth.uid());
  if t.id is null or not (own or private.is_admin()) then raise exception 'Тикет не найден'; end if;
  perform private.ticket_say(t.id, p_body, not own);
  update public.tickets set updated_at = now(), user_unread = not own, staff_unread = own,
    status = case when own and status = 'closed' then 'new' when not own and status = 'new' then 'work' else status end where id = t.id;
end $$;

-- Автор может только закрыть свой тикет, админ ставит любой статус
create function public.ticket_status(p_ticket uuid, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare t public.tickets;
begin
  select * into t from public.tickets where id = p_ticket for update;
  if t.id is null or not (private.is_admin() or (t.profile_id = (select auth.uid()) and p_status = 'closed')) then raise exception 'Тикет не найден'; end if;
  if t.kind = 'withdraw' and p_status = 'closed' and t.profile_id <> (select auth.uid()) then
    raise exception 'Сначала отзови согласие по этому тикету. Сам человек может закрыть его, если передумал';
  end if;
  update public.tickets set status = p_status, updated_at = now(), staff_unread = false,
    user_unread = user_unread or (t.profile_id <> (select auth.uid()) and p_status is distinct from t.status) where id = t.id;
end $$;

create function public.ticket_seen(p_ticket uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.tickets set user_unread = user_unread and profile_id <> (select auth.uid()), staff_unread = staff_unread and not (private.is_admin() and profile_id <> (select auth.uid()))
  where id = p_ticket and (profile_id = (select auth.uid()) or private.is_admin()) and (user_unread or staff_unread)
$$;

create function public.tickets_list() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('mine', t.profile_id = (select auth.uid()),
      'unread', case when t.profile_id = (select auth.uid()) then t.user_unread else t.staff_unread end,
      'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.author_name, 'avatar', m.author_avatar, 'staff', m.staff, 'body', m.body, 'at', m.created_at) order by m.id)
        from public.ticket_messages m where m.ticket_id = t.id)) order by t.updated_at desc), '[]')
  from (select * from public.tickets where profile_id = (select auth.uid()) or private.is_admin() order by (status = 'closed'), updated_at desc limit 200) t
$$;

-- Выполняет просьбу из тикета: стирает историю игры и снимает согласие
create function public.withdraw_terms(p_ticket uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare t public.tickets; pr public.profiles;
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  select * into t from public.tickets where id = p_ticket and kind = 'withdraw' for update;
  if not found then raise exception 'Тикет не найден'; end if;
  if t.status = 'closed' then raise exception 'Тикет уже закрыт'; end if;
  select * into pr from public.profiles where id = t.profile_id for update;
  delete from public.play_sessions s using public.players p, public.players m
  where s.player_id = p.id and m.steam_id = pr.steam_id and (p.id = m.id or p.main_id = m.id);
  update public.profiles set agreed_at = null, agreed_version = null where id = pr.id;
  update private.consents set withdrawn_at = now() where profile_id = pr.id and withdrawn_at is null;
  perform private.ticket_say(t.id, 'Согласие отозвано, история игры на серверах удалена.', true);
  update public.tickets set status = 'closed', updated_at = now(), user_unread = true, staff_unread = false where id = t.id;
end $$;

-- Кого записываем: сам привязал Steam, дал согласие и состоит в клане. Дополнительные аккаунты идут вместе с основным
create function private.play_watched() returns table (id uuid, steam_id text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.steam_id from public.players p
  join public.players m on m.id = coalesce(p.main_id, p.id)
  join public.profiles pr on pr.steam_id = m.steam_id
  where pr.agreed_at is not null and p.side = 'clan'
    -- Попросил отозвать согласие: запись останавливаем сразу, не дожидаясь админа
    and not exists (select 1 from public.tickets t where t.profile_id = pr.id and t.kind = 'withdraw' and t.status <> 'closed')
$$;
create function public.play_due() returns table (steam_id text)
language sql stable security definer set search_path = ''
as $$ select steam_id from private.play_watched() $$;

-- rows: [{steam_id, rust, addr, name}] по каждому, кого вернул play_due
create function public.play_apply(rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; o public.play_sessions;
begin
  for r in select w.id, d.rust, d.addr, d.name from jsonb_to_recordset(rows) as d(steam_id text, rust boolean, addr text, name text)
    join private.play_watched() w on w.steam_id = d.steam_id
  loop
    select * into o from public.play_sessions where player_id = r.id and ended_at is null for update;
    -- Опрос прерывался: что было в это время, неизвестно, поэтому сеанс закрываем на последней отметке
    if o.id is not null and o.seen_at < now() - interval '10 minutes' then
      update public.play_sessions set ended_at = seen_at where id = o.id;
      o := null;
    end if;
    if r.rust and o.id is not null and (o.addr is not distinct from r.addr or (o.addr is null and o.started_at > now() - interval '10 minutes')) then
      -- Тот же сервер, или человек только что зашёл из меню игры
      update public.play_sessions set seen_at = now(), addr = coalesce(r.addr, addr), server = coalesce(r.name, server) where id = o.id;
    elsif o.id is not null and r.addr is null and o.seen_at > now() - interval '3 minutes' then
      null; -- короткий обрыв или перезаход, ждём
    else
      if o.id is not null then update public.play_sessions set ended_at = seen_at where id = o.id; end if;
      if r.rust then insert into public.play_sessions (player_id, addr, server) values (r.id, r.addr, r.name); end if;
    end if;
  end loop;
  -- Кто отозвал согласие или ушёл из клана, того больше не опрашиваем
  update public.play_sessions set ended_at = seen_at where ended_at is null and seen_at < now() - interval '15 minutes';
end $$;

create function public.play_history(p_player uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare pl public.players; pr public.profiles; ids uuid[];
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  select * into pl from public.players where id = p_player;
  if not found then raise exception 'Этого игрока уже нет в базе'; end if;
  select p.* into pr from public.profiles p join public.players m on m.steam_id = p.steam_id where m.id = coalesce(pl.main_id, pl.id);
  -- В карточке основного показываем все аккаунты человека, в карточке дополнительного только его
  ids := array(select id from public.players where id = pl.id or main_id = pl.id);
  return jsonb_build_object('linked', pr.id is not null, 'since', pr.agreed_at,
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'player_id', s.player_id, 'addr', s.addr, 'server', s.server, 'from', s.started_at, 'to', s.seen_at, 'live', s.ended_at is null) order by s.started_at desc), '[]')
      from public.play_sessions s where s.player_id = any (ids) and s.seen_at > now() - interval '60 days' and s.seen_at - s.started_at >= interval '1 minute'),
    'servers', (select coalesce(jsonb_agg(t order by t.minutes desc), '[]') from (
      select s.addr, (array_agg(s.server order by s.started_at desc) filter (where s.server is not null))[1] as server,
        round(sum(extract(epoch from s.seen_at - s.started_at)) / 60)::int as minutes, count(*)::int as times, max(s.seen_at) as last
      from public.play_sessions s where s.player_id = any (ids) and s.seen_at - s.started_at >= interval '1 minute' group by s.addr) t));
end $$;

revoke execute on function public.ticket_open(text, text, text), public.ticket_reply(uuid, text), public.ticket_status(uuid, text), public.ticket_seen(uuid), public.tickets_list(), private.ticket_say(uuid, text, boolean),
  public.accept_terms(text), public.withdraw_terms(uuid), public.play_due(), public.play_apply(jsonb), public.play_history(uuid), private.play_watched() from public, anon, authenticated;
grant execute on function public.ticket_open(text, text, text), public.ticket_reply(uuid, text), public.ticket_status(uuid, text), public.ticket_seen(uuid), public.tickets_list(),
  public.accept_terms(text), public.withdraw_terms(uuid), public.play_history(uuid) to authenticated;
grant execute on function public.play_due(), public.play_apply(jsonb) to service_role;

select cron.schedule('spqr-sessions', '* * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/sessions',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  where exists (select 1 from private.play_watched())
$cron$);
select cron.schedule('spqr-sessions-old', '41 3 * * *', $cron$ delete from public.play_sessions where seen_at < now() - interval '12 months' $cron$);
