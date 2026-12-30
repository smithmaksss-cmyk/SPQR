-- Через API база не принимает UPDATE без WHERE, поэтому подключение DonationAlerts обрывалось
create or replace function public.da_off() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Нет доступа' using errcode = '42501'; end if;
  update private.da set access = null, refresh = null, state = null, state_till = null, error = null, checked_at = null where id;
end $$;
create or replace function public.da_state(p_state text) returns void language sql security definer set search_path = '' as $$
  update private.da set state = p_state, state_till = now() + interval '10 minutes' where id $$;
create or replace function public.da_keep(p_access text, p_refresh text, p_since bigint) returns void language sql security definer set search_path = '' as $$
  update private.da set access = p_access, refresh = p_refresh, since_id = coalesce(p_since, since_id), error = null where id $$;
create or replace function public.da_import(p_rows jsonb, p_error text) returns int
  language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; w text := (select lower(aim) from private.support); said text; tag text; d text; t timestamptz;
begin
  for r in select x from jsonb_array_elements(coalesce(p_rows, '[]')) x loop
    tag := left(btrim(coalesce(r ->> 'name', '')), 60);
    select case when count(*) = 1 then min(m.id) end into d from public.discord_members m
      where tag <> '' and lower(tag) in (lower(m.nick), lower(m.username), lower(btrim(split_part(m.nick, '(', 1))));
    begin t := (r ->> 'at')::timestamp at time zone 'UTC'; exception when others then t := now(); end;
    said := lower(coalesce(r ->> 'message', ''));
    insert into private.gifts (da_id, discord_id, name, amount, aim, day)
      values ((r ->> 'id')::bigint, d, coalesce(nullif(tag, ''), 'Без имени'), round((r ->> 'amount')::numeric, 2),
        case when position(left(w, greatest(length(w) - 2, 3)) in said) > 0 or (w = 'battlemetrics' and said ~ '(battle|metric|бат+л|метрик|\mбм\M|\mbm\M)') then w end, least((coalesce(t, now()) at time zone 'Europe/Moscow')::date, private.usage_today()))
      on conflict (da_id) do nothing;
    if found then n := n + 1; end if;
    update private.da set since_id = greatest(since_id, (r ->> 'id')::bigint) where id;
  end loop;
  update private.da set checked_at = now(), error = left(p_error, 200) where id;
  return n;
end $$;
