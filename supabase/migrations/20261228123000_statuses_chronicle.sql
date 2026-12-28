-- Статусы клана: какие роли Discord за них отвечают
alter table public.settings
  add column citizen_role_id text, add column reserve_role_id text,
  add column discord_can_ban boolean not null default false;
update public.settings set
  citizen_role_id = (select discord_role_id from public.ranks where name = 'Гражданин' limit 1),
  reserve_role_id = (select id from public.discord_roles where name = 'Резерв' limit 1);

create function public.set_status_roles(p_citizen text, p_reserve text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_owner() then raise exception 'Роли статусов меняет только владелец' using errcode = '42501'; end if;
  if p_citizen = p_reserve then raise exception 'Гражданство и резерв должны быть разными ролями'; end if;
  if exists (select 1 from unnest(array[p_citizen, p_reserve]) r where r <> '' and not exists (select 1 from public.discord_roles d where d.id = r and not d.dangerous)) then
    raise exception 'Такую роль выбрать нельзя: её нет или она даёт права управления сервером';
  end if;
  update public.settings set citizen_role_id = nullif(p_citizen, ''), reserve_role_id = nullif(p_reserve, '') where id;
end $$;

-- Ссылки на закрытые чаты. Каждый видит только свою
create table public.clan_links (
  id boolean primary key default true check (id),
  tg_clan text check (tg_clan ~ '^https://(t\.me|telegram\.me)/[^\s<>"]{2,200}$'),
  tg_reserve text check (tg_reserve ~ '^https://(t\.me|telegram\.me)/[^\s<>"]{2,200}$')
);
insert into public.clan_links default values;
alter table public.clan_links enable row level security;
revoke all on public.clan_links from anon, authenticated;
grant select, update (tg_clan, tg_reserve) on public.clan_links to authenticated;
grant all on public.clan_links to service_role;
create policy "видит админ" on public.clan_links for select to authenticated using ((select private.is_admin()));
create policy "меняет админ" on public.clan_links for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create function public.my_links() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'tg_clan', case when p.access <> 'pending' then l.tg_clan end,
    'tg_reserve', case when p.access in ('admin', 'owner') or (s.reserve_role_id = any (m.roles) and not coalesce(s.citizen_role_id = any (m.roles), false)) then l.tg_reserve end)
  from public.profiles p
  cross join public.clan_links l cross join public.settings s
  left join public.discord_members m on m.id = p.discord_id
  where p.id = (select auth.uid())
$$;

-- Журнал: кто, кого и куда перевёл. Пишет только серверная функция
create table public.member_actions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('citizen', 'reserve', 'out', 'ban', 'enemy')),
  discord_id text not null,
  name text not null,
  reason text not null default '',
  delivery text check (delivery in ('sent', 'closed', 'error')),
  by_name text,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index on public.member_actions (created_at desc);
alter table public.member_actions enable row level security;
revoke all on public.member_actions from anon, authenticated;
grant select on public.member_actions to authenticated;
grant all on public.member_actions to service_role;
create policy "видит админ" on public.member_actions for select to authenticated using ((select private.is_admin()));

-- Сторона игрока и ручной доступ при смене статуса. Роли Discord к этому моменту уже изменены
create function public.status_applied(p_discord text, p_in_clan boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.players set side = case when p_in_clan then 'clan' else 'guest' end
  where discord_id = p_discord and side <> case when p_in_clan then 'clan' else 'guest' end;
  -- Доступ, выданный вручную, иначе пережил бы исключение
  update public.profiles set manual = false where discord_id = p_discord and manual and access not in ('owner', 'admin');
  perform private.discord_recompute();
end $$;

-- Летопись
create table public.chronicle (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 140),
  body text not null check (length(btrim(body)) between 1 and 8000),
  author_id uuid references public.profiles (id) on delete set null,
  author_name text not null default '',
  author_avatar text,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create table public.chronicle_comments (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.chronicle (id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 2000),
  author_id uuid references public.profiles (id) on delete set null,
  author_name text not null default '',
  author_avatar text,
  created_at timestamptz not null default now()
);
create index on public.chronicle_comments (entry_id, created_at);
create index on public.chronicle_comments (author_id);
create index on public.chronicle (author_id);

-- Автора ставит база, подписаться чужим именем нельзя
create function private.sign_entry() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id = (select auth.uid());
  new.author_id := me.id;
  new.author_name := coalesce((select nick from public.discord_members where id = me.discord_id), me.display_name, '');
  new.author_avatar := coalesce((select avatar_url from public.discord_members where id = me.discord_id), me.avatar_url);
  new.created_at := now();
  if tg_table_name = 'chronicle_comments' and
    (select count(*) from public.chronicle_comments where author_id = me.id and created_at > now() - interval '1 minute') >= 10 then
    raise exception 'Слишком много комментариев подряд. Подожди минуту';
  end if;
  return new;
end $$;
create function private.entry_edited() returns trigger language plpgsql set search_path = ''
as $$ begin new.edited_at := now(); return new; end $$;
create trigger sign_chronicle before insert on public.chronicle for each row execute function private.sign_entry();
create trigger sign_comment before insert on public.chronicle_comments for each row execute function private.sign_entry();
create trigger chronicle_edited before update on public.chronicle for each row execute function private.entry_edited();

alter table public.chronicle enable row level security;
alter table public.chronicle_comments enable row level security;
revoke all on public.chronicle, public.chronicle_comments from anon, authenticated;
grant select, delete, insert (title, body), update (title, body) on public.chronicle to authenticated;
grant select, delete, insert (entry_id, body) on public.chronicle_comments to authenticated;
grant all on public.chronicle, public.chronicle_comments to service_role;
create policy "читают участники" on public.chronicle for select to authenticated using ((select private.is_member()));
create policy "пишет админ" on public.chronicle for insert to authenticated with check ((select private.is_admin()));
create policy "меняет админ" on public.chronicle for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "удаляет админ" on public.chronicle for delete to authenticated using ((select private.is_admin()));
create policy "читают участники" on public.chronicle_comments for select to authenticated using ((select private.is_member()));
create policy "пишут участники" on public.chronicle_comments for insert to authenticated with check ((select private.is_member()));
create policy "удаляет автор или админ" on public.chronicle_comments for delete to authenticated
  using ((select private.is_admin()) or (author_id = (select auth.uid()) and (select private.is_member())));
alter publication supabase_realtime add table public.chronicle, public.chronicle_comments;

-- Манифест и штандарт на главной
alter table public.site
  add column manifest text not null default '' check (length(manifest) <= 6000),
  add column banner_url text check (banner_url ~ '^https://[^\s<>"]+$' and length(banner_url) <= 500);
grant update (manifest, banner_url) on public.site to authenticated;

-- Во что и на каком сервере человек играет прямо сейчас, видят только админы.
-- Закрываем и прямое чтение таблицы, а не только показ на странице
revoke select on public.players from authenticated;
grant select (id, steam_id, alias, discord_id, note, rank_id, nickname, avatar_url, profile_url, is_public, steam_created_at, rust_hours,
  vac_bans, game_bans, days_since_ban, synced_at, hours_synced_at, created_at, created_by, discord_nick, discord_avatar_url, in_discord, side,
  steam_hours, steam_hours_2w, rust_hours_2w, bm_id, bm_name, bm_synced_at, bm_error, stats_hidden, stats_at) on public.players to authenticated;

create function public.players_list() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(case when private.is_admin() then to_jsonb(p)
      else to_jsonb(p) - '{persona_state,game_id,game_name,server_addr,server_name,bm_servers}'::text[] end order by p.created_at, p.id), '[]')
  from public.players p where private.is_member()
$$;

create or replace function public.bootstrap() returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  me jsonb := (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid()));
begin
  if me is null or me ->> 'access' = 'pending' then
    return jsonb_build_object('me', me, 'links', public.my_links());
  end if;
  return jsonb_build_object(
    'me', me, 'links', public.my_links(),
    'settings', (select to_jsonb(t) from public.settings t limit 1),
    'players', public.players_list(),
    'ranks', (select coalesce(jsonb_agg(t order by t.sort, t.id), '[]') from public.ranks t),
    'buildings', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.buildings t),
    'authorizations', (select coalesce(jsonb_agg(t order by t.created_at, t.player_id, t.building_id), '[]') from public.authorizations t),
    'wipe_log', (select coalesce(jsonb_agg(t order by t.first_at, t.player_id, t.building_id), '[]') from public.wipe_log t),
    'profiles', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.profiles t),
    'discord_roles', (select coalesce(jsonb_agg(t order by t.position, t.id), '[]') from public.discord_roles t),
    'discord_members', (select coalesce(jsonb_agg(t order by t.nick, t.id), '[]') from public.discord_members t),
    'blacklist', (select coalesce(jsonb_agg(t order by t.banned_at, t.id), '[]') from public.blacklist t),
    'wipes', (select coalesce(jsonb_agg(t order by t.started_at, t.id), '[]') from public.wipes t),
    'applications', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.applications t),
    'chats', (select coalesce(jsonb_agg(t order by t.sort, t.id), '[]') from public.chats t),
    'chronicle', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle t),
    'chronicle_comments', (select coalesce(jsonb_agg(t order by t.created_at, t.id), '[]') from public.chronicle_comments t),
    'my_chats', (select coalesce(jsonb_agg(t), '[]') from public.my_chats() t));
end $$;

revoke execute on function public.set_status_roles(text, text), public.my_links(), public.players_list(), public.status_applied(text, boolean) from public, anon, authenticated;
grant execute on function public.set_status_roles(text, text), public.my_links(), public.players_list() to authenticated;
grant execute on function public.status_applied(text, boolean) to service_role;
