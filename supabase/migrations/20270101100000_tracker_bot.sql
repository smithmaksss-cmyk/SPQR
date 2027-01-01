-- Трекер игроков (репозиторий rust-tracker, отдельная база): вход через нашего бота и уведомления оттуда.
-- secret: этим ключом бот представляется трекеру. peer_hash: отпечаток ключа, которым трекер представляется боту
create table private.tracker_link (
  id boolean primary key default true check (id),
  secret text not null default encode(extensions.gen_random_bytes(32), 'hex'), peer_hash text not null default ''
);
alter table private.tracker_link enable row level security;
insert into private.tracker_link default values;

create function public.tracker_key() returns jsonb
language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('secret', secret, 'peer', peer_hash) from private.tracker_link $$;

-- Кому трекер открыт: граждане и все, кто выше. Пришлют чужой номер, в ответе его не будет
create function public.tracker_access(p_tgs bigint[]) returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(jsonb_build_object('id', p.tg_id::text, 'nick', m.nick)), '[]')
  from private.tg_people p join public.discord_members m on m.id = p.discord_id where p.tg_id = any (p_tgs) and private.clan_tier(m.roles) = 'citizen' $$;

revoke all on function public.tracker_key(), public.tracker_access(bigint[]) from public, anon, authenticated;
grant execute on function public.tracker_key(), public.tracker_access(bigint[]) to service_role;
