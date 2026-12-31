-- Лимиты на комментарии, тикеты и картинки действуют только на обычных участников. Админов сайта они не касаются
create or replace function private.sign_entry() returns trigger language plpgsql security definer set search_path = '' as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid());
  new.author_id := me.id;
  new.author_name := coalesce((select nick from public.discord_members where id = me.discord_id), me.display_name, '');
  new.author_avatar := coalesce((select avatar_url from public.discord_members where id = me.discord_id), me.avatar_url);
  new.created_at := now();
  if tg_table_name = 'chronicle_comments' and not private.is_admin() and
    (select count(*) from public.chronicle_comments where author_id = me.id and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'Слишком много комментариев подряд. Подожди минуту';
  end if;
  return new;
end $$;

create or replace function private.ticket_say(p_ticket uuid, p_body text, p_staff boolean) returns void language plpgsql security definer set search_path = '' as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid());
  if not private.is_admin() and (select count(*) from public.ticket_messages where author_id = me.id and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'Слишком много сообщений подряд. Подожди минуту';
  end if;
  insert into public.ticket_messages (ticket_id, author_id, author_name, author_avatar, staff, body)
  values (p_ticket, me.id, coalesce((select nick from public.discord_members where id = me.discord_id), me.display_name, ''),
    coalesce((select avatar_url from public.discord_members where id = me.discord_id), me.avatar_url), p_staff, btrim(p_body));
end $$;

create or replace function public.ticket_open(p_kind text, p_subject text, p_body text) returns uuid language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid())) then raise exception 'Профиль не найден'; end if;
  if not private.is_admin() then
    if (select count(*) from public.tickets where profile_id = (select auth.uid()) and status <> 'closed') >= 5 then
      raise exception 'У тебя уже пять открытых тикетов. Дождись ответа или закрой лишние';
    end if;
    if (select count(*) from public.tickets where profile_id = (select auth.uid()) and created_at > now() - interval '1 day') >= 15 then
      raise exception 'За сутки можно создать не больше 15 тикетов. Продолжи в уже открытом';
    end if;
  end if;
  insert into public.tickets (profile_id, kind, subject) values ((select auth.uid()), p_kind, btrim(p_subject)) returning id into made;
  perform private.ticket_say(made, p_body, false);
  return made;
end $$;

create or replace function private.can_upload(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select (private.is_member() or private.is_reserve())
    and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png|gif)$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text
    and (private.is_admin() or (select count(*) from storage.objects o where o.bucket_id = 'pictures' and o.name like (select auth.uid())::text || '/%' and o.created_at > now() - interval '1 day') < 80)
    and (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o where o.bucket_id = 'pictures') < 950000000
$$;
