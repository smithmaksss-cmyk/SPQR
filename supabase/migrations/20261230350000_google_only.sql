-- Google обязателен всем: новый профиль через один Discord больше не создаётся.
-- Кто уже есть без Google, войти может, но сайт пустит дальше только после привязки
create function private.google_first() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.provider = 'discord' and (select s.new_login from public.settings s limit 1)
    and not exists (select 1 from auth.identities i where i.user_id = new.user_id and i.provider = 'google')
    and not exists (select 1 from public.profiles p where p.id = new.user_id) then
    raise exception 'google_first';
  end if;
  return null;
end $$;
revoke all on function private.google_first() from public, anon, authenticated;
-- Имя идёт раньше spqr_sync_profile: до создания профиля
create trigger spqr_google_first after insert on auth.identities for each row execute function private.google_first();
