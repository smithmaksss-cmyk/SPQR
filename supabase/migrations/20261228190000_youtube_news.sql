-- Сводка канала и вид ролика
alter table public.channels
  add column subscribers text, add column views bigint, add column description text, add column joined text, add column stats_at timestamptz;
alter table public.videos
  add column kind text not null default 'long' check (kind in ('long', 'short', 'live')),
  add column views bigint,
  -- Когда ролик заметил сайт: по этому времени считаем, что человек пропустил
  add column added_at timestamptz not null default now();

create or replace function public.home_page() returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'site', (select to_jsonb(t) from public.site t limit 1),
    'news', (select coalesce(jsonb_agg(t order by t.published_at desc), '[]') from (select * from public.news order by published_at desc limit 100) t),
    'channels', (select coalesce(jsonb_agg(t order by t.sort), '[]') from public.channels t),
    'videos', (select coalesce(jsonb_agg(t order by t.published_at desc), '[]') from (select * from public.videos order by published_at desc limit 600) t))
$$;

-- Что человек уже открывал на вкладке YouTube. Нужно, чтобы кружки гасли сразу на всех его устройствах
create table public.youtube_seen (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  seen jsonb not null default '{}'
);
alter table public.youtube_seen enable row level security;
revoke all on public.youtube_seen from anon, authenticated;
grant all on public.youtube_seen to service_role;
create policy "только своё" on public.youtube_seen for select to authenticated using (profile_id = (select auth.uid()));

-- Объединяет отметки браузера с сохранёнными: из двух остаётся поздняя
create function public.seen_videos(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  old jsonb; fresh jsonb; out jsonb;
begin
  if me is null or not exists (select 1 from public.profiles where id = me) then return '{}'; end if;
  if jsonb_typeof(p) is distinct from 'object' or length(p::text) > 12000 then raise exception 'Неверный запрос'; end if;
  select seen into old from public.youtube_seen where profile_id = me;
  select coalesce(jsonb_object_agg(k, v), '{}') into fresh from (
    select e.key as k, e.value as v from jsonb_each_text(p) e
    where e.key ~ '^(open|[0-9a-f-]{36}:(video|short))$' and e.value ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,12}Z$' limit 100) x;
  select coalesce(jsonb_object_agg(k, v), '{}') into out from (
    select k, max(v) as v from (select key as k, value as v from jsonb_each_text(coalesce(old, '{}')) union all select key, value from jsonb_each_text(fresh)) a
    -- Отметки удалённых каналов не копим
    where k = 'open' or exists (select 1 from public.channels c where c.id::text = split_part(k, ':', 1)) group by k) b;
  if out is distinct from old then
    insert into public.youtube_seen (profile_id, seen) values (me, out) on conflict (profile_id) do update set seen = excluded.seen;
  end if;
  return out;
end $$;
revoke execute on function public.seen_videos(jsonb) from public, anon, authenticated;
grant execute on function public.seen_videos(jsonb) to authenticated;

-- Новые ролики проверяем четыре раза в час
select cron.schedule('spqr-youtube', '2,17,32,47 * * * *', (select command from cron.job where jobname = 'spqr-youtube'));
