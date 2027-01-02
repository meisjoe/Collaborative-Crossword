-- Letter Set: the game state now includes each length's words in
-- alphabetical order, as slots: the word if found, null if not. The app
-- shows found words in place with blanks between, which hints at where the
-- missing words fall alphabetically without giving them away.
create or replace function letter_game_state(gm uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  g letter_games;
  p letter_puzzles;
begin
  if not can_play_letters(gm) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm;
  select * into p from letter_puzzles where id = g.puzzle_id;
  return jsonb_build_object(
    'id', g.id, 'group_id', g.group_id, 'group_name', (select name from groups where id = g.group_id),
    'daily', g.daily, 'started_at', g.started_at, 'completed_at', g.completed_at,
    'letters', p.letters, 'counts', p.counts, 'total_words', p.total_words, 'total_points', p.total_points,
    'finds', coalesce((select jsonb_agg(jsonb_build_object('word', f.word, 'user_id', f.user_id, 'points', f.points, 'bonus', f.bonus, 'found_at', f.found_at) order by f.found_at)
                       from letter_finds f where f.game_id = gm), '[]'::jsonb),
    -- {"4": ["DEEP", null, null, "EDGE", ...], "5": [...]}: required words A to Z, unfound ones null.
    'slots', (select jsonb_object_agg(len, slots) from (
               select length(w) as len, jsonb_agg(case when f.word is not null then w end order by w) as slots
               from letter_answers a, unnest(a.words) w
               left join letter_finds f on f.game_id = gm and f.word = w
               where a.puzzle_id = p.id
               group by length(w)) s),
    'players', case when g.group_id is null then
        jsonb_build_array(jsonb_build_object('id', g.started_by, 'name', (select display_name from profiles where id = g.started_by), 'color', null))
      else coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', pr.display_name, 'color', m.color) order by m.joined_at)
                     from group_members m join profiles pr on pr.id = m.user_id where m.group_id = g.group_id), '[]'::jsonb)
      end
  );
end $$;
