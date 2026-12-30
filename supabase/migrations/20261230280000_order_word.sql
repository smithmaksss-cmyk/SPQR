-- «Указ» теперь называется «приказ»: меняем слово в сообщениях функций, сами правила те же
do $do$
declare f regprocedure;
begin
  foreach f in array array['private.need_herald()', 'public.order_save(jsonb)', 'public.order_close(uuid)', 'public.home_set(text, text, uuid)']::regprocedure[] loop
    execute replace(replace(pg_get_functiondef(f), 'Указ', 'Приказ'), ' указ', ' приказ');
  end loop;
end $do$;
