-- Solve replay: once a puzzle is finished, anyone who played it can watch the
-- grid fill in again, letter by letter, in each player's color. Built from
-- the keystroke log (cell_entries), so it includes fixes and cleared squares.

create function game_replay(gm uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  g games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into g from games where id = gm;
  if not found or not (can_play(gm, me) or gm in (select fb.game_id from finished_by(me) fb)) then
    raise exception 'not_found';
  end if;
  if g.completed_at is null then raise exception 'not_finished'; end if;
  return jsonb_build_object(
    'game_id', g.id,
    'group_id', g.group_id,
    'daily', g.daily,
    'replay', g.paid_with = 'replay',
    'started_at', g.started_at,
    'completed_at', g.completed_at,
    'puzzle', (select puzzle_json(p) from puzzles p where p.id = g.puzzle_id),
    -- Everyone who typed, with their letter color in this group (if any).
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.user_id, 'name', pr.display_name, 'color', gmem.color) order by x.first_at)
      from (select e.user_id, min(e.typed_at) as first_at from cell_entries e where e.game_id = gm and e.user_id is not null group by e.user_id) x
      join profiles pr on pr.id = x.user_id
      left join group_members gmem on gmem.group_id = g.group_id and gmem.user_id = x.user_id
    ), '[]'),
    -- Each change: who, which square, the letter (null = cleared), revealed,
    -- and milliseconds since the start.
    'entries', coalesce((
      select jsonb_agg(jsonb_build_array(e.user_id, e.idx, e.letter, e.revealed,
               greatest(0, (extract(epoch from e.typed_at - g.started_at) * 1000)::bigint)) order by e.typed_at, e.id)
      from cell_entries e
      where e.game_id = gm and e.typed_at <= g.completed_at + interval '1 second'
    ), '[]')
  );
end $$;

revoke execute on function game_replay(uuid) from public, anon;
grant execute on function game_replay(uuid) to authenticated, service_role;
