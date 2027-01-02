-- Напоминание говорит, через сколько сбор, а дата и время показаны по часам того, кто читает
create or replace function private.meet_when(t timestamptz) returns text language sql stable set search_path = '' as $$
  -- Коротко: метка времени Telegram вмещает до 31 знака. Эту строку видно в журнале, в уведомлении на телефоне и в старых приложениях
  select (array['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'])[extract(isodow from m)::int] || ', ' || extract(day from m)::int || ' '
    || (array['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'])[extract(month from m)::int] || ', ' || to_char(m, 'HH24:MI') || ' МСК'
  from (select t at time zone 'Europe/Moscow' m) x
$$;
create or replace function private.in_time(p_min int) returns text language sql immutable set search_path = '' as $$
  select 'через ' || n || ' ' || case when n % 10 = 1 and n % 100 <> 11 then w[1] when n % 10 between 2 and 4 and n % 100 not between 12 and 14 then w[2] else w[3] end
  from (select case when p_min % 1440 = 0 then p_min / 1440 when p_min % 60 = 0 then p_min / 60 else p_min end n,
    case when p_min % 1440 = 0 then array['день', 'дня', 'дней'] when p_min % 60 = 0 then array['час', 'часа', 'часов'] else array['минуту', 'минуты', 'минут'] end w) x
$$;
create or replace function private.meet_text(m private.meets, p_kind text) returns text language sql stable set search_path = '' as $$
  select left(case p_kind when 'cancel' then 'Сбор отменён: ' when 'moved' then 'Сбор изменился: ' when 'remind' then coalesce('Сбор ' || private.in_time(m.remind), 'Скоро сбор') || ': ' else 'Сбор: ' end || m.title || E'\n' || private.meet_when(m.starts_at)
    || case when p_kind = 'cancel' or m.body = '' then '' else E'\n\n' || m.body end
    || case when p_kind in ('cancel', 'remind') or jsonb_array_length(m.roles) = 0 then ''
       else E'\n\nНужны: ' || (select string_agg((r ->> 'name') || ' (' || (r ->> 'need') || ')', ', ') from jsonb_array_elements(m.roles) r) end, 1800)
$$;
-- Discord сам показывает такую метку по часам читателя. В Telegram время размечает meet-view
create or replace function private.dc_when(p_text text, p_at timestamptz) returns text language sql stable set search_path = '' as $$
  select coalesce(replace(p_text, E'\n' || private.meet_when(p_at), E'\n<t:' || extract(epoch from p_at)::bigint || ':F>'), p_text)
$$;
create or replace function private.face_for(p_via text, p_at timestamptz, p_face jsonb) returns jsonb language sql stable set search_path = '' as $$
  select case when p_via in ('discord', 'chat_dc') then p_face || jsonb_build_object('text', private.dc_when(p_face ->> 'text', p_at)) else p_face end
$$;
create or replace function private.meet_face(m private.meets, p_who text, p_kind text, p_max int) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t text := private.meet_text(m, case when p_kind in ('remind', 'moved') then p_kind else 'invite' end); mine private.meet_answers; c jsonb; tail text := ''; short text;
begin
  select jsonb_build_object('yes', count(*) filter (where answer = 'yes'), 'maybe', count(*) filter (where answer = 'maybe'), 'no', count(*) filter (where answer = 'no')) into c from private.meet_answers where meet_id = m.id;
  short := concat_ws(', ', 'Идут: ' || (c ->> 'yes'), 'может быть: ' || (c ->> 'maybe'), 'не будут: ' || (c ->> 'no'));
  if p_who is not null then
    select * into mine from private.meet_answers where meet_id = m.id and discord_id = p_who;
    if mine.meet_id is not null then
      tail := case mine.answer when 'yes' then '✅ Твой ответ: буду' when 'maybe' then '🤔 Твой ответ: может быть' else '❌ Твой ответ: не буду' end || coalesce(', роль «' || mine.role || '»', '') || E'\n' || short;
    end if;
  elsif c <> '{"yes": 0, "maybe": 0, "no": 0}' then tail := short;
  end if;
  if tail <> '' then
    if char_length(t) + char_length(tail) + 2 > p_max then tail := split_part(tail, E'\n', 1); end if;
    if char_length(t) + char_length(tail) + 2 <= p_max then t := t || E'\n\n' || tail; end if;
  end if;
  return jsonb_build_object('text', t, 'mine', mine.answer, 'count', case when p_who is null then c end);
end $$;
create or replace function public.face_take(p_limit int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  update private.notice_targets t set fix = false from private.notices n left join private.meets m on m.id = n.meet_id where n.id = t.notice_id and t.fix and t.state = 'sent' and (t.face_tries >= 5 or t.msgs is null or not coalesce(private.meet_open(m), false));
  with x as (select t.notice_id, t.discord_id, t.via from private.notice_targets t where t.fix and t.state = 'sent' and t.msgs is not null and t.erase is null and coalesce(t.erase_at > now(), true)
      and (t.face_at is null or t.face_at < now() - interval '1 minute') order by t.via like 'chat%', t.sent_at desc limit p_limit for update skip locked),
    u as (update private.notice_targets t set fix = false, face_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'msgs', u.msgs, 'meet', m.id, 'caption', cardinality(n.pictures) > 0 and jsonb_array_length(u.msgs -> 'm') = 1, 'buttons', coalesce((select d.buttons_at is not null from private.discord_state d limit 1), false),
      'when', jsonb_build_object('text', private.meet_when(m.starts_at), 'unix', extract(epoch from m.starts_at)::bigint))
      || private.face_for(u.via, m.starts_at, private.meet_face(m, case when u.via not like 'chat%' then u.discord_id end, n.kind, case when u.via in ('discord', 'chat_dc') then 1990 when cardinality(n.pictures) > 0 and jsonb_array_length(u.msgs -> 'm') = 1 then 1020 else 4000 end))) into res
    from u join private.notices n on n.id = u.notice_id join private.meets m on m.id = n.meet_id;
  return coalesce(res, '[]');
end $$;
create or replace function public.meet_press(p_who text, p_id uuid, p_answer text, p_chat text, p_msg text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb := public.meet_reply('discord', p_who, p_id, p_answer); t private.notice_targets; k text; m private.meets;
begin
  if not (r ->> 'ok')::boolean then return r; end if;
  select x.* into t from private.notice_targets x join private.notices n on n.id = x.notice_id where n.meet_id = p_id and x.msgs ->> 'c' = p_chat and x.msgs -> 'm' @> to_jsonb(p_msg) limit 1;
  if t.notice_id is null or (t.via = 'discord' and t.discord_id <> p_who) then return r; end if;
  select kind into k from private.notices where id = t.notice_id;
  select * into m from private.meets where id = p_id;
  return r || jsonb_build_object('room', t.via = 'chat_dc', 'face', private.face_for(t.via, m.starts_at, private.meet_face(m, case when t.via = 'discord' then p_who end, k, 1990)));
end $$;
-- В Telegram время размечаем у каждого письма о сборе, в Discord правим только там, где уже есть ответы
create or replace function private.face_first() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update private.notice_targets t set fix = true, face_tries = 0 from private.notices n where n.id = new.notice_id and t.notice_id = new.notice_id and t.discord_id = new.discord_id and t.via = new.via and n.kind in ('invite', 'moved', 'remind')
    and (new.via in ('telegram', 'chat_tg') or exists (select 1 from private.meet_answers a where a.meet_id = n.meet_id and (new.via like 'chat%' or a.discord_id = new.discord_id)));
  if found then perform private.face_wake(); end if;
  return null;
end $$;
create or replace function public.notice_take(p_limit int) returns jsonb language plpgsql security definer set search_path = '' as $$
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
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'tg_id', p.tg_id::text, 'started', coalesce(p.started, false),
    'body', case when u.via in ('discord', 'chat_dc') and m.id is not null then private.dc_when(n.body, m.starts_at) else n.body end, 'pictures', n.pictures,
    'meet', case when private.meet_open(m) then m.id end)) into res
    from u join private.notices n on n.id = u.notice_id left join private.meets m on m.id = n.meet_id left join private.tg_people p on p.discord_id = u.discord_id and u.via = 'telegram';
  return coalesce(res, '[]');
end $$;
revoke all on function private.in_time(int), private.dc_when(text, timestamptz), private.face_for(text, timestamptz, jsonb) from public, anon, authenticated;
