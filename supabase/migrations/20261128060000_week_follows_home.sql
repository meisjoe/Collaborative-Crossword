-- A player's week follows their home region's clock (home region = where
-- they've scored most of their points this week). When that region's week
-- ends and its prizes go out, the player's points reset: anything they score
-- afterwards starts their new week, even if their phone is in a time zone
-- where it's still Saturday. Until then, their points keep counting in the
-- current week, even if their phone's clock has already passed midnight.

-- Home region of one player for one week (null if they scored nothing).
create function home_region_of(u uuid, wk date) returns text
language sql stable security definer set search_path = public as $$
  select region from (
    select s.region, sum(s.points) as pts, max(s.created_at) as last_at
    from score_events s
    where s.user_id = u and s.week = wk and s.region is not null
    group by s.region
  ) x
  order by pts desc, last_at desc
  limit 1
$$;

-- Which week a player is in at a given moment.
create function player_week(u uuid, at timestamptz default now()) returns date
language plpgsql stable security definer set search_path = public as $$
declare
  device_tz text := user_tz(u);
  last_week date;
  home text;
  home_tz text;
begin
  select max(week) into last_week from score_events where user_id = u;
  if last_week is not null then
    home := home_region_of(u, last_week);
    select time_zone into home_tz from regions where code = home;
    if home_tz is not null and week_of(at, home_tz) <= last_week then
      return last_week; -- home region's week is still open
    end if;
    -- Home region's week is over: start fresh (never back into a closed week).
    return greatest(week_of(at, device_tz), last_week + 7);
  end if;
  return week_of(at, device_tz);
end $$;

-- When a player's current week ends: their home region's Saturday midnight,
-- or their own if they haven't scored yet this week.
create function player_week_resets_at(u uuid, at timestamptz default now()) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((wk + 7)::timestamp) at time zone coalesce(
    (select time_zone from regions where code = home_region_of(u, wk)),
    user_tz(u))
  from (select player_week(u, at) as wk) x
$$;

create or replace function current_week() returns date
language sql stable security definer set search_path = public as $$ select player_week(auth.uid()) $$;

create or replace function week_resets_at() returns timestamptz
language sql stable security definer set search_path = public as $$ select player_week_resets_at(auth.uid()) $$;

-- Points go into the scorer's current week (as defined above).
create or replace function score_words() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  sol text;
  w puzzle_words;
  winner uuid;
  winner_region text;
  n int;
begin
  select * into gm from games where id = new.game_id;
  select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
  for w in select * from puzzle_words where puzzle_id = gm.puzzle_id and new.idx = any (cells) loop
    continue when exists (select 1 from score_events where game_id = gm.id and dir = w.dir and number = w.number);
    select count(*) into n from game_cells c
      where c.game_id = gm.id and c.idx = any (w.cells) and not c.revealed and substr(sol, c.idx + 1, 1) = c.letter;
    continue when n <> cardinality(w.cells);
    select c.filled_by into winner from game_cells c
      where c.game_id = gm.id and c.idx = any (w.cells) and c.filled_by is not null
      group by c.filled_by
      order by count(*) desc, max(c.updated_at) desc
      limit 1;
    continue when winner is null;
    continue when exists (select 1 from score_events where user_id = winner and puzzle_id = gm.puzzle_id and dir = w.dir and number = w.number);
    select region into winner_region from profiles where id = winner;
    insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region)
    values (winner, gm.id, gm.puzzle_id, w.dir, w.number,
            word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty),
            player_week(winner), winner_region)
    on conflict do nothing;
  end loop;
  return new;
end $$;

revoke execute on function home_region_of(uuid, date), player_week(uuid, timestamptz), player_week_resets_at(uuid, timestamptz)
  from public, anon, authenticated;
