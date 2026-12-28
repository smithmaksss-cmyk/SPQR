-- Кто отправил сообщение с сайта. Текст остаётся только в Discord, здесь лишь его номер и автор
create table public.site_messages (
  message_id text primary key check (message_id ~ '^[0-9]{15,21}$'),
  channel_id text not null,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  discord_id text not null,
  created_at timestamptz not null default now()
);
create index on public.site_messages (profile_id, created_at desc);
alter table public.site_messages enable row level security;
revoke all on public.site_messages from anon, authenticated;
grant all on public.site_messages to service_role;
create policy "только сервер" on public.site_messages for select to authenticated using (false);

-- Картинки летописи и комментариев: закрытое хранилище, файлы видят только участники
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pictures', 'pictures', false, 8388608, '{image/webp,image/jpeg,image/png,image/gif}');

-- Каждый кладёт файлы в свою папку: не больше 80 в сутки, а всего с запасом до бесплатного гигабайта
create function private.can_upload(p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_member()
    and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png|gif)$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text
    and (select count(*) from storage.objects o where o.bucket_id = 'pictures' and o.name like (select auth.uid())::text || '/%' and o.created_at > now() - interval '1 day') < 80
    and (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o where o.bucket_id = 'pictures') < 950000000
$$;
revoke execute on function private.can_upload(text) from public, anon;
grant execute on function private.can_upload(text) to authenticated;
create policy "картинки: видят участники" on storage.objects for select to authenticated using (bucket_id = 'pictures' and (select private.is_member()));
create policy "картинки: кладут участники" on storage.objects for insert to authenticated with check (bucket_id = 'pictures' and private.can_upload(name));
create policy "картинки: убирает автор или админ" on storage.objects for delete to authenticated
  using (bucket_id = 'pictures' and ((select private.is_admin()) or ((select private.is_member()) and split_part(name, '/', 1) = (select auth.uid())::text)));

-- В записи лежат только пути к файлам
create function private.good_pictures(p text[], p_max int) returns boolean
language sql immutable set search_path = ''
as $$ select cardinality(p) <= p_max and not exists (select 1 from unnest(p) x where x is null or x !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png|gif)$') $$;
grant execute on function private.good_pictures(text[], int) to authenticated, service_role;
alter table public.chronicle add column pictures text[] not null default '{}' check (private.good_pictures(pictures, 12));
alter table public.chronicle_comments add column pictures text[] not null default '{}' check (private.good_pictures(pictures, 4));
grant insert (pictures), update (pictures) on public.chronicle to authenticated;
grant insert (pictures) on public.chronicle_comments to authenticated;
