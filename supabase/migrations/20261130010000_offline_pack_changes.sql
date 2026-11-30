-- Keep downloads small: with `games_since` (the time of the device's last
-- download), only games that changed since then are sent in full. `game_ids`
-- lists every game in progress, so the device can drop the ones that ended.

drop function offline_pack(uuid[], int);

create function offline_pack(have uuid[] default '{}', per_level int default 5, games_since timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  keep uuid[];
  fresh jsonb := '[]';
  lvl text;
  want int;
  ids uuid[];
begin
  if me is null then raise exception 'not_signed_in'; end if;
  per_level := least(greatest(coalesce(per_level, 5), 0), 5);
  insert into offline_packs (user_id) values (me) on conflict do nothing;

  select coalesce(array_agg(p.id), '{}') into keep from puzzles p
  where p.id = any (coalesce(have, '{}')) and p.published and not has_seen(me, p.id);

  foreach lvl in array array['easy', 'medium', 'hard'] loop
    select per_level - count(*) into want from puzzles p
    where p.id = any (keep) and difficulty_level(coalesce(p.difficulty_score, 5)) = lvl;
    continue when want <= 0;
    fresh := fresh || coalesce((
      select jsonb_agg(puzzle_json(x)) from (
        select p.* from puzzles p
        where p.published and p.size = config_int('pool_size')
          and difficulty_level(coalesce(p.difficulty_score, 5)) = lvl
          and not (p.id = any (keep))
          and not has_seen(me, p.id)
        order by random() limit want
      ) x), '[]');
  end loop;

  select coalesce(array_agg(id), '{}') into ids from (
    select gm.id from games gm
    where gm.completed_at is null and can_play(gm.id, me)
    order by gm.started_at desc limit 10
  ) g;

  return jsonb_build_object(
    'packed_at', now(),
    'puzzles', fresh,
    'drop', coalesce((select jsonb_agg(h) from unnest(coalesce(have, '{}')) h where not (h = any (keep))), '[]'),
    'game_ids', to_jsonb(ids),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'game', to_jsonb(g),
        'puzzle', puzzle_json(p),
        'cells', coalesce((select jsonb_agg(to_jsonb(c)) from game_cells c where c.game_id = g.id), '[]')))
      from games g join puzzles p on p.id = g.puzzle_id
      where g.id = any (ids)
        and (games_since is null or g.started_at > games_since
             or exists (select 1 from cell_entries ce where ce.game_id = g.id and ce.received_at > games_since))
    ), '[]')
  );
end $$;

grant execute on function offline_pack(uuid[], int, timestamptz) to authenticated;
