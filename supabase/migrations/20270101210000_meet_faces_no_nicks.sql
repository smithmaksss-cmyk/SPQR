-- В чатах под сбором только цифры, без ников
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
  elsif c <> '{"yes": 0, "maybe": 0, "no": 0}' then tail := short;
  end if;
  if tail <> '' then
    if char_length(t) + char_length(tail) + 2 > p_max then tail := split_part(tail, E'\n', 1); end if;
    if char_length(t) + char_length(tail) + 2 <= p_max then t := t || E'\n\n' || tail; end if;
  end if;
  return jsonb_build_object('text', t, 'mine', mine.answer, 'count', case when p_who is null then c end);
end $$;
