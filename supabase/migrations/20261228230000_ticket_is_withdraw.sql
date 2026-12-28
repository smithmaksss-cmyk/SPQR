-- Отзыв согласия приходит обычным тикетом «Другое». Админ отмечает его, запись игры сразу останавливается
create function public.ticket_is_withdraw(p_ticket uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Недостаточно прав' using errcode = '42501'; end if;
  update public.tickets set kind = 'withdraw' where id = p_ticket and kind in ('other', 'data', 'withdraw') and status <> 'closed';
  if not found then raise exception 'Тикет не найден или уже закрыт'; end if;
end $$;
revoke execute on function public.ticket_is_withdraw(uuid) from public, anon, authenticated;
grant execute on function public.ticket_is_withdraw(uuid) to authenticated;
