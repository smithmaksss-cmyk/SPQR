-- Штаб: указ на вайп. Пишут его роли из списка, читают граждане, бот публикует указ в канале Discord
create table private.hq (
  id boolean primary key default true check (id), chat_id uuid references public.chats (id) on delete set null,
  author_roles text[] not null default '{}', ping_roles text[] not null default '{}'
);
-- Номера ролей берём из базы по названиям: в открытый код они не попадают
insert into private.hq (chat_id, author_roles, ping_roles)
select (select c.id from public.chats c where c.tab order by c.sort limit 1),
  coalesce((select array_agg(r.id) from public.discord_roles r where r.id = s.senate_role_id or lower(r.name) in ('диктатор', 'первый консул', 'второй консул', 'админ', 'сенатор', 'трибун')), '{}'),
  array_remove(array[s.citizen_role_id, s.senate_role_id], null)
from (select 1) x left join public.settings s on true limit 1;
-- Вкладку «Штаб» занимает страница указа, сам канал остаётся в разделе Discord
update public.chats set tab = false where id = (select chat_id from private.hq);

create table private.orders (
  id uuid primary key, server_name text not null check (char_length(btrim(server_name)) between 1 and 160), server_addr text check (server_addr ~ '^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$'),
  starts_at timestamptz, map jsonb, passes jsonb not null default '[]', goal text not null default '' check (char_length(goal) <= 500), body text not null default '' check (char_length(body) <= 1500),
  pass_discord boolean not null default true, author_id uuid references public.profiles (id) on delete set null, by_name text not null, created_at timestamptz not null default now(),
  edited_at timestamptz, edited_by text, closed_at timestamptz, closed_by text,
  -- Сообщение в Discord. dirty: на сайте уже поправили, а там ещё нет
  channel_id text, message_id text, dirty boolean not null default true, taken_at timestamptz, error text
);
create index on private.orders (created_at desc);

create function private.is_herald() returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select private.is_admin()) or ((select private.is_member()) and exists (select 1 from public.profiles p join public.discord_members m on m.id = p.discord_id, private.hq h
    where p.id = (select auth.uid()) and m.roles && h.author_roles))
$$;
create function private.need_herald() returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.is_herald()) then raise exception 'Указы пишут сенаторы, трибуны, админы и консулы' using errcode = '42501'; end if;
  return private.my_nick();
end $$;

create function public.hq_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare can boolean := (select private.is_herald());
begin
  perform private.need_member();
  return jsonb_build_object('can', can,
    'now', (select to_jsonb(o) - '{author_id,channel_id,message_id,taken_at,dirty,error}'::text[] || jsonb_build_object('posted', o.message_id is not null)
        || case when can then jsonb_build_object('dirty', o.dirty, 'error', o.error) else '{}' end
      from private.orders o where o.closed_at is null order by o.created_at desc limit 1),
    -- Пароли прошлых вайпов никому не показываем
    'old', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select o.id, o.server_name, o.starts_at, o.map, o.goal, o.body, o.by_name, o.created_at, o.closed_at from private.orders o where o.closed_at is not null order by o.created_at desc limit 20) x), '[]'),
    'channel', case when can then (select c.name from private.hq h join public.chats c on c.id = h.chat_id) end,
    'ping', case when can then (select jsonb_agg(r.name order by r.position) from private.hq h join public.discord_roles r on r.id = any (h.ping_roles)) end,
    'servers', case when can then coalesce((select jsonb_agg(jsonb_build_object('name', x.server_name, 'addr', x.server_addr) order by x.at desc) from (
      select o.server_addr, max(o.server_name) server_name, max(o.created_at) at from private.orders o where o.server_addr is not null group by 1 order by 3 desc limit 6) x), '[]') end);
end $$;

create function private.order_map(m jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
begin
  if m is null or jsonb_typeof(m) = 'null' then return null; end if;
  if jsonb_typeof(m) <> 'object' or coalesce(m ->> 'url', '') !~ '^https://rustmaps\.com/map/([0-9a-f]{32}|\d{4}_\d{1,10})$' then raise exception 'Нужна ссылка вида rustmaps.com/map/…'; end if;
  if coalesce(m ->> 'image', '') !~ '^(https://content\.rustmaps\.com/maps/[0-9]{1,6}/[0-9a-f]{32}/[a-z_]{1,40}\.(webp|png|jpg))?$' or coalesce(m ->> 'size', '') !~ '^(\d{4})?$' or coalesce(m ->> 'seed', '') !~ '^\d{0,10}$' then raise exception 'Неверные данные карты'; end if;
  return jsonb_build_object('url', m ->> 'url', 'image', nullif(m ->> 'image', ''), 'size', nullif(m ->> 'size', '')::int, 'seed', nullif(m ->> 'seed', '')::bigint);
end $$;
create function public.order_save(p jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald(); o private.orders; k uuid := (p ->> 'id')::uuid; r jsonb; codes jsonb := '[]'; mp jsonb := private.order_map(p -> 'map');
begin
  perform pg_advisory_xact_lock(815002);
  select * into o from private.orders where id = k;
  -- Повторное нажатие той же формы второй указ не создаёт
  if o.id is not null and (p ->> 'fresh')::boolean then return k; end if;
  if o.id is null and not coalesce((p ->> 'fresh')::boolean, false) then raise exception 'Этого указа больше нет'; end if;
  if o.closed_at is not null then raise exception 'Этот указ уже закрыт'; end if;
  if btrim(coalesce(p ->> 'server_name', '')) = '' then raise exception 'Выбери сервер или впиши название'; end if;
  if jsonb_typeof(coalesce(p -> 'passes', '[]')) <> 'array' or jsonb_array_length(coalesce(p -> 'passes', '[]')) > 8 then raise exception 'Не больше 8 паролей'; end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'passes', '[]')) loop
    if btrim(coalesce(r ->> 'code', '')) = '' or char_length(r ->> 'code') > 40 or char_length(coalesce(r ->> 'name', '')) > 40 then raise exception 'Проверь пароли: название и пароль до 40 знаков'; end if;
    codes := codes || jsonb_build_object('name', btrim(coalesce(r ->> 'name', '')), 'code', btrim(r ->> 'code'));
  end loop;
  if o.id is null then
    -- Действует один указ: прошлый закрывается, а в Discord из него уйдут пароли
    update private.orders set closed_at = now(), closed_by = who, dirty = message_id is not null where closed_at is null;
    insert into private.orders (id, server_name, server_addr, starts_at, map, passes, goal, body, pass_discord, author_id, by_name)
    values (k, btrim(p ->> 'server_name'), nullif(p ->> 'server_addr', ''), nullif(p ->> 'starts_at', '')::timestamptz, mp, codes, btrim(coalesce(p ->> 'goal', '')), btrim(coalesce(p ->> 'body', '')),
      coalesce((p ->> 'pass_discord')::boolean, true), (select auth.uid()), who);
  else
    update private.orders set server_name = btrim(p ->> 'server_name'), server_addr = nullif(p ->> 'server_addr', ''), starts_at = nullif(p ->> 'starts_at', '')::timestamptz, map = mp, passes = codes,
      goal = btrim(coalesce(p ->> 'goal', '')), body = btrim(coalesce(p ->> 'body', '')), pass_discord = coalesce((p ->> 'pass_discord')::boolean, true), edited_at = now(), edited_by = who, dirty = true where id = k;
  end if;
  return k;
end $$;
create function public.order_close(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald();
begin
  update private.orders set closed_at = now(), closed_by = who, dirty = message_id is not null where id = p_id and closed_at is null;
  if not found then raise exception 'Этот указ уже закрыт'; end if;
end $$;

/* ---------- Для бота ---------- */
create function public.hq_can(p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles p left join public.discord_members m on m.id = p.discord_id, private.hq h
    where p.id = p_user and (p.access in ('admin', 'owner') or (p.access = 'viewer' and m.roles && h.author_roles)))
$$;
create function public.hq_member(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.profiles where id = p_user and access in ('viewer', 'admin', 'owner')) $$;
create function public.hq_place() returns jsonb
language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('channel', c.channel_id, 'ping', h.ping_roles, 'guild', (select s.discord_guild_id from public.settings s limit 1)) from private.hq h left join public.chats c on c.id = h.chat_id $$;
-- Берём в работу действующий указ и закрытые, которые надо поправить. p_new: разрешено ли создать новое сообщение
create function public.orders_take(p_new uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare res jsonb;
begin
  perform pg_advisory_xact_lock(815002);
  with x as (update private.orders set taken_at = now() where dirty and (taken_at is null or taken_at < now() - interval '1 minute') and (message_id is not null or (id = p_new and closed_at is null)) returning *)
  select jsonb_agg(to_jsonb(x) - 'author_id' order by x.created_at) into res from x;
  return coalesce(res, '[]');
end $$;
-- p_at: пока отправляли, указ могли снова поправить, тогда он остаётся в очереди
create function public.order_posted(p_id uuid, p_at timestamptz, p_channel text, p_message text, p_error text) returns void
language sql security definer set search_path = ''
as $$
  update private.orders set taken_at = null, error = p_error, channel_id = p_channel, message_id = p_message, dirty = case when p_error is not null then true else coalesce(edited_at, closed_at, created_at) > p_at end where id = p_id
$$;

revoke execute on function private.is_herald(), private.need_herald(), private.order_map(jsonb) from public, anon, authenticated;
revoke execute on function public.hq_board(), public.order_save(jsonb), public.order_close(uuid) from public, anon;
grant execute on function public.hq_board(), public.order_save(jsonb), public.order_close(uuid) to authenticated;
revoke execute on function public.hq_can(uuid), public.hq_member(uuid), public.hq_place(), public.orders_take(uuid), public.order_posted(uuid, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.hq_can(uuid), public.hq_member(uuid), public.hq_place(), public.orders_take(uuid), public.order_posted(uuid, timestamptz, text, text, text) to service_role;
