-- Расположение блоков: d порядок на компьютере, m на телефоне, two и three широкие блоки, off скрытые
create or replace function public.home_arrange(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_member();
  if p is null then delete from private.home_layout where profile_id = (select auth.uid()); return; end if;
  if jsonb_typeof(p) <> 'object' or length(p::text) > 1500 or exists (select 1 from jsonb_each(p) e where e.key not in ('d', 'm', 'two', 'three', 'off') or jsonb_typeof(e.value) <> 'array'
      or exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x) <> 'string' or x #>> '{}' !~ '^[a-z]{2,12}$')) then
    raise exception 'Расположение блоков не сохранилось. Обнови страницу';
  end if;
  insert into private.home_layout (profile_id, layout) values ((select auth.uid()), p) on conflict (profile_id) do update set layout = excluded.layout, at = now();
end $$;
