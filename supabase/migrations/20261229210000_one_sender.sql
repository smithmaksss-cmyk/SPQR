-- Один список получателей для сборов и рассылки: каждый человек и чат отмечен отдельно. Склад без цели, числа вписывают прямо на странице

-- [{id, via}] с сайта в проверенный список: люди только из клана, чаты только те, что открыты самому админу
create function private.targets_of(p jsonb) returns table (id text, via text, name text)
language sql stable security definer set search_path = ''
as $$
  with t as (select distinct x.id, x.via from jsonb_to_recordset(case when jsonb_typeof(p) = 'array' then p else '[]' end) x(id text, via text))
  select m.id, t.via, m.nick from t join public.discord_members m on m.id = t.id and private.clan_tier(m.roles) is not null
    where t.via = 'discord' or (t.via = 'telegram' and exists (select 1 from private.tg_people p where p.discord_id = m.id and p.started))
  union all
  select r.target, r.via, r.title from t join private.my_rooms() r on r.via = t.via and r.id = t.id where t.via in ('chat_dc', 'chat_tg')
$$;

create or replace function public.notice_create(p_id uuid, p_body text, p_pictures text[], p_targets jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); me uuid := (select auth.uid()); n int;
begin
  -- Повторное нажатие той же рассылки ничего не отправит второй раз
  if exists (select 1 from private.notices where id = p_id) then return 0; end if;
  if exists (select 1 from private.notice_targets where state in ('wait', 'busy')) then raise exception 'Предыдущая рассылка ещё идёт. Дождись её или останови'; end if;
  if exists (select 1 from unnest(coalesce(p_pictures, '{}')) x where x !~ ('^' || me::text || '/[0-9a-f-]{36}\.jpg$')) then raise exception 'Неверная картинка'; end if;
  if jsonb_typeof(p_targets) <> 'array' or jsonb_array_length(p_targets) = 0 then raise exception 'Не выбран ни один получатель'; end if;
  if jsonb_array_length(p_targets) > 600 then raise exception 'Слишком много получателей'; end if;
  insert into private.notices (id, author_id, by_name, body, pictures) values (p_id, me, who, btrim(coalesce(p_body, '')), coalesce(p_pictures, '{}'));
  insert into private.notice_targets (notice_id, discord_id, via, name) select p_id, t.id, t.via, t.name from private.targets_of(p_targets) t;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Никому из выбранных написать нельзя'; end if;
  return n;
end $$;

/* ---------- Письма о сборе ---------- */
-- p_told: true тем, кого уже звали, false остальным, null всем из списка
create function private.meet_send(m private.meets, p_kind text, p jsonb, p_told boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare n uuid := gen_random_uuid(); k int;
begin
  insert into private.notices (id, author_id, by_name, body, meet_id) values (n, m.author_id, m.by_name, private.meet_text(m, p_kind), m.id);
  insert into private.notice_targets (notice_id, discord_id, via, name)
    select n, t.id, t.via, t.name from private.targets_of(p) t
    where p_told is null or p_told = exists (select 1 from private.notice_targets o join private.notices x on x.id = o.notice_id where x.meet_id = m.id and x.id <> n and o.state <> 'stop'
      and o.discord_id = t.id and (o.via = t.via or (o.via in ('discord', 'telegram') and t.via in ('discord', 'telegram'))));
  get diagnostics k = row_count;
  if k = 0 then raise exception 'nobody' using errcode = 'SP000'; end if;
  return k;
-- Писать некому: вставка откатывается, пустой записи в истории не остаётся
exception when sqlstate 'SP000' then return 0;
end $$;

-- Новый сбор или правка. p.targets: кому написать. Возвращает, сколько сообщений уйдёт
create or replace function public.meet_save(p jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare who text := private.need_admin(); m private.meets; old private.meets; r jsonb; roles jsonb := '[]'; at timestamptz; rem int; fresh boolean; t jsonb := coalesce(p -> 'targets', '[]');
begin
  select * into old from private.meets where id = (p ->> 'id')::uuid for update;
  fresh := old.id is null;
  -- Повторное нажатие той же формы второй сбор не создаёт
  if not fresh and (p ->> 'fresh')::boolean then return 0; end if;
  if not fresh and old.canceled_at is not null then raise exception 'Этот сбор уже отменён'; end if;
  if jsonb_typeof(t) <> 'array' or jsonb_array_length(t) > 600 then raise exception 'Слишком много получателей'; end if;
  at := (p ->> 'starts_at')::timestamptz;
  if at is null or at < now() or at > now() + interval '1 year' then raise exception 'Время сбора должно быть впереди, не дальше года'; end if;
  if btrim(coalesce(p ->> 'title', '')) = '' then raise exception 'Напиши, что за сбор'; end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'roles', '[]')) loop
    if btrim(coalesce(r ->> 'name', '')) = '' or char_length(r ->> 'name') > 30 or coalesce(r ->> 'need', '') !~ '^[1-9][0-9]?$' then raise exception 'Проверь роли: название до 30 букв и число от 1 до 99'; end if;
    roles := roles || jsonb_build_object('name', btrim(r ->> 'name'), 'need', (r ->> 'need')::int);
  end loop;
  if jsonb_array_length(roles) > 12 then raise exception 'Не больше 12 ролей'; end if;
  if (select count(distinct x ->> 'name') from jsonb_array_elements(roles) x) < jsonb_array_length(roles) then raise exception 'Роли повторяются'; end if;
  rem := nullif(p ->> 'remind', '')::int;
  insert into private.meets as t (id, title, body, starts_at, roles, remind, author_id, by_name, reminded_at)
  values ((p ->> 'id')::uuid, btrim(p ->> 'title'), btrim(coalesce(p ->> 'body', '')), at, roles, rem, (select auth.uid()), who, case when at - make_interval(mins => rem) <= now() then now() end)
  on conflict (id) do update set title = excluded.title, body = excluded.body, starts_at = excluded.starts_at, roles = excluded.roles, remind = excluded.remind,
    reminded_at = case when t.starts_at = excluded.starts_at and t.remind is not distinct from excluded.remind then t.reminded_at else excluded.reminded_at end
  returning * into m;
  if fresh then return private.meet_send(m, 'invite', t, null); end if;
  -- Роль убрали из сбора: у тех, кто её занял, ответ остаётся, роль снимаем
  update private.meet_answers a set role = null where a.meet_id = m.id and a.role is not null and not exists (select 1 from jsonb_array_elements(m.roles) x where x ->> 'name' = a.role);
  if (old.title, old.body, old.starts_at, old.roles) is not distinct from (m.title, m.body, m.starts_at, m.roles) then return private.meet_send(m, 'invite', t, null); end if;
  -- Кого уже звали, узнают, что сбор изменился. Новым приходит обычное приглашение. Порядок важен: после первого письма человек считается позванным
  rem := private.meet_send(m, 'moved', t, true);
  return rem + private.meet_send(m, 'invite', t, false);
end $$;
create function public.meet_cancel(p_id uuid, p_targets jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare m private.meets;
begin
  perform private.need_admin();
  update private.meets set canceled_at = now() where id = p_id and canceled_at is null and starts_at > now() - interval '3 hours' returning * into m;
  if m.id is null then raise exception 'Этот сбор уже прошёл или отменён'; end if;
  -- Ещё не ушедшие приглашения останавливаем, иначе человек получит их после отмены
  update private.notice_targets t set state = 'stop' from private.notices n where n.id = t.notice_id and n.meet_id = m.id and t.state = 'wait';
  return private.meet_send(m, 'cancel', p_targets, null);
end $$;
create or replace function private.meet_tick() returns void
language plpgsql security definer set search_path = ''
as $$
declare m private.meets;
begin
  for m in select * from private.meets where remind is not null and reminded_at is null and canceled_at is null and starts_at > now() and starts_at - make_interval(mins => remind) <= now() for update skip locked loop
    update private.meets set reminded_at = now() where id = m.id;
    perform private.meet_send(m, 'remind', (select jsonb_agg(jsonb_build_object('id', a.discord_id, 'via', case when exists (select 1 from private.tg_people p where p.discord_id = a.discord_id and p.started) then 'telegram' else 'discord' end))
      from private.meet_answers a where a.meet_id = m.id and a.answer in ('yes', 'maybe')), null);
  end loop;
end $$;
-- told: кому и куда о сборе уже писали. Номера чатов переводим в те, что знает сайт
create or replace function public.meets_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare me text := private.need_member(); adm boolean := (select private.is_admin());
begin
  return jsonb_build_object(
    'list', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at) from (
      select m.id, m.title, m.body, m.starts_at, m.roles, m.remind, m.by_name, m.canceled_at, m.created_at,
        coalesce((select jsonb_agg(jsonb_build_object('id', a.discord_id, 'answer', a.answer, 'role', a.role) order by a.at) from private.meet_answers a where a.meet_id = m.id), '[]') answers,
        (select count(*) from private.meet_came c where c.meet_id = m.id and c.here) came_n,
        exists (select 1 from private.meet_came c where c.meet_id = m.id and c.here and c.discord_id = me) i_came,
        case when adm then coalesce((select jsonb_agg(c.discord_id) from private.meet_came c where c.meet_id = m.id and c.here), '[]') end came,
        case when adm then coalesce((select jsonb_agg(distinct jsonb_build_object('via', t.via, 'id', coalesce(r.id, t.discord_id))) from private.notices n join private.notice_targets t on t.notice_id = n.id
          left join private.my_rooms() r on r.via = t.via and r.target = t.discord_id where n.meet_id = m.id and t.state <> 'stop' and (t.via in ('discord', 'telegram') or r.id is not null)), '[]') end told
      from private.meets m order by m.starts_at desc limit 60) x), '[]'),
    'me', me,
    'rooms', case when adm then coalesce((select jsonb_agg(jsonb_build_object('via', r.via, 'id', r.id, 'title', r.title)) from private.my_rooms() r), '[]') end,
    'reach', case when adm then coalesce((select jsonb_agg(p.discord_id) from private.tg_people p where p.started and p.discord_id is not null), '[]') end);
end $$;

/* ---------- Склад ---------- */
create or replace function public.stock_board() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.need_member();
  return jsonb_build_object('stock', coalesce((select jsonb_object_agg(s.item, s.qty) from private.stock s where s.qty > 0), '{}'),
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.at desc, l.id desc) from (select * from private.stock_log where delta <> 0 order by at desc, id desc limit 40) l), '[]'));
end $$;
-- p: {предмет: сколько стало}
create function public.stock_set(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare who text; r record; q int; l private.stock_log;
begin
  perform private.need_member();
  who := private.my_nick();
  if p is null or jsonb_typeof(p) <> 'object' or (select count(*) from jsonb_object_keys(p)) > 30 then raise exception 'Неверные числа'; end if;
  for r in select key item, value v from jsonb_each_text(p) order by key loop
    if coalesce(r.v, '') !~ '^[0-9]{1,8}$' or r.v::int > 10000000 then raise exception 'Число должно быть от 0 до 10 000 000'; end if;
    insert into private.stock (item, qty, by_name) values (r.item, 0, who) on conflict (item) do nothing;
    select qty into q from private.stock where item = r.item for update;
    continue when q = r.v::int;
    update private.stock set qty = r.v::int, by_name = who, at = now() where item = r.item;
    -- Человек правит одно и то же число подряд: в журнале это одна строка
    select * into l from private.stock_log where item = r.item order by id desc limit 1;
    if l.by_name = who and l.at > now() - interval '10 minutes' then
      update private.stock_log set delta = l.delta + r.v::int - q, qty = r.v::int, at = now() where id = l.id;
    else
      insert into private.stock_log (item, delta, qty, by_name) values (r.item, r.v::int - q, r.v::int, who);
    end if;
  end loop;
end $$;
create or replace function private.stock_wipe() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.stock_log (item, delta, qty, by_name) select item, -qty, 0, 'Новый вайп' from private.stock where qty > 0;
  update private.stock set qty = 0, by_name = 'Новый вайп', at = now() where qty > 0;
  return null;
end $$;

drop function public.meet_cancel(uuid, boolean);
drop function private.meet_push(private.meets, text, boolean, boolean);
drop function public.stock_change(text, int);
drop function public.goal_set(text, jsonb, text);
drop table private.raid_goal;
revoke execute on function private.targets_of(jsonb), private.meet_send(private.meets, text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.meet_cancel(uuid, jsonb), public.stock_set(jsonb) from public, anon;
grant execute on function public.meet_cancel(uuid, jsonb), public.stock_set(jsonb) to authenticated;
