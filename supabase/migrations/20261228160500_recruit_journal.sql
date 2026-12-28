-- В журнале статусов появляется «рекрут»
alter table public.member_actions drop constraint member_actions_kind_check;
alter table public.member_actions add constraint member_actions_kind_check check (kind in ('recruit', 'citizen', 'reserve', 'out', 'ban', 'enemy'));
