-- Letter Set streak: a day counts when you find at least letter_streak_goal
-- words (default 10) yourself in that day's letters, solo or with a group or
-- both. A streak is alive while your latest counted day is today or yesterday.
insert into app_config (key, value) values ('letter_streak_goal', '10') on conflict (key) do nothing;

-- Days on which a player reached the goal in that day's letters.
create function letter_streak_days(u uuid) returns table (day date)
language sql stable security definer set search_path = public as $$
  select lg.daily
  from letter_finds f join letter_games lg on lg.id = f.game_id
  where f.user_id = u and lg.daily is not null and not f.bonus
  group by lg.daily
  having count(*) >= coalesce(config_int('letter_streak_goal'), 10)
$$;

-- Current and longest run of consecutive counted days.
create function letter_streaks(u uuid) returns table (current_streak int, longest_streak int)
language sql stable security definer set search_path = public as $$
  with d as (select day from letter_streak_days(u)),
  runs as (
    select max(day) as last_day, count(*)::int as len
    from (select day, day - (row_number() over (order by day))::int as grp from d) x
    group by grp
  )
  select
    coalesce((select len from runs where last_day >= my_today() - 1 order by last_day desc limit 1), 0),
    coalesce((select max(len) from runs), 0)
$$;

-- Today's Letter Set for the Play tab, now with the streak and how many words
-- I've found today toward the goal (across my solo and group games).
create or replace function my_letter_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  d date := my_today();
  p letter_puzzles;
  g letter_games;
  s record;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into p from letter_puzzles where id = letter_puzzle_for(d);
  select * into g from letter_games where started_by = me and daily = d and group_id is null;
  select * into s from letter_streaks(me);
  return jsonb_build_object(
    'day', d, 'total_words', p.total_words,
    'game_id', g.id, 'completed_at', g.completed_at,
    'found', case when g.id is null then 0 else (select count(*) from letter_finds where game_id = g.id and not bonus) end,
    'goal', coalesce(config_int('letter_streak_goal'), 10),
    'my_words_today', (select count(*) from letter_finds f join letter_games lg on lg.id = f.game_id
                       where f.user_id = me and lg.daily = d and not f.bonus),
    'streak', s.current_streak,
    'best_streak', s.longest_streak
  );
end $$;

revoke execute on function letter_streak_days(uuid), letter_streaks(uuid) from public, anon, authenticated;
