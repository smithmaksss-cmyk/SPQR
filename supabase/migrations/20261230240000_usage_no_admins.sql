-- Владельца и админов в статистике нет: они ходят по сайту по работе и исказили бы картину
create or replace function public.usage_push(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); d date := private.usage_today(); code text; r record;
begin
  if me is null or jsonb_typeof(p) is distinct from 'object' or length(p::text) > 3000 then return; end if;
  if not exists (select 1 from public.profiles where id = me and agreed_version is not null and coalesce(held, access) not in ('admin', 'owner')) then return; end if;
  insert into private.usage_salt (day) values (d) on conflict do nothing;
  code := left(encode(extensions.digest(me::text || (select salt from private.usage_salt where day = d), 'sha256'), 'hex'), 20);
  for r in select key as part, least(value::int, 200) as n from jsonb_each_text(p)
      where key ~ '^(home|hq|chronicle|discord|chat|wipe|players|youtube|meets|telegram|settings|raid|genes|recycle|cams|enemies|auth|tickets|me|apply|act|dev)/[a-z]{2,14}$' and value ~ '^[1-9][0-9]{0,3}$' limit 40 loop
    -- Больше разных отметок за день у человека не бывает, лишнее не принимаем
    if (select count(*) from private.usage_queue q where q.day = d and q.who = code) >= 150
      and not exists (select 1 from private.usage_queue q where q.day = d and q.who = code and q.part = r.part) then continue; end if;
    insert into private.usage_queue as q (day, part, who, clicks) values (d, r.part, code, r.n)
      on conflict (day, part, who) do update set clicks = least(q.clicks + excluded.clicks, 5000);
  end loop;
end $$;

-- Клики админов, которые успели попасть в сегодняшнюю очередь
delete from private.usage_queue q using private.usage_salt s, public.profiles p
  where s.day = q.day and coalesce(p.held, p.access) in ('admin', 'owner') and q.who = left(encode(extensions.digest(p.id::text || s.salt, 'sha256'), 'hex'), 20);
