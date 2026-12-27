-- Час глобального вайпа по Москве. Пусто: по расписанию Facepunch, 19:00 по Лондону
alter table public.site add column wipe_time text check (wipe_time ~ '^([01]\d|2[0-3]):[0-5]\d$');
grant select (wipe_time) on public.site to anon, authenticated;
grant update (wipe_time) on public.site to authenticated;
