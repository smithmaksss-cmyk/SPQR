-- База игроков: карточки тех, кого клан встречал. Читают те же роли, что видят канал в Discord, и админы сайта. Меняют админы
create table private.known_access (one boolean primary key default true check (one), roles text[] not null default '{}');
insert into private.known_access default values;
create table private.known_people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  steam_id text unique check (steam_id ~ '^7656119\d{10}$'),
  bm_id text check (bm_id ~ '^\d{1,15}$'),
  accounts jsonb not null default '[]' check (private.accounts_ok(accounts)),
  nicks text[] not null default '{}' check (cardinality(nicks) <= 60),
  notes text not null default '' check (char_length(notes) <= 10000),
  steam_name text, avatar_url text, noted_at date not null default current_date, added_by text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table private.known_access enable row level security;
alter table private.known_people enable row level security;
revoke all on private.known_access, private.known_people from public, anon, authenticated;

create function private.sees_known() returns boolean
  language sql stable security definer set search_path = '' as $$
  select (select private.is_admin()) or ((select private.is_member()) and exists (select 1 from public.profiles p join public.discord_members m on m.id = p.discord_id, private.known_access a
    where p.id = (select auth.uid()) and m.roles && a.roles))
$$;

-- null: человеку этот раздел закрыт
create function public.known_list() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select case when (select private.sees_known()) then (select coalesce(jsonb_agg(to_jsonb(k) order by k.noted_at desc, k.created_at desc), '[]') from private.known_people k) end
$$;

create function public.known_save(p jsonb) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare who text := private.need_admin(); v_id uuid := (p ->> 'id')::uuid; s text := nullif(btrim(p ->> 'steam_id'), ''); acc jsonb := coalesce(p -> 'accounts', '[]');
  ids text[]; other text; v_nicks text[]; made uuid;
begin
  if nullif(btrim(p ->> 'name'), '') is null then raise exception 'Впиши ник'; end if;
  if not private.accounts_ok(acc) then raise exception 'Проверь дополнительные аккаунты'; end if;
  ids := array_remove(array_append(array(select x ->> 'steam_id' from jsonb_array_elements(acc) x), s), null);
  if (select count(distinct x) from unnest(ids) x) <> cardinality(ids) then raise exception 'Один и тот же Steam указан дважды'; end if;
  select k.name into other from private.known_people k where k.id is distinct from v_id
    and (k.steam_id = any (ids) or exists (select 1 from jsonb_array_elements(k.accounts) x where x ->> 'steam_id' = any (ids))) limit 1;
  if other is not null then raise exception 'Этот Steam уже есть в карточке «%»', other; end if;
  select coalesce(array_agg(n order by i), '{}') into v_nicks from (select left(btrim(x), 80) n, min(o) i from jsonb_array_elements_text(coalesce(p -> 'nicks', '[]')) with ordinality z(x, o) where btrim(x) <> '' group by 1) y;
  if v_id is null then
    insert into private.known_people (name, steam_id, bm_id, accounts, nicks, notes, added_by)
    values (btrim(p ->> 'name'), s, nullif(btrim(p ->> 'bm_id'), ''), acc, v_nicks, coalesce(btrim(p ->> 'notes'), ''), who) returning id into made;
  else
    update private.known_people set name = btrim(p ->> 'name'), bm_id = nullif(btrim(p ->> 'bm_id'), ''), accounts = acc, nicks = v_nicks, notes = coalesce(btrim(p ->> 'notes'), ''),
      steam_name = case when steam_id is not distinct from s then steam_name end, avatar_url = case when steam_id is not distinct from s then avatar_url end, steam_id = s, updated_at = now()
    where id = v_id returning id into made;
    if made is null then raise exception 'Этой карточки уже нет'; end if;
  end if;
  return made;
end $$;

create function public.known_drop(p_id uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_admin();
  delete from private.known_people where id = p_id;
end $$;

-- Ник и аватарку из Steam подставляет функция cards: только там, где их ещё нет. Статус «в сети» не спрашиваем
create function public.cards_due() returns text[]
  language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s), '{}') from (select steam_id s from private.known_people where steam_id is not null and avatar_url is null
    union select steam_id from public.blacklist where steam_id is not null and avatar_url is null limit 100) x
$$;
create function public.cards_apply(rows jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  update private.known_people k set steam_name = d.name, avatar_url = d.avatar from jsonb_to_recordset(rows) d(id text, name text, avatar text) where k.steam_id = d.id and k.avatar_url is null;
  update public.blacklist b set steam_name = coalesce(b.steam_name, d.name), avatar_url = d.avatar from jsonb_to_recordset(rows) d(id text, name text, avatar text) where b.steam_id = d.id and b.avatar_url is null;
end $$;
create function private.cards_ask() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.steam_id is not null and new.avatar_url is null then
    perform net.http_post(url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/cards', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token::text from private.discord_state)));
  end if;
  return null;
end $$;
create trigger cards_ask after insert or update of steam_id on private.known_people for each row execute function private.cards_ask();
create trigger cards_ask after insert or update of steam_id on public.blacklist for each row execute function private.cards_ask();

revoke all on function public.known_list(), public.known_save(jsonb), public.known_drop(uuid), public.cards_due(), public.cards_apply(jsonb), private.sees_known(), private.cards_ask() from public, anon, authenticated;
grant execute on function public.known_list(), public.known_save(jsonb), public.known_drop(uuid) to authenticated;
grant execute on function public.cards_due(), public.cards_apply(jsonb) to service_role;
