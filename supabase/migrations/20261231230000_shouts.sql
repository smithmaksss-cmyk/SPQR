-- Личное объявление одному человеку: видит только он, пока сам не закроет
create table if not exists private.shouts (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  body text not null check (char_length(body) between 1 and 400),
  by_name text, created_at timestamptz not null default now(), seen_at timestamptz
);
alter table private.shouts enable row level security;
revoke all on private.shouts from public, anon, authenticated;
create index if not exists shouts_wait on private.shouts (profile_id) where seen_at is null;

create or replace function public.my_shout() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'title', s.title, 'body', s.body) from private.shouts s where s.profile_id = (select auth.uid()) and s.seen_at is null order by s.id limit 1
$$;
create or replace function public.shout_seen(p_id bigint) returns void language sql security definer set search_path = '' as $$
  update private.shouts set seen_at = now() where id = p_id and profile_id = (select auth.uid()) and seen_at is null
$$;
revoke all on function public.my_shout(), public.shout_seen(bigint) from public, anon;
grant execute on function public.my_shout(), public.shout_seen(bigint) to authenticated;
