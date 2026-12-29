-- Штаб: место жительства рядом с паролями и доска планирования
-- home: {square, note, place, by, at}. В Discord не уходит
alter table private.orders add column home jsonb;
create function public.home_set(p_square text, p_note text, p_place uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald(); sq text := upper(btrim(coalesce(p_square, ''))); nt text := btrim(coalesce(p_note, ''));
begin
  if char_length(sq) > 20 or char_length(nt) > 600 then raise exception 'Слишком длинно: квадрат до 20 знаков, пояснение до 600'; end if;
  update private.orders set home = case when sq = '' and nt = '' then null else jsonb_build_object('square', sq, 'note', nt, 'place', p_place, 'by', who, 'at', now()) end where closed_at is null;
  if not found then raise exception 'Сначала напиши указ: место жительства хранится в нём'; end if;
end $$;

-- Карта для планирования: свой скриншот из хранилища ({path}) или карта сервера ({url}, и sharp: крупная картинка без значков). size: размер мира, по нему сайт рисует квадраты
create table private.plans (
  id uuid primary key, title text not null check (char_length(btrim(title)) between 1 and 60), picture jsonb not null, size int check (size between 1000 and 8000),
  author_id uuid references public.profiles (id) on delete set null, by_name text not null, created_at timestamptz not null default now(), gone_at timestamptz
);
-- Каждая пометка лежит отдельно, поэтому несколько человек рисуют сразу и не затирают друг друга
create table private.plan_marks (
  id uuid primary key, plan_id uuid not null references private.plans (id) on delete cascade, kind text not null check (kind in ('place', 'line', 'arrow', 'circle', 'text')),
  data jsonb not null, author_id uuid references public.profiles (id) on delete set null, by_name text not null, created_at timestamptz not null default now(), gone_at timestamptz
);
create index on private.plan_marks (plan_id, created_at) where gone_at is null;

create function private.plan_data(k text, d jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare p jsonb := d -> 'p'; n int; fits boolean; res jsonb;
begin
  if jsonb_typeof(d) is distinct from 'object' or coalesce(d ->> 'c', '') !~ '^[a-f]$' or jsonb_typeof(p) is distinct from 'array' then raise exception 'Неверная пометка'; end if;
  n := jsonb_array_length(p);
  fits := case k when 'line' then n between 4 and 1200 and n % 2 = 0 when 'arrow' then n = 4 when 'circle' then n = 4 else n = 2 end;
  -- Координаты в долях картинки
  if not fits or exists (select 1 from jsonb_array_elements(p) x where jsonb_typeof(x) <> 'number') then raise exception 'Неверная пометка'; end if;
  if exists (select 1 from jsonb_array_elements(p) x where x::text::numeric not between 0 and 1) then raise exception 'Пометка вышла за край карты'; end if;
  res := jsonb_build_object('c', d ->> 'c', 'p', p);
  if k = 'text' then
    if char_length(btrim(coalesce(d ->> 't', ''))) not between 1 and 80 then raise exception 'Надпись: от 1 до 80 знаков'; end if;
    res := res || jsonb_build_object('t', btrim(d ->> 't'));
  elsif k = 'place' then
    if char_length(btrim(coalesce(d ->> 't', ''))) not between 1 and 60 then raise exception 'Назови место: от 1 до 60 знаков'; end if;
    if char_length(coalesce(d ->> 'square', '')) > 20 or char_length(coalesce(d ->> 'note', '')) > 600 then raise exception 'Слишком длинно: квадрат до 20 знаков, пояснение до 600'; end if;
    res := res || jsonb_build_object('t', btrim(d ->> 't'), 'square', upper(btrim(coalesce(d ->> 'square', ''))), 'note', btrim(coalesce(d ->> 'note', '')));
  end if;
  return res;
end $$;

create function public.plans_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_member();
  return jsonb_build_object('can', (select private.is_herald()), 'list', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'picture', p.picture, 'size', p.size, 'by', p.by_name, 'at', p.created_at,
    'marks', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'by', m.by_name) || m.data order by m.created_at, m.id) from private.plan_marks m where m.plan_id = p.id and m.gone_at is null), '[]')) order by p.created_at)
    from private.plans p where p.gone_at is null), '[]'));
end $$;
create function public.plan_add(p_id uuid, p_title text, p_picture jsonb, p_size int) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald(); pic jsonb; fp constant text := '^https://files\.facepunch\.com/rust/map-images/[0-9a-f]{64}/[A-Za-z0-9_.-]{1,250}\.(jpg|png)$';
begin
  perform pg_advisory_xact_lock(815003);
  if exists (select 1 from private.plans where id = p_id) then return p_id; end if;
  if (select count(*) from private.plans where gone_at is null) >= 6 then raise exception 'Не больше 6 карт. Убери старую'; end if;
  if private.good_pictures(array[p_picture ->> 'path'], 1) and split_part(p_picture ->> 'path', '/', 1) = (select auth.uid())::text then pic := jsonb_build_object('path', p_picture ->> 'path');
  elsif p_picture ->> 'url' ~ '^https://content\.rustmaps\.com/maps/[0-9]{1,6}/[0-9a-f]{32}/[a-z_]{1,40}\.(webp|png|jpg)$'
    or p_picture ->> 'url' ~ fp then pic := jsonb_build_object('url', p_picture ->> 'url', 'sharp', case when p_picture ->> 'sharp' ~ fp then p_picture ->> 'sharp' end);
  else raise exception 'Нужна картинка карты'; end if;
  insert into private.plans (id, title, picture, size, author_id, by_name) values (p_id, btrim(p_title), pic, p_size, (select auth.uid()), who);
  return p_id;
end $$;
create function public.plan_name(p_id uuid, p_title text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.need_herald();
  update private.plans set title = btrim(p_title) where id = p_id and gone_at is null;
end $$;
create function public.plan_drop(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.need_herald();
  update private.plans set gone_at = now() where id = p_id and gone_at is null;
end $$;
create function public.mark_put(p_plan uuid, p_id uuid, p_kind text, p_data jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_herald(); d jsonb := private.plan_data(p_kind, p_data);
begin
  perform 1 from private.plans where id = p_plan and gone_at is null for update;
  if not found then raise exception 'Эту карту уже убрали'; end if;
  update private.plan_marks set data = d where id = p_id and plan_id = p_plan and kind = p_kind and gone_at is null;
  if found then return; end if;
  if exists (select 1 from private.plan_marks where id = p_id) then raise exception 'Эту пометку уже стёрли'; end if;
  if (select count(*) from private.plan_marks where plan_id = p_plan and gone_at is null) >= 300 then raise exception 'На карте уже 300 пометок. Сотри лишние'; end if;
  insert into private.plan_marks (id, plan_id, kind, data, author_id, by_name) values (p_id, p_plan, p_kind, d, (select auth.uid()), who);
end $$;
-- Стёртое можно вернуть кнопкой «Отменить»
create function public.marks_hide(p_ids uuid[], p_hide boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.need_herald();
  if cardinality(p_ids) > 300 then raise exception 'Слишком много пометок'; end if;
  update private.plan_marks set gone_at = case when p_hide then now() end where id = any (p_ids);
end $$;

revoke execute on function private.plan_data(text, jsonb) from public, anon, authenticated;
revoke execute on function public.home_set(text, text, uuid), public.plans_board(), public.plan_add(uuid, text, jsonb, int), public.plan_name(uuid, text), public.plan_drop(uuid), public.mark_put(uuid, uuid, text, jsonb), public.marks_hide(uuid[], boolean) from public, anon;
grant execute on function public.home_set(text, text, uuid), public.plans_board(), public.plan_add(uuid, text, jsonb, int), public.plan_name(uuid, text), public.plan_drop(uuid), public.mark_put(uuid, uuid, text, jsonb), public.marks_hide(uuid[], boolean) to authenticated;
