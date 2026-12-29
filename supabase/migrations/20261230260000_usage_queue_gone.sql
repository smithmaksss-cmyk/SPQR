-- Первая версия очереди статистики. Её заменил журнал событий private.events, данных в ней нет
drop function public.usage_push(jsonb);
drop table private.usage_queue;
drop table private.usage_salt;
