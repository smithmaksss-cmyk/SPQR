-- Статистика: открытия «Базы игроков» раньше не принимались
create or replace function public.events_push(p_topic text, p_records jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); n int := 0; r jsonb; e jsonb; t timestamptz; had int;
  midnight timestamptz := private.usage_today()::timestamp at time zone 'Europe/Moscow';
begin
  if me is null or p_topic is distinct from 'site.usage.v1' or jsonb_typeof(p_records) is distinct from 'array' or length(p_records::text) > 40000 then return 0; end if;
  -- Владельца и админов нет: они ходят по сайту по работе. Исключённых и тех, кто не принял согласие с этим пунктом, тоже не записываем
  if not exists (select 1 from public.profiles x where x.id = me and x.agreed_version >= '2026-12-31' and coalesce(x.held, x.access) not in ('admin', 'owner') and not private.is_banned(x.steam_id, x.discord_id)) then return 0; end if;
  select count(*) into had from private.events where topic = p_topic and key = me::text and at >= midnight;
  for r in select x from jsonb_array_elements(p_records) x limit 150 loop
    exit when had + n >= 3000;
    e := r -> 'value';
    if coalesce(e ->> 'v', '') <> '1' or coalesce(e ->> 'id', '') !~ '^[0-9a-f-]{36}$' or not coalesce(case e ->> 'type'
        when 'page_view' then e ->> 'name' ~ '^(home|hq|chronicle|discord|chat|wipe|players|youtube|meets|telegram|settings|raid|genes|recycle|cams|enemies|base|auth|tickets|me|apply|support)/[a-z]{2,14}$'
        when 'action' then e ->> 'name' ~ '^[a-z]{2,14}$' when 'visit' then e ->> 'name' in ('phone', 'desk') end, false) then continue; end if;
    -- Часам на чужом компьютере не верим: время не раньше десяти минут назад, не из будущего и не из уже закрытых суток
    begin t := (e ->> 'at')::timestamptz; exception when others then t := now(); end;
    t := least(greatest(coalesce(t, now()), now() - interval '10 minutes', midnight), now());
    insert into private.events (topic, key, value, at) values (p_topic, me::text, jsonb_build_object('id', e ->> 'id', 'v', 1, 'type', e ->> 'type', 'name', e ->> 'name', 'at', t), t)
      on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
