-- Personal stats for the Me tab: puzzles finished (solo or with a group, as
-- long as you typed in them), by level; words and points; fastest solo times;
-- and a daily streak. Days follow your own time zone. A streak is alive while
-- your latest puzzle day is today or yesterday.

-- Days (in the player's time zone) on which they finished at least one puzzle.
create function solve_days(u uuid) returns table (day date)
language sql stable security definer set search_path = public as $$
  select distinct (g.completed_at at time zone coalesce(p.time_zone, 'UTC'))::date
  from games g
  join profiles p on p.id = u
  where g.completed_at is not null
    and (g.started_by = u and g.group_id is null
         or exists (select 1 from cell_entries e where e.game_id = g.id and e.user_id = u and not e.revealed))
$$;

-- Current and longest run of consecutive days.
create function streaks(u uuid) returns table (current_streak int, longest_streak int, played_today boolean)
language sql stable security definer set search_path = public as $$
  with d as (select day from solve_days(u)),
  runs as (
    -- Consecutive days share (day - row number).
    select min(day) as first_day, max(day) as last_day, count(*)::int as len
    from (select day, day - (row_number() over (order by day))::int as grp from d) x
    group by grp
  ),
  today as (select (now() at time zone coalesce((select time_zone from profiles where id = u), 'UTC'))::date as t)
  select
    coalesce((select len from runs, today where last_day >= today.t - 1 order by last_day desc limit 1), 0),
    coalesce((select max(len) from runs), 0),
    exists (select 1 from d, today where d.day = today.t)
$$;

create function my_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  s record;
  result jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from streaks(me);
  with played as (
    select g.id, g.group_id, g.started_by, g.started_at, g.completed_at, level_of(pz.size, pz.difficulty_score) as level
    from games g join puzzles pz on pz.id = g.puzzle_id
    where g.completed_at is not null
      and (g.started_by = me and g.group_id is null
           or exists (select 1 from cell_entries e where e.game_id = g.id and e.user_id = me and not e.revealed))
  )
  select jsonb_build_object(
    'solved', (select count(*) from played),
    'solo', (select count(*) from played where group_id is null),
    'with_groups', (select count(*) from played where group_id is not null),
    'by_level', coalesce((select jsonb_object_agg(level, n) from (select level, count(*) n from played group by level) x), '{}'),
    -- Fastest solo finish per level, in seconds (group times depend on the group).
    'fastest_solo', coalesce((select jsonb_object_agg(level, secs) from (
        select level, min(extract(epoch from completed_at - started_at))::int secs from played where group_id is null group by level) x), '{}'),
    'words', (select count(*) from score_events where user_id = me and settled),
    'points', (select coalesce(sum(points), 0) from score_events where user_id = me and settled),
    'best_week', (select coalesce(max(w), 0) from (select sum(points) w from score_events where user_id = me and settled group by week) x),
    'current_streak', s.current_streak,
    'longest_streak', s.longest_streak,
    'played_today', s.played_today,
    'days_played', (select count(*) from solve_days(me))
  ) into result;
  return result;
end $$;

revoke execute on function solve_days(uuid), streaks(uuid) from public, anon, authenticated;
revoke execute on function my_stats() from public, anon;
grant execute on function my_stats() to authenticated;
