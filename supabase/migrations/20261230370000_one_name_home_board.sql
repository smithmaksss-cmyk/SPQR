/* ---------- Имя и аватарка профиля: одни на всех страницах, с сервера Discord ---------- */
create function private.profile_face() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  if new.discord_id is not null then
    select nick, avatar_url into m from public.discord_members where id = new.discord_id;
    if found then new.display_name := left(m.nick, 100); new.avatar_url := m.avatar_url; end if;
  end if;
  return new;
end $$;
create trigger face_from_discord before insert or update of discord_id, display_name, avatar_url on public.profiles
  for each row execute function private.profile_face();

create function private.member_face() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set display_name = left(new.nick, 100), avatar_url = new.avatar_url
    where discord_id = new.id and (display_name, avatar_url) is distinct from (left(new.nick, 100), new.avatar_url);
  return null;
end $$;
create trigger face_new after insert on public.discord_members for each row execute function private.member_face();
create trigger face_changed after update on public.discord_members for each row
  when (old.nick is distinct from new.nick or old.avatar_url is distinct from new.avatar_url) execute function private.member_face();
revoke all on function private.profile_face(), private.member_face() from public;

update public.profiles p set display_name = left(m.nick, 100), avatar_url = m.avatar_url from public.discord_members m
  where m.id = p.discord_id and (p.display_name, p.avatar_url) is distinct from (left(m.nick, 100), m.avatar_url);

-- Ники в Telegram видят только админы, так написано в согласии
create function public.tg_names() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_admin();
  return coalesce((select jsonb_object_agg(t.discord_id, jsonb_build_object('name', t.name, 'username', t.username)) from private.tg_people t where t.discord_id is not null), '{}');
end $$;

/* ---------- Главная для своих ---------- */
-- Кто сам разрешил показывать клану, где играет. По согласию это видят только глава и админы, поэтому остальным показываем лишь тех, кто включил показ
create table private.play_open (profile_id uuid primary key references public.profiles on delete cascade, at timestamptz not null default now());
create table private.home_layout (profile_id uuid primary key references public.profiles on delete cascade, layout jsonb not null, at timestamptz not null default now());

-- Отозвал согласие: показ выключается
create function private.play_forget() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin delete from private.play_open where profile_id = new.id; return null; end $$;
create trigger play_forget after update of agreed_version on public.profiles for each row
  when (old.agreed_version is not null and new.agreed_version is null) execute function private.play_forget();
revoke all on function private.play_forget() from public;

create function public.home_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); adm boolean := (select private.is_admin());
begin
  perform private.need_member();
  return jsonb_build_object('all', adm, 'open', exists (select 1 from private.play_open o where o.profile_id = me),
    'layout', (select h.layout from private.home_layout h where h.profile_id = me),
    'playing', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'discord_id', p.discord_id, 'game', p.game_name, 'rust', p.game_id = '252490', 'server', p.server_name, 'addr', p.server_addr) order by coalesce(p.discord_nick, p.nickname))
      from public.players p where p.side = 'clan' and p.game_id is not null and (adm or exists (
        select 1 from public.profiles f where (f.discord_id = p.discord_id or f.steam_id = p.steam_id) and f.agreed_version is not null
          and (f.id = me or exists (select 1 from private.play_open o where o.profile_id = f.id))))), '[]'));
end $$;

create function public.play_share(p_on boolean) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_member();
  if coalesce(p_on, false) then insert into private.play_open (profile_id) values ((select auth.uid())) on conflict do nothing;
  else delete from private.play_open where profile_id = (select auth.uid()); end if;
end $$;

create function public.home_arrange(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_member();
  if p is null then delete from private.home_layout where profile_id = (select auth.uid()); return; end if;
  if jsonb_typeof(p) <> 'object' or length(p::text) > 1500 or exists (select 1 from jsonb_each(p) e where e.key not in ('l', 'r', 'm', 'off') or jsonb_typeof(e.value) <> 'array'
      or exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x) <> 'string' or x #>> '{}' !~ '^[a-z]{2,12}$')) then
    raise exception 'Расположение блоков не сохранилось. Обнови страницу';
  end if;
  insert into private.home_layout (profile_id, layout) values ((select auth.uid()), p) on conflict (profile_id) do update set layout = excluded.layout, at = now();
end $$;

/* ---------- Доска задач. Видят и меняют владелец и админы ---------- */
create table private.kan_cols (id uuid primary key default gen_random_uuid(), title text not null check (length(btrim(title)) between 1 and 40), pos int not null, done boolean not null default false);
create table private.kan_tasks (
  id uuid primary key, col uuid not null references private.kan_cols, pos int not null default 0,
  title text not null check (length(btrim(title)) between 1 and 140), body text not null default '' check (length(body) <= 4000),
  who text, due date, by_name text not null, created_at timestamptz not null default now(), moved_at timestamptz not null default now(), moved_by text);
create index on private.kan_tasks (col, pos);
insert into private.kan_cols (title, pos, done) values ('Бэклог', 1, false), ('В работе', 2, false), ('Готово', 3, true);

create function public.board_get() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_admin();
  return jsonb_build_object('cols', (select coalesce(jsonb_agg(to_jsonb(c) order by c.pos), '[]') from private.kan_cols c),
    'tasks', (select coalesce(jsonb_agg(to_jsonb(t) order by t.pos, t.created_at), '[]') from private.kan_tasks t));
end $$;

-- Ставит задачу в колонку перед другой задачей, без p_before в конец
create function private.kan_put(p_id uuid, p_col uuid, p_before uuid) returns void
  language sql security definer set search_path = '' as $$
  with line as (
    select t.id, row_number() over (order by case when t.id = p_id then coalesce((select b.pos from private.kan_tasks b where b.id = p_before and b.col = p_col), 2147483647) else t.pos end, t.id <> p_id, t.created_at) n
    from private.kan_tasks t where t.col = p_col or t.id = p_id)
  update private.kan_tasks t set pos = l.n, col = p_col from line l where l.id = t.id $$;

create function public.task_save(p jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
declare n text := private.need_admin(); c uuid; k uuid := (p ->> 'id')::uuid; w text := nullif(p ->> 'who', '');
begin
  perform 1 from private.kan_cols order by id for update;
  if btrim(coalesce(p ->> 'title', '')) = '' then raise exception 'Напиши, что нужно сделать'; end if;
  if w is not null and not exists (select 1 from public.discord_members m where m.id = w) then raise exception 'Этого человека нет на сервере Discord'; end if;
  select id into c from private.kan_cols where id = (p ->> 'col')::uuid;
  if c is null then select id into c from private.kan_cols order by pos limit 1; end if;
  if exists (select 1 from private.kan_tasks where id = k) then
    update private.kan_tasks set title = btrim(p ->> 'title'), body = btrim(coalesce(p ->> 'body', '')), who = w, due = nullif(p ->> 'due', '')::date where id = k;
    if (select col from private.kan_tasks where id = k) <> c then
      perform private.kan_put(k, c, null);
      update private.kan_tasks set moved_at = now(), moved_by = n where id = k;
    end if;
  elsif coalesce((p ->> 'fresh')::boolean, false) then
    if (select count(*) from private.kan_tasks) >= 500 then raise exception 'На доске уже 500 задач. Удали старые'; end if;
    insert into private.kan_tasks (id, col, title, body, who, due, by_name, moved_by) values (k, c, btrim(p ->> 'title'), btrim(coalesce(p ->> 'body', '')), w, nullif(p ->> 'due', '')::date, n, n);
    perform private.kan_put(k, c, null);
  else raise exception 'Эту задачу уже удалили';
  end if;
end $$;

create function public.task_move(p_id uuid, p_col uuid, p_before uuid default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n text := private.need_admin(); was uuid;
begin
  perform 1 from private.kan_cols order by id for update;
  select col into was from private.kan_tasks where id = p_id;
  if was is null then raise exception 'Эту задачу уже удалили'; end if;
  if not exists (select 1 from private.kan_cols where id = p_col) then raise exception 'Этой колонки уже нет'; end if;
  perform private.kan_put(p_id, p_col, p_before);
  if was <> p_col then update private.kan_tasks set moved_at = now(), moved_by = n where id = p_id; end if;
end $$;

create function public.task_drop(p_id uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin perform private.need_admin(); delete from private.kan_tasks where id = p_id; end $$;

create function public.col_save(p_id uuid, p_title text, p_done boolean default false) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_admin();
  perform 1 from private.kan_cols order by id for update;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'Назови колонку'; end if;
  update private.kan_cols set title = btrim(p_title), done = coalesce(p_done, false) where id = p_id;
  if not found then
    if (select count(*) from private.kan_cols) >= 12 then raise exception 'Больше 12 колонок на доске не помещается'; end if;
    insert into private.kan_cols (id, title, done, pos) values (p_id, btrim(p_title), coalesce(p_done, false), (select coalesce(max(pos), 0) + 1 from private.kan_cols));
  end if;
end $$;

create function public.col_move(p_id uuid, p_step int) returns void
  language plpgsql security definer set search_path = '' as $$
declare a private.kan_cols; b private.kan_cols;
begin
  perform private.need_admin();
  perform 1 from private.kan_cols order by id for update;
  select * into a from private.kan_cols where id = p_id;
  if p_step < 0 then select * into b from private.kan_cols where pos < a.pos order by pos desc limit 1;
  else select * into b from private.kan_cols where pos > a.pos order by pos limit 1; end if;
  if b.id is null then return; end if;
  update private.kan_cols set pos = case id when a.id then b.pos else a.pos end where id in (a.id, b.id);
end $$;

create function public.col_drop(p_id uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_admin();
  perform 1 from private.kan_cols order by id for update;
  if exists (select 1 from private.kan_tasks where col = p_id) then raise exception 'В колонке есть задачи. Сначала перенеси их'; end if;
  if (select count(*) from private.kan_cols) < 2 then raise exception 'На доске нужна хотя бы одна колонка'; end if;
  delete from private.kan_cols where id = p_id;
end $$;

alter table private.play_open enable row level security;
alter table private.home_layout enable row level security;
alter table private.kan_cols enable row level security;
alter table private.kan_tasks enable row level security;
revoke all on private.play_open, private.home_layout, private.kan_cols, private.kan_tasks from public, anon, authenticated;
revoke all on function private.kan_put(uuid, uuid, uuid) from public;
revoke all on function public.tg_names(), public.home_board(), public.play_share(boolean), public.home_arrange(jsonb), public.board_get(), public.task_save(jsonb), public.task_move(uuid, uuid, uuid), public.task_drop(uuid), public.col_save(uuid, text, boolean), public.col_move(uuid, int), public.col_drop(uuid) from public, anon;
grant execute on function public.tg_names(), public.home_board(), public.play_share(boolean), public.home_arrange(jsonb), public.board_get(), public.task_save(jsonb), public.task_move(uuid, uuid, uuid), public.task_drop(uuid), public.col_save(uuid, text, boolean), public.col_move(uuid, int), public.col_drop(uuid) to authenticated;
