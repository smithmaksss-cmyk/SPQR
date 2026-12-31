-- Список врагов народа читают только админы сайта
alter policy "читают участники" on public.blacklist using ((select private.is_admin()));
alter policy "читают участники" on public.blacklist rename to "читают админы";
