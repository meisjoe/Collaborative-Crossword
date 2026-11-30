-- For the Groups tab: each of my groups' puzzle in progress (the latest one
-- started), with how many squares are filled. Filled, not correct, so it
-- reveals nothing about the answers.
create function my_group_progress()
returns table (group_id uuid, game_id uuid, title text, size int, level text, filled int, squares int, started_at timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (g.group_id)
    g.group_id, g.id, p.title, p.size, level_of(p.size, p.difficulty_score),
    (select count(*) from game_cells c where c.game_id = g.id)::int,
    length(replace(s.solution, '#', '')),
    g.started_at
  from games g
  join puzzles p on p.id = g.puzzle_id
  join puzzle_solutions s on s.puzzle_id = g.puzzle_id
  where g.group_id is not null and g.completed_at is null and is_member(g.group_id, auth.uid())
  order by g.group_id, g.started_at desc
$$;
grant execute on function my_group_progress() to authenticated;
