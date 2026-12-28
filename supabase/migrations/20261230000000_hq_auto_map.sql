-- Штаб: карта подставляется в указ сама, когда сервер вайпнулся
-- Кроме RustMaps принимаем картинку, которую Rust сам рисует по карте сервера: у своих карт страницы на RustMaps может не быть
create or replace function private.order_map(m jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare fp constant text := '^https://files\.facepunch\.com/rust/map-images/[0-9a-f]{64}/[A-Za-z0-9_.-]{1,250}\.(jpg|png)$';
begin
  if m is null or jsonb_typeof(m) = 'null' then return null; end if;
  if jsonb_typeof(m) <> 'object' or not (coalesce(m ->> 'url', '') ~ '^https://rustmaps\.com/map/([0-9a-f]{32}|\d{4}_\d{1,10})$' or (m ->> 'url' is null and coalesce(m ->> 'image', '') ~ fp)) then
    raise exception 'Нужна ссылка вида rustmaps.com/map/…'; end if;
  if (coalesce(m ->> 'image', '') !~ '^(https://content\.rustmaps\.com/maps/[0-9]{1,6}/[0-9a-f]{32}/[a-z_]{1,40}\.(webp|png|jpg))?$' and m ->> 'image' !~ fp)
    or coalesce(m ->> 'size', '') !~ '^(\d{4})?$' or coalesce(m ->> 'seed', '') !~ '^\d{0,10}$' then raise exception 'Неверные данные карты'; end if;
  return jsonb_build_object('url', m ->> 'url', 'image', nullif(m ->> 'image', ''), 'size', nullif(m ->> 'size', '')::int, 'seed', nullif(m ->> 'seed', '')::bigint);
end $$;

-- Указ, которому пора искать карту. Берём только карту вайпа, который был не раньше чем за сутки до старта
create function public.order_map_due() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', o.id, 'addr', o.server_addr, 'after', coalesce(o.starts_at, o.created_at) - interval '1 day') from private.orders o
  where o.closed_at is null and o.map is null and o.server_addr is not null and coalesce(o.starts_at, o.created_at) - interval '1 day' <= now() order by o.created_at desc limit 1
$$;
create function public.order_map_set(p_id uuid, p_map jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(815002);
  -- Карту, которую выбрал человек, не трогаем. Уже отправленное сообщение бот поправит, новое не создаст
  update private.orders set map = private.order_map(p_map), dirty = true where id = p_id and closed_at is null and map is null;
  return found;
end $$;
revoke execute on function public.order_map_due(), public.order_map_set(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.order_map_due(), public.order_map_set(uuid, jsonb) to service_role;

select cron.schedule('spqr-hq-map', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/hq',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"tick"}'::jsonb, timeout_milliseconds := 40000)
  where public.order_map_due() is not null
$cron$);
