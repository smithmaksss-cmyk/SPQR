-- Кнопки под сбором отвечают видимо: в личке отмечен твой выбор, в чате видно, кто идёт.
-- Сообщения правит отдельная функция meet-view сразу после ответа, откуда бы он ни пришёл: Telegram, Discord или сайт
alter table private.notice_targets add column if not exists face_at timestamptz;
alter table private.notice_targets add column if not exists face_tries int not null default 0;

-- Как сейчас должно выглядеть сообщение. p_who пусто: это чат, а не личка
create or replace function private.meet_face(m private.meets, p_who text, p_kind text, p_max int) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t text := private.meet_text(m, case p_kind when 'remind' then 'remind' else 'invite' end); mine private.meet_answers; c jsonb; tail text := ''; short text;
begin
  select jsonb_build_object('yes', count(*) filter (where answer = 'yes'), 'maybe', count(*) filter (where answer = 'maybe'), 'no', count(*) filter (where answer = 'no')) into c from private.meet_answers where meet_id = m.id;
  short := concat_ws(', ', 'Идут: ' || (c ->> 'yes'), 'может быть: ' || (c ->> 'maybe'), 'не будут: ' || (c ->> 'no'));
  if p_who is not null then
    select * into mine from private.meet_answers where meet_id = m.id and discord_id = p_who;
    if mine.meet_id is not null then
      tail := case mine.answer when 'yes' then '✅ Твой ответ: буду' when 'maybe' then '🤔 Твой ответ: может быть' else '❌ Твой ответ: не буду' end || coalesce(', роль «' || mine.role || '»', '') || E'\n' || short;
    end if;
  elsif c <> '{"yes": 0, "maybe": 0, "no": 0}' then
    -- Последний ответивший стоит первым: человек сразу видит себя
    with a as (select x.answer, row_number() over (partition by x.answer order by x.at desc) i, count(*) over (partition by x.answer) n,
        left(coalesce(nullif(btrim(regexp_replace(d.nick, '\s*\([^)]*\)', '', 'g')), ''), d.nick, 'Участник'), 24) nick
      from private.meet_answers x left join public.discord_members d on d.id = x.discord_id where x.meet_id = m.id)
    select string_agg(line, E'\n' order by o) into tail from (
      select case answer when 'yes' then 1 when 'maybe' then 2 else 3 end o,
        case answer when 'yes' then '✅ Будут' when 'maybe' then '🤔 Может быть' else '❌ Не будут' end || ' (' || max(n) || ')'
        || case when answer = 'no' then '' else ': ' || string_agg(nick, ', ' order by i) filter (where i <= 20) || case when max(n) > 20 then ' и ещё ' || (max(n) - 20) else '' end end line
      from a group by answer) y;
  end if;
  if tail <> '' then
    if char_length(t) + char_length(tail) + 2 > p_max then tail := case when p_who is null then short else split_part(tail, E'\n', 1) end; end if;
    if char_length(t) + char_length(tail) + 2 <= p_max then t := t || E'\n\n' || tail; end if;
  end if;
  return jsonb_build_object('text', t, 'mine', mine.answer, 'count', case when p_who is null then c end);
end $$;

create or replace function private.face_wake() returns void language sql security definer set search_path = '' as $$
  select net.http_post(url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/meet-view', body := '{}'::jsonb, timeout_milliseconds := 5000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token::text from private.discord_state)))
$$;

-- Человек ответил: его письма и сообщения в чатах пора перерисовать
create or replace function private.meet_answered() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.answer, new.role) is not distinct from (old.answer, old.role) then return null; end if;
  update private.notice_targets t set fix = true, face_tries = 0 from private.notices n where n.id = t.notice_id and n.meet_id = new.meet_id and n.kind in ('invite', 'moved', 'remind')
    and t.state = 'sent' and t.msgs is not null and t.erase is null and coalesce(t.erase_at > now(), true) and (t.via like 'chat%' or t.discord_id = new.discord_id);
  if found then perform private.face_wake(); end if;
  return null;
end $$;
create or replace trigger meet_answered after insert or update on private.meet_answers for each row execute function private.meet_answered();

-- Взять сообщения, которые пора перерисовать. Одно сообщение одновременно правит только один запуск
create or replace function public.face_take(p_limit int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  update private.notice_targets t set fix = false from private.notices n left join private.meets m on m.id = n.meet_id where n.id = t.notice_id and t.fix and t.state = 'sent' and (t.face_tries >= 5 or t.msgs is null or not coalesce(private.meet_open(m), false));
  with x as (select t.notice_id, t.discord_id, t.via from private.notice_targets t where t.fix and t.state = 'sent' and t.msgs is not null and t.erase is null and coalesce(t.erase_at > now(), true)
      and (t.face_at is null or t.face_at < now() - interval '1 minute') order by t.via like 'chat%', t.sent_at desc limit p_limit for update skip locked),
    u as (update private.notice_targets t set fix = false, face_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'msgs', u.msgs, 'meet', m.id, 'caption', cardinality(n.pictures) > 0 and jsonb_array_length(u.msgs -> 'm') = 1, 'buttons', coalesce((select d.buttons_at is not null from private.discord_state d limit 1), false))
      || private.meet_face(m, case when u.via not like 'chat%' then u.discord_id end, n.kind, case when u.via in ('discord', 'chat_dc') then 1990 when cardinality(n.pictures) > 0 and jsonb_array_length(u.msgs -> 'm') = 1 then 1020 else 4000 end)) into res
    from u join private.notices n on n.id = u.notice_id join private.meets m on m.id = n.meet_id;
  return coalesce(res, '[]');
end $$;
create or replace function public.face_done(p_notice uuid, p_to text, p_via text, p_ok boolean) returns void language sql security definer set search_path = '' as $$
  update private.notice_targets set face_at = case when p_ok then null else now() - interval '30 seconds' end, fix = fix or not p_ok, face_tries = case when p_ok then 0 else face_tries + 1 end where notice_id = p_notice and discord_id = p_to and via = p_via
$$;

-- Нажатие в Discord: сразу отдаём готовый вид сообщения, чтобы кнопка ответила без задержки
create or replace function public.meet_press(p_who text, p_id uuid, p_answer text, p_chat text, p_msg text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb := public.meet_reply('discord', p_who, p_id, p_answer); t private.notice_targets; k text; m private.meets;
begin
  if not (r ->> 'ok')::boolean then return r; end if;
  select x.* into t from private.notice_targets x join private.notices n on n.id = x.notice_id where n.meet_id = p_id and x.msgs ->> 'c' = p_chat and x.msgs -> 'm' @> to_jsonb(p_msg) limit 1;
  if t.notice_id is null or (t.via = 'discord' and t.discord_id <> p_who) then return r; end if;
  select kind into k from private.notices where id = t.notice_id;
  select * into m from private.meets where id = p_id;
  return r || jsonb_build_object('room', t.via = 'chat_dc', 'face', private.meet_face(m, case when t.via = 'discord' then p_who end, k, 1990));
end $$;

-- Новое письмо тому, кто уже ответил, и новое сообщение в чате тоже показывают ответы
create or replace function private.face_first() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update private.notice_targets t set fix = true, face_tries = 0 from private.notices n where n.id = new.notice_id and t.notice_id = new.notice_id and t.discord_id = new.discord_id and t.via = new.via and n.kind in ('invite', 'moved', 'remind')
    and exists (select 1 from private.meet_answers a where a.meet_id = n.meet_id and (new.via like 'chat%' or a.discord_id = new.discord_id));
  if found then perform private.face_wake(); end if;
  return null;
end $$;
create or replace trigger face_first after update of state on private.notice_targets for each row when (new.state = 'sent' and old.state <> 'sent' and new.msgs is not null) execute function private.face_first();

-- Правку на месте забрала meet-view, здесь остаётся только удаление
create or replace function public.erase_take(p_limit int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  update private.notice_targets set erase = null, tries = tries + 1 where erase = 'busy' and taken_at < now() - interval '5 minutes';
  update private.notice_targets set erase = 'fail', msgs = null where erase is null and msgs is not null and tries >= 5;
  with x as (select t.notice_id, t.discord_id, t.via from private.notice_targets t where t.state = 'sent' and t.msgs is not null and t.erase is null and t.erase_at <= now() order by t.erase_at limit p_limit for update skip locked),
    u as (update private.notice_targets t set erase = 'busy', taken_at = now() from x where t.notice_id = x.notice_id and t.discord_id = x.discord_id and t.via = x.via returning t.*)
  select jsonb_agg(jsonb_build_object('notice', u.notice_id, 'to', u.discord_id, 'via', u.via, 'msgs', u.msgs, 'pics', cardinality(n.pictures), 'op', 'delete', 'meet', null,
    -- Удалить уже нельзя: вместо старого текста остаётся одна короткая строка
    'text', case when m.id is null then 'Сообщение больше не актуально' else case when m.canceled_at is not null then 'Сбор отменён: ' else 'Сбор прошёл: ' end || m.title end)) into res
    from u join private.notices n on n.id = u.notice_id left join private.meets m on m.id = n.meet_id;
  return coalesce(res, '[]');
end $$;

revoke all on function private.meet_face(private.meets, text, text, int), private.face_wake(), private.meet_answered(), private.face_first(), public.face_take(int), public.face_done(uuid, text, text, boolean), public.meet_press(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.face_take(int), public.face_done(uuid, text, text, boolean), public.meet_press(text, uuid, text, text, text) to service_role;

-- Подстраховка: если сервис не ответил, раз в минуту пробуем снова. Рассылке правка больше не нужна
select cron.schedule('spqr-faces', '* * * * *', $c$ select private.face_wake() where exists (select 1 from private.notice_targets where fix and state = 'sent' and msgs is not null and erase is null) $c$);
select cron.schedule('spqr-notices', '* * * * *', $c$
  select net.http_post(
    url := 'https://caevkajdjnblyrrhlvgp.supabase.co/functions/v1/telegram',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from private.discord_state)),
    body := '{"action":"work"}'::jsonb, timeout_milliseconds := 5000)
  where exists (select 1 from private.notice_targets where state = 'busy' or (state = 'wait' and go_at <= now()) or erase = 'busy' or (state = 'sent' and msgs is not null and erase is null and erase_at <= now()))
$c$);

-- Сбор изменили: сообщения о нём перерисовываем сразу, а не через минуту
create or replace function private.meet_changed() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform private.face_wake(); return null; end $$;
create or replace trigger meet_changed after update on private.meets for each row when ((old.title, old.body, old.starts_at, old.roles) is distinct from (new.title, new.body, new.starts_at, new.roles)) execute function private.meet_changed();
revoke all on function private.meet_changed() from public, anon, authenticated;
