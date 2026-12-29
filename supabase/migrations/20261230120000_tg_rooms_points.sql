/* ---------- Telegram: модерация всех чатов клана ---------- */
-- banned: вернуться не сможет, пока админ не снимет запрет. known_total: сколько в чате людей всего, по ответу Telegram
alter table private.tg_seats add column banned boolean not null default false;
alter table private.tg_chats add column known_total int, add column checked_at timestamptz;
-- Кого, откуда и кто исключил. Имя храним, чтобы запись была понятна и потом
create table private.tg_log (
  id bigint generated always as identity primary key, tg_id bigint not null, name text not null, chat text not null,
  kind text not null check (kind in ('out', 'ban', 'back')), reason text not null default '' check (char_length(reason) <= 300), by_name text not null, at timestamptz not null default now()
);

-- Раньше бот отмечал людей только в основном чате, теперь во всех, где он состоит
create or replace function public.tg_seen(p_chat bigint, p_rows jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; i private.tg_invites; main boolean := p_chat is not distinct from (select main_chat from private.telegram);
begin
  if not main and not exists (select 1 from private.tg_chats where chat_id = p_chat and bot_in) then return; end if;
  for r in select * from jsonb_to_recordset(p_rows) x(tg_id bigint, name text, username text, inside boolean, boss boolean, link text, banned boolean) loop
    insert into private.tg_people (tg_id, name, username) values (r.tg_id, left(coalesce(r.name, ''), 130), r.username)
      on conflict (tg_id) do update set name = excluded.name, username = excluded.username where excluded.name <> '';
    -- Не сидел и не сидит: такую строку не заводим
    if r.inside or coalesce(r.banned, false) or exists (select 1 from private.tg_seats where chat_id = p_chat and tg_id = r.tg_id) then
      insert into private.tg_seats (chat_id, tg_id, inside, boss, banned) values (p_chat, r.tg_id, r.inside, coalesce(r.boss, false), coalesce(r.banned, false))
        on conflict (chat_id, tg_id) do update set inside = excluded.inside, boss = coalesce(r.boss, private.tg_seats.boss), seen_at = now(),
          banned = case when excluded.inside then false else coalesce(r.banned, private.tg_seats.banned) end;
    end if;
    -- Зашёл по личной одноразовой ссылке: значит, это тот самый человек
    if main and r.inside and r.link is not null then
      update private.tg_invites set state = 'joined' where link_name = r.link and state = 'sent' returning * into i;
      if i.id is not null and not exists (select 1 from private.tg_people where discord_id = i.discord_id) then
        update private.tg_people set discord_id = i.discord_id, linked_how = 'invite', linked_at = now() where tg_id = r.tg_id and discord_id is null;
      end if;
    end if;
  end loop;
end $$;
create or replace function public.tg_state() returns jsonb
language sql stable security definer set search_path = ''
as $$ select to_jsonb(t) || jsonb_build_object('main_chat', t.main_chat::text, 'bot_id', t.bot_id::text, 'site_links', coalesce((select s.site_links from public.settings s), false),
  'dc_buttons', (select d.buttons_at is not null from private.discord_state d limit 1),
  'rooms', coalesce((select jsonb_agg(c.chat_id::text order by c.chat_id) from private.tg_chats c where c.bot_in), '[]')) from private.telegram t $$;

create function public.tg_rooms() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_admin();
  return (select jsonb_build_object('bot', t.bot_username, 'main', t.main_chat::text,
    -- У обычной группы номер короче: запрета на вход в ней нет, Telegram умеет только убрать человека
    'chats', coalesce((select jsonb_agg(jsonb_build_object('id', c.chat_id::text, 'title', c.title, 'can_ban', c.can_ban, 'locks', c.chat_id < -1000000000000, 'total', c.known_total, 'checked_at', c.checked_at) order by c.chat_id = t.main_chat desc, c.title)
      from private.tg_chats c where c.bot_in), '[]'),
    'people', coalesce((select jsonb_agg(x.j order by lower(x.n)) from (select p.name n, jsonb_build_object('tg_id', p.tg_id::text, 'name', p.name, 'username', p.username, 'discord_id', p.discord_id,
        'tier', private.clan_tier(m.roles), 'on_server', m.id is not null, 'in', s.j) j
      from private.tg_people p left join public.discord_members m on m.id = p.discord_id
      join lateral (select jsonb_agg(jsonb_build_object('chat', s.chat_id::text, 'boss', s.boss)) j from private.tg_seats s join private.tg_chats c on c.chat_id = s.chat_id and c.bot_in where s.tg_id = p.tg_id and s.inside) s on s.j is not null) x), '[]'),
    'banned', coalesce((select jsonb_agg(jsonb_build_object('tg_id', p.tg_id::text, 'name', p.name, 'username', p.username, 'discord_id', p.discord_id, 'chat', s.chat_id::text, 'by', s.removed_by, 'at', s.removed_at) order by s.removed_at desc nulls last)
      from private.tg_seats s join private.tg_people p on p.tg_id = s.tg_id join private.tg_chats c on c.chat_id = s.chat_id and c.bot_in where s.banned and not s.inside), '[]'),
    'log', coalesce((select jsonb_agg(to_jsonb(l) - 'tg_id' order by l.at desc, l.id desc) from (select * from private.tg_log order by at desc, id desc limit 50) l), '[]'))
  from private.telegram t);
end $$;

-- Кого и откуда можно исключить: только из чатов бота и только не админов чата
create function public.tg_out_check(p_user uuid, p_tg bigint, p_chats bigint[]) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('by', a.display_name, 'name', p.name, 'chats', coalesce((select jsonb_agg(jsonb_build_object('id', c.chat_id::text, 'title', c.title, 'locks', c.chat_id < -1000000000000,
      'inside', coalesce(s.inside, false), 'boss', coalesce(s.boss, false), 'banned', coalesce(s.banned, false)))
    from private.tg_chats c left join private.tg_seats s on s.chat_id = c.chat_id and s.tg_id = p_tg where c.bot_in and c.chat_id = any (p_chats)), '[]'))
  from public.profiles a join private.tg_people p on p.tg_id = p_tg where a.id = p_user and a.access in ('admin', 'owner')
$$;
create function public.tg_out_done(p_tg bigint, p_chat bigint, p_kind text, p_by text, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind = 'back' then update private.tg_seats set banned = false where tg_id = p_tg and chat_id = p_chat;
  else update private.tg_seats set inside = false, banned = p_kind = 'ban', removed_by = p_by, removed_at = now(), seen_at = now() where tg_id = p_tg and chat_id = p_chat; end if;
  insert into private.tg_log (tg_id, name, chat, kind, reason, by_name)
  select p_tg, p.name, c.title, p_kind, left(coalesce(p_reason, ''), 300), p_by from private.tg_people p, private.tg_chats c where p.tg_id = p_tg and c.chat_id = p_chat;
end $$;
-- Прежняя кнопка «Убрать из чата» закрывает вход, поэтому пишем её туда же
create or replace function public.tg_kicked(p_tg bigint, p_by text) returns void
language sql security definer set search_path = ''
as $$ select public.tg_out_done(p_tg, t.main_chat, case when t.main_chat < -1000000000000 then 'ban' else 'out' end, p_by, 'Больше не гражданин') from private.telegram t $$;
-- Все, кого бот когда-либо встречал: по ним сверяем каждый чат
create function public.tg_known() returns jsonb
language sql stable security definer set search_path = '' as $$ select coalesce(jsonb_agg(tg_id::text), '[]') from private.tg_people $$;
create function public.tg_checked(p_chat bigint, p_total int) returns void
language sql security definer set search_path = '' as $$ update private.tg_chats set known_total = coalesce(p_total, known_total), checked_at = now() where chat_id = p_chat $$;

revoke execute on function public.tg_rooms() from public, anon;
grant execute on function public.tg_rooms() to authenticated;
revoke execute on function public.tg_out_check(uuid, bigint, bigint[]), public.tg_out_done(bigint, bigint, text, text, text), public.tg_known(), public.tg_checked(bigint, int) from public, anon, authenticated;
grant execute on function public.tg_out_check(uuid, bigint, bigint[]), public.tg_out_done(bigint, bigint, text, text, text), public.tg_known(), public.tg_checked(bigint, int) to service_role;

/* ---------- Монументы на карте плана ---------- */
-- world: файл карты, который сервер раздаёт игрокам. Из него один раз берём точки и храним готовыми
create table private.map_points (world text primary key, size int not null, points jsonb not null, made_at timestamptz not null default now());

create or replace function public.plan_add(p_id uuid, p_title text, p_picture jsonb, p_size int) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald(); pic jsonb; fp constant text := '^https://files\.facepunch\.com/rust/map-images/[0-9a-f]{64}/[A-Za-z0-9_.-]{1,250}\.(jpg|png)$';
  wd constant text := '^https://([a-z0-9-]{1,60}\.){1,4}[a-z]{2,20}/[A-Za-z0-9_./%-]+\.map$';
begin
  perform pg_advisory_xact_lock(815003);
  if exists (select 1 from private.plans where id = p_id) then return p_id; end if;
  if (select count(*) from private.plans where gone_at is null) >= 6 then raise exception 'Не больше 6 карт. Убери старую'; end if;
  if private.good_pictures(array[p_picture ->> 'path'], 1) and split_part(p_picture ->> 'path', '/', 1) = (select auth.uid())::text then pic := jsonb_build_object('path', p_picture ->> 'path');
  elsif p_picture ->> 'url' ~ '^https://content\.rustmaps\.com/maps/[0-9]{1,6}/[0-9a-f]{32}/[a-z_]{1,40}\.(webp|png|jpg)$'
    or p_picture ->> 'url' ~ fp then pic := jsonb_build_object('url', p_picture ->> 'url', 'sharp', case when p_picture ->> 'sharp' ~ fp then p_picture ->> 'sharp' end, 'world', case when p_picture ->> 'world' ~ wd and char_length(p_picture ->> 'world') <= 500 then p_picture ->> 'world' end);
  else raise exception 'Нужна картинка карты'; end if;
  insert into private.plans (id, title, picture, size, author_id, by_name) values (p_id, btrim(p_title), pic, p_size, (select auth.uid()), who);
  return p_id;
end $$;
create function public.plan_points(p_plan uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_member();
  return (select m.points from private.plans p join private.map_points m on m.world = p.picture ->> 'world' where p.id = p_plan and p.gone_at is null);
end $$;
create function public.plan_world(p_plan uuid) returns text
language sql stable security definer set search_path = '' as $$ select picture ->> 'world' from private.plans where id = p_plan and gone_at is null $$;
create function public.points_save(p_world text, p_size int, p_points jsonb) returns void
language sql security definer set search_path = ''
as $$ insert into private.map_points (world, size, points) values (p_world, p_size, p_points) on conflict (world) do nothing $$;
revoke execute on function public.plan_points(uuid) from public, anon;
grant execute on function public.plan_points(uuid) to authenticated;
revoke execute on function public.plan_world(uuid), public.points_save(text, int, jsonb) from public, anon, authenticated;
grant execute on function public.plan_world(uuid), public.points_save(text, int, jsonb) to service_role;
