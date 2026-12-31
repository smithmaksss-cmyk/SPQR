-- База игроков: добавляют все граждане. Сенат и админы видят и правят всё, гражданин только своё. Удаляет админ
alter table private.known_people add column if not exists author uuid references public.profiles (id) on delete set null;
alter table private.known_people add column if not exists edited_by text;
create index if not exists known_people_author on private.known_people (author);

create or replace function public.known_list() returns jsonb language sql stable security definer set search_path = '' as $$
  select case when (select private.is_member()) then (select coalesce(jsonb_agg(to_jsonb(k) - 'author' || jsonb_build_object('mine', coalesce(k.author = (select auth.uid()), false)) order by k.noted_at desc, k.created_at desc), '[]')
    from private.known_people k where (select private.sees_known()) or k.author = (select auth.uid())) end
$$;
create or replace function public.known_all() returns boolean language sql stable security definer set search_path = '' as $$ select private.sees_known() $$;
revoke all on function public.known_all() from public, anon;
grant execute on function public.known_all() to authenticated;

create or replace function public.known_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); who text; v_all boolean := private.sees_known(); v_id uuid := (p ->> 'id')::uuid; s text := nullif(btrim(p ->> 'steam_id'), ''); acc jsonb := coalesce(p -> 'accounts', '[]');
  ids text[]; other text; v_nicks text[]; made uuid;
begin
  perform private.need_member();
  select coalesce(m.nick, x.display_name) into who from public.profiles x left join public.discord_members m on m.id = x.discord_id where x.id = v_me;
  if nullif(btrim(p ->> 'name'), '') is null then raise exception 'Впиши ник'; end if;
  if not private.accounts_ok(acc) then raise exception 'Проверь дополнительные аккаунты'; end if;
  ids := array_remove(array_append(array(select x ->> 'steam_id' from jsonb_array_elements(acc) x), s), null);
  if (select count(distinct x) from unnest(ids) x) <> cardinality(ids) then raise exception 'Один и тот же Steam указан дважды'; end if;
  select k.name into other from private.known_people k where k.id is distinct from v_id
    and (k.steam_id = any (ids) or exists (select 1 from jsonb_array_elements(k.accounts) x where x ->> 'steam_id' = any (ids))) limit 1;
  if other is not null then
    if v_all then raise exception 'Этот Steam уже есть в карточке «%»', other; end if;
    raise exception 'Этот Steam уже есть в базе';
  end if;
  select coalesce(array_agg(n order by i), '{}') into v_nicks from (select left(btrim(x), 80) n, min(o) i from jsonb_array_elements_text(coalesce(p -> 'nicks', '[]')) with ordinality z(x, o) where btrim(x) <> '' group by 1) y;
  if v_id is null then
    if not private.is_admin() and (select count(*) from private.known_people where author = v_me and created_at > now() - interval '1 day') >= 50 then
      raise exception 'За сутки можно добавить не больше 50 карточек';
    end if;
    insert into private.known_people (name, steam_id, bm_id, accounts, nicks, notes, added_by, author)
    values (btrim(p ->> 'name'), s, nullif(btrim(p ->> 'bm_id'), ''), acc, v_nicks, coalesce(btrim(p ->> 'notes'), ''), who, v_me) returning id into made;
  else
    update private.known_people set name = btrim(p ->> 'name'), bm_id = nullif(btrim(p ->> 'bm_id'), ''), accounts = acc, nicks = v_nicks, notes = coalesce(btrim(p ->> 'notes'), ''), edited_by = who,
      steam_name = case when steam_id is not distinct from s then steam_name end, avatar_url = case when steam_id is not distinct from s then avatar_url end, steam_id = s, updated_at = now()
    where id = v_id and (v_all or author = v_me) returning id into made;
    if made is null then raise exception 'Этой карточки уже нет'; end if;
  end if;
  return made;
end $$;
