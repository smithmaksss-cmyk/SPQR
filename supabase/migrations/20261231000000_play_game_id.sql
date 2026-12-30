-- «Кто в игре»: отдаём номер игры в Steam, по нему сайт показывает обложку
create or replace function public.home_board() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); adm boolean := (select private.is_admin());
begin
  perform private.need_member();
  return jsonb_build_object('all', adm, 'open', not exists (select 1 from private.play_hidden o where o.profile_id = me),
    'layout', (select h.layout from private.home_layout h where h.profile_id = me),
    'playing', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'discord_id', p.discord_id, 'game', p.game_name, 'app', p.game_id, 'rust', p.game_id = '252490', 'server', p.server_name, 'addr', p.server_addr) order by coalesce(p.discord_nick, p.nickname))
      from public.players p where p.side = 'clan' and p.game_id is not null and (adm or exists (
        select 1 from public.profiles f where (f.discord_id = p.discord_id or f.steam_id = p.steam_id) and f.agreed_version is not null
          and (f.id = me or not exists (select 1 from private.play_hidden o where o.profile_id = f.id))))), '[]'));
end $$;
