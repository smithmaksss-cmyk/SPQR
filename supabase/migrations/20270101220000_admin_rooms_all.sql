-- В рассылке у каждого админа сайта все чаты, подключённые к сайту, какие бы роли у него ни были в Discord
create or replace function private.my_rooms() returns table(via text, id text, title text, target text) language sql stable security definer set search_path = '' as $$
  select 'chat_tg', c.chat_id::text, c.title, c.chat_id::text from private.tg_chats c where c.bot_in
  union all select * from (select 'chat_dc', c.id::text, c.name, c.channel_id from public.chats c where (select private.is_admin()) order by c.sort, c.created_at) x
$$;
