-- Враги народа: другие ники и вид записи (враг, читер, подозрение)
alter table public.blacklist add column if not exists nicks text[] not null default '{}';
alter table public.blacklist add column if not exists kind text not null default 'enemy';
alter table public.blacklist add constraint blacklist_kind_check check (kind in ('enemy', 'cheat', 'doubt'));
alter table public.blacklist add constraint blacklist_nicks_check check (cardinality(nicks) <= 60);

-- Права, повторы и закрытие доступа проверяет enemy_save, здесь добавляются только новые поля
create function public.enemy_put(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare made uuid; v_kind text := coalesce(p ->> 'kind', 'enemy');
begin
  perform private.need_admin();
  if v_kind not in ('enemy', 'cheat', 'doubt') then raise exception 'Неизвестный вид записи'; end if;
  made := public.enemy_save((p ->> 'id')::uuid, p ->> 'name', p ->> 'steam_id', p ->> 'bm_id', coalesce(p -> 'accounts', '[]'), p ->> 'notes');
  update public.blacklist set kind = v_kind, nicks = (select coalesce(array_agg(n order by i), '{}')
    from (select left(btrim(x), 80) n, min(o) i from jsonb_array_elements_text(coalesce(p -> 'nicks', '[]')) with ordinality z(x, o) where btrim(x) <> '' group by 1) y) where id = made;
  return made;
end $$;
revoke all on function public.enemy_put(jsonb) from public, anon;
grant execute on function public.enemy_put(jsonb) to authenticated;
