-- Пока сайт не открыт людям, боты не дают на него ссылок. Включает владелец во вкладке «Бот»
alter table public.settings add column site_links boolean not null default false;
create function public.set_site_links(p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_owner()) then raise exception 'Это меняет только владелец сайта' using errcode = '42501'; end if;
  update public.settings set site_links = coalesce(p_on, false) where id;
end $$;
revoke execute on function public.set_site_links(boolean) from public, anon;
grant execute on function public.set_site_links(boolean) to authenticated;
create or replace function public.tg_state() returns jsonb
language sql stable security definer set search_path = ''
as $$ select to_jsonb(t) || jsonb_build_object('main_chat', t.main_chat::text, 'bot_id', t.bot_id::text, 'site_links', coalesce((select s.site_links from public.settings s), false)) from private.telegram t $$;
