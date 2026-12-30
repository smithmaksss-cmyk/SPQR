-- Уведомления без спама: пауза перед отправкой, лимит в личку, тихие часы, одно письмо на человека,
-- а отправленное сайт помнит и сам убирает из лички, когда сбор отменён, прошёл или пришло письмо новее
alter table private.notices add column kind text not null default 'post' check (kind in ('post', 'invite', 'moved', 'remind', 'cancel')),
  add column keep_hours int check (keep_hours between 1 and 47), add column urgent boolean not null default false;
update private.notices set kind = case when body like 'Сбор отменён%' then 'cancel' when body like 'Скоро сбор%' then 'remind' when body like 'Сбор изменился%' then 'moved' else 'invite' end where meet_id is not null;
alter table private.notice_targets add column go_at timestamptz not null default now(), add column sent_at timestamptz,
  -- Номера отправленных сообщений: {c: чат, m: [номера]}. Нужны только, чтобы их убрать, после этого стираются
  add column msgs jsonb, add column erase_at timestamptz, add column erase text check (erase in ('busy', 'done', 'edit', 'fail')), add column fix boolean not null default false, add column tries int not null default 0;
alter table private.notice_targets drop constraint notice_targets_state_check;
alter table private.notice_targets add constraint notice_targets_state_check check (state in ('wait', 'busy', 'sent', 'closed', 'error', 'stop', 'limit', 'dup'));
create index notice_targets_erase on private.notice_targets (erase_at) where msgs is not null;
create index notice_targets_who on private.notice_targets (discord_id);

-- Одному человеку одно письмо: в Telegram, если он привязан и отмечен, иначе в Discord
create or replace function private.targets_of(p jsonb) returns table(id text, via text, name text)
  language sql stable security definer set search_path = '' as $$
  with t as (select distinct x.id, x.via from jsonb_to_recordset(case when jsonb_typeof(p) = 'array' then p else '[]' end) x(id text, via text)),
    tg as (select t.id from t join private.tg_people p on p.discord_id = t.id and p.started where t.via = 'telegram')
  select m.id, t.via, m.nick from t join public.discord_members m on m.id = t.id and private.clan_tier(m.roles) is not null
    where (t.via = 'discord' and t.id not in (select tg.id from tg)) or (t.via = 'telegram' and t.id in (select tg.id from tg))
  union all
  select r.target, r.via, r.title from t join private.my_rooms() r on r.via = t.via and r.id = t.id where t.via in ('chat_dc', 'chat_tg')
$$;

-- Когда уходит письмо. Минута на «отменить отправку». С полуночи до 9:00 МСК в личку не пишем, кроме срочного, напоминаний и сборов этим утром
create function private.go_time(p_via text, p_kind text, p_starts timestamptz, p_urgent boolean) returns timestamptz
  language sql stable set search_path = '' as $$
  select case when p_via like 'chat%' or p_kind = 'remind' or p_urgent or extract(hour from now() at time zone 'Europe/Moscow') >= 9 or p_starts < x.morning + interval '1 hour' then x.soon else x.morning end
  from (select now() + case when p_kind in ('remind', 'cancel') then interval '0' when p_urgent then interval '15 seconds' else interval '1 minute' end as soon,
    (date_trunc('day', now() at time zone 'Europe/Moscow') + interval '9 hours') at time zone 'Europe/Moscow' as morning) x $$;

-- Не больше трёх писем в сутки одному человеку и ни одного повторного. Напоминания, правки и отмены не считаем: они встают на место прошлого письма
create function private.dm_state(p_who text, p_via text, p_kind text, p_body text, p_urgent boolean) returns text
  language sql stable security definer set search_path = '' as $$
  select case when p_via like 'chat%' or p_urgent or p_kind not in ('post', 'invite') then 'wait'
    when p_kind = 'post' and p_body <> '' and exists (select 1 from private.notice_targets t join private.notices n on n.id = t.notice_id
      where t.discord_id = p_who and t.via not like 'chat%' and t.state in ('wait', 'busy', 'sent') and n.kind = 'post' and n.body = p_body and n.created_at > now() - interval '1 day') then 'dup'
    when (select count(*) from private.notice_targets t join private.notices n on n.id = t.notice_id
      where t.discord_id = p_who and t.via not like 'chat%' and t.state in ('wait', 'busy', 'sent') and n.kind in ('post', 'invite') and n.created_at > now() - interval '1 day') >= 3 then 'limit' else 'wait' end $$;
revoke all on function private.go_time(text, text, timestamptz, boolean), private.dm_state(text, text, text, text, boolean) from public, anon, authenticated;

drop function private.meet_send(private.meets, text, jsonb, boolean);
create function private.meet_send(m private.meets, p_kind text, p jsonb, p_told boolean, p_urgent boolean default false) returns integer
  language plpgsql security definer set search_path = '' as $$
declare n uuid := gen_random_uuid(); k int; txt text := private.meet_text(m, p_kind); s jsonb;
begin
  -- Считаем до вставки, чтобы новое письмо не засчиталось само в себя
  select jsonb_agg(jsonb_build_object('id', t.id, 'via', t.via, 'name', t.name, 'state', private.dm_state(t.id, t.via, p_kind, txt, p_urgent), 'go', private.go_time(t.via, p_kind, m.starts_at, p_urgent))) into s
  from private.targets_of(p) t
  where (p_told is null or p_told = exists (select 1 from private.notice_targets o join private.notices x on x.id = o.notice_id where x.meet_id = m.id and o.state not in ('stop', 'limit', 'dup')
      and o.discord_id = t.id and (o.via = t.via or (o.via in ('discord', 'telegram') and t.via in ('discord', 'telegram')))))
    -- Об отмене пишем только тем, кто собирался или уже получил приглашение
    and (p_kind <> 'cancel' or t.via like 'chat%' or exists (select 1 from private.meet_answers a where a.meet_id = m.id and a.discord_id = t.id and a.answer in ('yes', 'maybe'))
      or exists (select 1 from private.notice_targets o join private.notices x on x.id = o.notice_id where x.meet_id = m.id and o.discord_id = t.id and o.state = 'sent'));
  if s is null then return 0; end if;
  insert into private.notices (id, author_id, by_name, body, meet_id, kind, urgent) values (n, m.author_id, m.by_name, txt, m.id, p_kind, p_urgent);
  insert into private.notice_targets (notice_id, discord_id, via, name, state, go_at)
    select n, x.id, x.via, x.name, x.state, x.go from jsonb_to_recordset(s) x(id text, via text, name text, state text, go timestamptz);
  select count(*) into k from private.notice_targets where notice_id = n and state = 'wait';
  return k;
end $$;
revoke all on function private.meet_send(private.meets, text, jsonb, boolean, boolean) from public, anon, authenticated;

create or replace function public.meet_save(p jsonb) returns integer
  language plpgsql security definer set search_path = '' as $$
declare who text := private.need_admin(); m private.meets; old private.meets; r jsonb; roles jsonb := '[]'; at timestamptz; rem int; fresh boolean; t jsonb := coalesce(p -> 'targets', '[]'); hot boolean := coalesce((p ->> 'urgent')::boolean, false);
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
  if fresh then return private.meet_send(m, 'invite', t, null, hot); end if;
  -- Роль убрали из сбора: у тех, кто её занял, ответ остаётся, роль снимаем
  update private.meet_answers a set role = null where a.meet_id = m.id and a.role is not null and not exists (select 1 from jsonb_array_elements(m.roles) x where x ->> 'name' = a.role);
  if (old.title, old.body, old.starts_at, old.roles) is not distinct from (m.title, m.body, m.starts_at, m.roles) then return private.meet_send(m, 'invite', t, null, hot); end if;
  -- Уже отправленные приглашения молча правим на месте, без нового звука. Ещё не ушедшие отправятся сразу с новым текстом
  update private.notices n set body = private.meet_text(m, n.kind) where n.meet_id = m.id and n.kind in ('invite', 'moved') and exists (select 1 from private.notice_targets x where x.notice_id = n.id and x.state = 'wait');
  update private.notice_targets x set fix = true from private.notices n where n.id = x.notice_id and n.meet_id = m.id and n.kind <> 'cancel' and x.state in ('sent', 'busy') and x.erase is null
    and (x.state = 'busy' or x.msgs is not null);
  update private.notice_targets x set erase_at = m.starts_at + interval '3 hours' from private.notices n where n.id = x.notice_id and n.meet_id = m.id and n.kind <> 'cancel' and x.via not like 'chat%' and x.msgs is not null and x.erase is null and x.erase_at > now();
  -- Кого уже звали, узнают, что сбор изменился. Новым приходит обычное приглашение. Порядок важен: после первого письма человек считается позванным
  rem := private.meet_send(m, 'moved', t, true, hot);
  return rem + private.meet_send(m, 'invite', t, false, hot);
end $$;

create or replace function public.meet_cancel(p_id uuid, p_targets jsonb) returns integer
  language plpgsql security definer set search_path = '' as $$
declare m private.meets; k int;
begin
  perform private.need_admin();
  update private.meets set canceled_at = now() where id = p_id and canceled_at is null and starts_at > now() - interval '3 hours' returning * into m;
  if m.id is null then raise exception 'Этот сбор уже прошёл или отменён'; end if;
  -- Ещё не ушедшие приглашения останавливаем, иначе человек получит их после отмены
  update private.notice_targets t set state = 'stop' from private.notices n where n.id = t.notice_id and n.meet_id = m.id and t.state = 'wait';
  k := private.meet_send(m, 'cancel', p_targets, null);
  -- Приглашения и напоминания убираем отовсюду: и из лички, и из чатов
  update private.notice_targets t set erase_at = now() from private.notices n where n.id = t.notice_id and n.meet_id = m.id and n.kind <> 'cancel' and t.msgs is not null and t.erase is null;
  return k;
end $$;

drop function public.notice_create(uuid, text, text[], jsonb);
create function public.notice_create(p_id uuid, p_body text, p_pictures text[], p_targets jsonb, p_opts jsonb default '{}') returns integer
  language plpgsql security definer set search_path = '' as $$
declare who text := private.need_admin(); me uuid := (select auth.uid()); n int; txt text := btrim(coalesce(p_body, '')); hot boolean := coalesce((p_opts ->> 'urgent')::boolean, false); keep int := nullif(p_opts ->> 'keep', '')::int; s jsonb;
begin
  -- Повторное нажатие той же рассылки ничего не отправит второй раз
  if exists (select 1 from private.notices where id = p_id) then return 0; end if;
  if exists (select 1 from private.notice_targets where state = 'busy' or (state = 'wait' and go_at <= now())) then raise exception 'Предыдущая рассылка ещё идёт. Дождись её или останови'; end if;
  if exists (select 1 from unnest(coalesce(p_pictures, '{}')) x where x !~ ('^' || me::text || '/[0-9a-f-]{36}\.jpg$')) then raise exception 'Неверная картинка'; end if;
  if jsonb_typeof(p_targets) <> 'array' or jsonb_array_length(p_targets) = 0 then raise exception 'Не выбран ни один получатель'; end if;
  if jsonb_array_length(p_targets) > 600 then raise exception 'Слишком много получателей'; end if;
  select jsonb_agg(jsonb_build_object('id', t.id, 'via', t.via, 'name', t.name, 'state', private.dm_state(t.id, t.via, 'post', txt, hot), 'go', private.go_time(t.via, 'post', null, hot))) into s from private.targets_of(p_targets) t;
  if s is null then raise exception 'Никому из выбранных написать нельзя'; end if;
  insert into private.notices (id, author_id, by_name, body, pictures, kind, keep_hours, urgent) values (p_id, me, who, txt, coalesce(p_pictures, '{}'), 'post', keep, hot);
  insert into private.notice_targets (notice_id, discord_id, via, name, state, go_at)
    select p_id, x.id, x.via, x.name, x.state, x.go from jsonb_to_recordset(s) x(id text, via text, name text, state text, go timestamptz);
  select count(*) into n from private.notice_targets where notice_id = p_id and state = 'wait';
  if n = 0 then raise exception 'Никому не уйдёт: этим людям сегодня уже писали три раза или это же самое сообщение'; end if;
  return n;
end $$;
revoke all on function public.notice_create(uuid, text, text[], jsonb, jsonb) from public, anon;
grant execute on function public.notice_create(uuid, text, text[], jsonb, jsonb) to authenticated;

create or replace function public.rooms_post(p_id uuid, p_body text, p_pictures text[], p_rooms jsonb) returns integer
  language plpgsql security definer set search_path = '' as $$
declare who text := private.need_admin(); me uuid := (select auth.uid()); n int; r jsonb := private.rooms_of(p_rooms);
begin
  if exists (select 1 from private.notices where id = p_id) then return 0; end if;
  if r = '[]' then raise exception 'Выбери хотя бы один чат'; end if;
  if exists (select 1 from unnest(coalesce(p_pictures, '{}')) x where x !~ ('^' || me::text || '/[0-9a-f-]{36}\.jpg$')) then raise exception 'Неверная картинка'; end if;
  insert into private.notices (id, author_id, by_name, body, pictures) values (p_id, me, who, btrim(coalesce(p_body, '')), coalesce(p_pictures, '{}'));
  insert into private.notice_targets (notice_id, discord_id, via, name, go_at) select p_id, x.id, x.via, x.title, private.go_time(x.via, 'post', null, false) from jsonb_to_recordset(r) x(via text, id text, title text);
  get diagnostics n = row_count;
  return n;
end $$;

/* ---------- Очередь отправки ---------- */
create or replace function public.notice_take(p_limit integer) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  update private.notice_targets set state = 'error' where state = 'busy' and taken_at < now() - interval '5 minutes';
  perform pg_advisory_xact_lock(815001);
  if exists (select 1 from private.notice_targets where state = 'busy') then return '[]'; end if;
  -- Пока письмо ждало, человек мог выйти из клана, а сбор начаться или отмениться
  update private.notice_targets t set state = 'stop' from private.notices n where n.id = t.notice_id and t.state = 'wait' and t.go_at <= now()
    and ((t.via in ('discord', 'telegram') and not exists (select 1 from public.discord_members d where d.id = t.discord_id and private.clan_tier(d.roles) is not null))
      or (n.kind in ('invite', 'moved', 'remind') and exists (select 1 from private.meets m where m.id = n.meet_id and (m.canceled_at is not null or m.starts_at < now()))));
  with x as (
      select t.notice_id, t.discord_id, t.via from private.notice_targets t join private.notices n on n.id = t.notice_id where t.state = 'wait' and t.go_at <= now() order by t.via like 'chat%' desc, n.created_at, t.via desc, t.name limit p_limit),
    u as (update private.notice_targets t set state = 'busy', taken_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'tg_id', p.tg_id::text, 'started', coalesce(p.started, false), 'body', n.body, 'pictures', n.pictures,
    'meet', (select m.id from private.meets m where m.id = n.meet_id and private.meet_open(m)))) into res
    from u join private.notices n on n.id = u.notice_id left join private.tg_people p on p.discord_id = u.discord_id and u.via = 'telegram';
  return coalesce(res, '[]');
end $$;

drop function public.notice_done(uuid, text, text, text);
create function public.notice_done(p_notice uuid, p_to text, p_via text, p_state text, p_msgs jsonb default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n private.notices; m private.meets; lone boolean := p_via not like 'chat%'; off timestamptz;
begin
  select * into n from private.notices where id = p_notice;
  select * into m from private.meets where id = n.meet_id;
  off := case when m.canceled_at is not null and n.kind <> 'cancel' then now()
    when not lone then null
    -- Telegram даёт боту удалить своё письмо только в первые двое суток
    when n.kind = 'cancel' then least(greatest(m.starts_at, now()) + interval '3 hours', now() + interval '47 hours')
    when m.id is not null then m.starts_at + interval '3 hours'
    else now() + make_interval(hours => n.keep_hours) end;
  update private.notice_targets set state = p_state, sent_at = case when p_state = 'sent' then now() end, msgs = case when p_state = 'sent' then p_msgs end, erase_at = case when p_state = 'sent' then off end
    where notice_id = p_notice and discord_id = p_to and via = p_via and state = 'busy';
  -- Пришло новое письмо о том же сборе: прошлое у этого человека убираем, чтобы висело только одно
  if found and p_state = 'sent' and m.id is not null then
    update private.notice_targets o set erase_at = now() from private.notices x where x.id = o.notice_id and x.meet_id = m.id and x.id <> n.id and x.created_at <= n.created_at and o.discord_id = p_to
      and (o.via = p_via or (lone and o.via in ('discord', 'telegram'))) and o.msgs is not null and o.erase is null;
  end if;
end $$;

/* ---------- Очередь уборки ---------- */
create function public.erase_take(p_limit integer) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  update private.notice_targets set erase = null, tries = tries + 1 where erase = 'busy' and taken_at < now() - interval '5 minutes';
  -- Поправить на месте не вышло: оставляем как есть, но убрать потом всё равно сможем
  update private.notice_targets set fix = false, tries = 0 where erase is null and fix and tries >= 5 and coalesce(erase_at > now(), true);
  update private.notice_targets set erase = 'fail', msgs = null where erase is null and msgs is not null and tries >= 5;
  with x as (select t.notice_id, t.discord_id, t.via from private.notice_targets t where t.state = 'sent' and t.msgs is not null and t.erase is null and (t.erase_at <= now() or t.fix) order by t.erase_at nulls last limit p_limit for update skip locked),
    u as (update private.notice_targets t set erase = 'busy', taken_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'msgs', u.msgs, 'pics', cardinality(n.pictures), 'op', case when u.erase_at <= now() then 'delete' else 'edit' end,
    'meet', case when u.erase_at <= now() then null when private.meet_open(m) then m.id end,
    -- Удалить уже нельзя: вместо старого текста остаётся одна короткая строка
    'text', case when coalesce(u.erase_at > now(), true) then private.meet_text(m, case n.kind when 'remind' then 'remind' else 'invite' end)
      when m.id is null then 'Сообщение больше не актуально' else case when m.canceled_at is not null then 'Сбор отменён: ' else 'Сбор прошёл: ' end || m.title end)) into res
    from u join private.notices n on n.id = u.notice_id left join private.meets m on m.id = n.meet_id;
  return coalesce(res, '[]');
end $$;
-- done: удалено, edit: заменено строкой, fixed: поправлено на месте, retry: ещё раз позже, fail: не вышло
create function public.erase_done(p_notice uuid, p_to text, p_via text, p_how text) returns void
  language sql security definer set search_path = '' as $$
  update private.notice_targets set erase = case when p_how in ('fixed', 'retry') then null else p_how end, fix = case when p_how = 'fixed' then false else fix end,
    msgs = case when p_how in ('fixed', 'retry') then msgs end, tries = case when p_how = 'retry' then tries + 1 when p_how = 'fixed' then 0 else tries end,
    -- Сервис не ответил: пробуем снова через 5, 10, 15 минут
    erase_at = case when p_how = 'retry' and erase_at <= now() then now() + (tries + 1) * interval '5 minutes' else erase_at end
  where notice_id = p_notice and discord_id = p_to and via = p_via and erase = 'busy' $$;
revoke all on function public.notice_done(uuid, text, text, text, jsonb), public.erase_take(integer), public.erase_done(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.notice_done(uuid, text, text, text, jsonb), public.erase_take(integer), public.erase_done(uuid, text, text, text) to service_role;

/* ---------- Для сайта ---------- */
-- Убрать у всех: что не ушло, останавливаем, что ушло, удаляем
create function public.notice_recall(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare a int; b int;
begin
  perform private.need_admin();
  update private.notice_targets set state = 'stop' where notice_id = p_id and state = 'wait';
  get diagnostics a = row_count;
  update private.notice_targets set erase_at = now() where notice_id = p_id and state = 'sent' and msgs is not null and erase is null;
  get diagnostics b = row_count;
  return jsonb_build_object('stopped', a, 'erasing', b);
end $$;
-- Что сейчас ждёт отправки, по одной строке на сбор или сообщение
create function public.notices_out() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.first_at) from (
    select coalesce(n.meet_id, n.id) id, array_agg(distinct n.id) filter (where t.state = 'wait') ids, coalesce(max(m.title), left(max(n.body), 60)) title, bool_or(n.meet_id is not null) meet, max(n.by_name) by_name,
      count(*) filter (where t.state = 'wait' and t.via not like 'chat%') dm, count(*) filter (where t.state = 'wait' and t.via like 'chat%') rooms,
      min(t.go_at) filter (where t.state = 'wait') first_at, max(t.go_at) filter (where t.state = 'wait') last_at,
      coalesce(jsonb_agg(distinct t.name) filter (where t.state = 'limit'), '[]') over_limit, coalesce(jsonb_agg(distinct t.name) filter (where t.state = 'dup'), '[]') dup
    from private.notices n join private.notice_targets t on t.notice_id = n.id left join private.meets m on m.id = n.meet_id
    where n.id in (select w.notice_id from private.notice_targets w where w.state = 'wait') and n.kind <> 'remind' group by 1) x where x.first_at is not null), '[]');
end $$;
create or replace function public.notices_list() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_admin();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
    select n.id, n.by_name, n.body, n.pictures, n.created_at at, n.kind, n.keep_hours, n.urgent, (select min(t.go_at) from private.notice_targets t where t.notice_id = n.id and t.state = 'wait') go_at,
      (select jsonb_agg(jsonb_build_object('id', t.discord_id, 'name', t.name, 'via', t.via, 'state', t.state, 'erase', t.erase, 'can', t.msgs is not null and t.erase is null, 'off', t.erase_at) order by t.name, t.via) from private.notice_targets t where t.notice_id = n.id) targets
    from private.notices n order by n.created_at desc limit 30) x), '[]');
end $$;
revoke all on function public.notice_recall(uuid), public.notices_out() from public, anon;
grant execute on function public.notice_recall(uuid), public.notices_out() to authenticated;

create or replace function public.meets_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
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
          left join private.my_rooms() r on r.via = t.via and r.target = t.discord_id where n.meet_id = m.id and t.state not in ('stop', 'limit', 'dup') and (t.via in ('discord', 'telegram') or r.id is not null)), '[]') end told
      from private.meets m order by m.starts_at desc limit 60) x), '[]'),
    'me', me,
    'rooms', case when adm then coalesce((select jsonb_agg(jsonb_build_object('via', r.via, 'id', r.id, 'title', r.title)) from private.my_rooms() r), '[]') end,
    'reach', case when adm then coalesce((select jsonb_agg(p.discord_id) from private.tg_people p where p.started and p.discord_id is not null), '[]') end);
end $$;

select cron.schedule('spqr-notices', '* * * * *', $cron$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/telegram',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"work"}'::jsonb, timeout_milliseconds := 5000)
  where exists (select 1 from private.notice_targets where state = 'busy' or (state = 'wait' and go_at <= now()) or erase = 'busy' or (state = 'sent' and msgs is not null and erase is null and (erase_at <= now() or fix)))
$cron$);

/* ---------- Карточка человека в «Доступе» ---------- */
create function public.person_card(p_who uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_admin();
  return (select jsonb_build_object('made', p.created_at, 'agreed', p.agreed_at, 'google', exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = 'google'),
    'site', (select max(greatest(e.created_at, e.refreshed_at at time zone 'utc')) from auth.sessions e where e.user_id = p.id),
    'tg', (select jsonb_build_object('id', t.tg_id::text, 'name', t.name, 'username', t.username, 'started', t.started, 'chats', (select coalesce(jsonb_agg(c.title order by c.title), '[]') from private.tg_seats s join private.tg_chats c on c.chat_id = s.chat_id where s.tg_id = t.tg_id and s.inside and c.bot_in))
      from private.tg_people t where t.discord_id = p.discord_id limit 1),
    'seen', (select coalesce(jsonb_object_agg(l.src, jsonb_build_object('at', l.at, 'how', l.how)), '{}') from private.last_seen l where l.profile_id = p.id),
    'meets', (select jsonb_build_object('yes', count(*) filter (where a.answer = 'yes'), 'came', (select count(*) from private.meet_came c where c.discord_id = p.discord_id and c.here)) from private.meet_answers a where a.discord_id = p.discord_id))
  from public.profiles p where p.id = p_who);
end $$;
revoke all on function public.person_card(uuid) from public, anon;
grant execute on function public.person_card(uuid) to authenticated;
