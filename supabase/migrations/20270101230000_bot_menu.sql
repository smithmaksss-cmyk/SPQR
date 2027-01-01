-- Меню бота в Discord: человек сам остановил бота. Пока не включит обратно, писем в личку Discord ему не шлём
create table private.dc_quiet (discord_id text primary key, at timestamptz not null default now());
alter table private.dc_quiet enable row level security;

-- p_on: true остановить, false включить, null только узнать. Ответ: остановлен ли бот сейчас
create function public.dc_silent(p_who text, p_on boolean default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_on then insert into private.dc_quiet (discord_id) values (p_who) on conflict do nothing;
  elsif not p_on then delete from private.dc_quiet where discord_id = p_who; end if;
  return exists (select 1 from private.dc_quiet where discord_id = p_who);
end $$;
revoke all on function public.dc_silent(text, boolean) from public, anon, authenticated;
grant execute on function public.dc_silent(text, boolean) to service_role;

-- Остановленным не шлём: админ увидит «личка закрыта», как и при закрытой личке
create function private.dc_quiet_skip() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.via = 'discord' and new.state = 'wait' and exists (select 1 from private.dc_quiet where discord_id = new.discord_id) then new.state := 'closed'; end if;
  return new;
end $$;
revoke all on function private.dc_quiet_skip() from public, anon, authenticated;
create trigger dc_quiet_skip before insert on private.notice_targets for each row execute function private.dc_quiet_skip();
