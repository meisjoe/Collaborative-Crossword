-- Points stay hidden while a puzzle is being solved, so they can't be used to
-- check answers. A solved word is recorded with its base points; the points
-- are settled (help penalties applied, made visible, counted on leaderboards)
-- when the puzzle is finished, or when the player's week ends if it isn't.

alter table score_events add column base_points int;
alter table score_events add column settled boolean not null default false;
alter table score_events add column settled_at timestamptz;
update score_events set base_points = points, settled = true, settled_at = created_at;
alter table score_events alter column base_points set not null;

-- Players only ever see their settled points.
drop policy "see own points" on score_events;
create policy "see own settled points" on score_events for select to authenticated
  using (user_id = auth.uid() and settled);

-- Record solved words unsettled, with base points only.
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
    insert into score_events (user_id, game_id, puzzle_id, dir, number, base_points, points, settled, week, region)
    values (winner, gm.id, gm.puzzle_id, w.dir, w.number,
            word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty), 0, false,
            player_week(winner), winner_region)
    on conflict do nothing;
  end loop;
  return new;
end $$;

-- Settle: apply each word's help penalties and make the points count.
create function settle_events(where_game uuid default null, closed_before timestamptz default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update score_events s
  set points = floor(s.base_points * word_multiplier(s.game_id, s.dir, s.number))::int,
      settled = true,
      settled_at = now()
  where not s.settled
    and (where_game is null or s.game_id = where_game)
    and (closed_before is null or s.week < player_week(s.user_id, closed_before));
  get diagnostics n = row_count;
  return n;
end $$;

-- Finishing a puzzle settles its points.
create function settle_on_finish() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.completed_at is not null and old.completed_at is null then
    perform settle_events(new.id, null);
  end if;
  return new;
end $$;
create trigger games_settle after update on games for each row execute function settle_on_finish();

-- Help applies to a word whether or not it's already right (so using help
-- reveals nothing), and is charged when the points settle.
create or replace function open_words(gm uuid, target_cells int[]) returns setof puzzle_words
language sql stable security definer set search_path = public as $$
  select w.* from puzzle_words w join games g on g.puzzle_id = w.puzzle_id
  where g.id = gm and w.cells && target_cells
$$;

create or replace function get_hint(gm uuid, d text, num int) returns text
language plpgsql security definer set search_path = public as $$
declare
  w puzzle_words;
  used int;
  clue text;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  if exists (select 1 from games where id = gm and completed_at is not null) then raise exception 'game_finished'; end if;
  select pw.* into w from puzzle_words pw join games g on g.puzzle_id = pw.puzzle_id
  where g.id = gm and pw.dir = d and pw.number = num;
  if not found then raise exception 'no_such_word'; end if;
  select count(*) into used from game_hints where game_id = gm and dir = d and number = num;
  if used >= cardinality(w.alt_clues) then raise exception 'no_more_hints'; end if;
  clue := w.alt_clues[used + 1];
  insert into game_hints (game_id, dir, number, clue, used_by) values (gm, d, num, clue, auth.uid());
  perform note_help(gm, d, num, true, false, false);
  return clue;
end $$;

-- Reveal only counts where it changes something: squares that were empty or
-- wrong. Revealing a square you already had right shows nothing new.
create or replace function reveal_cells(gm uuid, cells int[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  sol text;
  targets int[];
  w puzzle_words;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  if exists (select 1 from games where id = gm and completed_at is not null) then raise exception 'game_finished'; end if;
  select s.solution into sol from games x join puzzle_solutions s on s.puzzle_id = x.puzzle_id where x.id = gm;
  select coalesce(array_agg(i - 1), '{}') into targets
  from generate_series(1, length(sol)) i
  where substr(sol, i, 1) <> '#'
    and (cells is null or (i - 1) = any (cells))
    and not exists (
      select 1 from game_cells c where c.game_id = gm and c.idx = i - 1 and c.letter = substr(sol, i, 1)
    );
  if cardinality(targets) = 0 then return; end if;
  for w in select * from open_words(gm, targets) loop
    perform note_help(gm, w.dir, w.number, false, false, true);
  end loop;
  insert into game_cells (game_id, idx, letter, filled_by, revealed)
  select gm, t, substr(sol, t + 1, 1), null, true from unnest(targets) t
  on conflict (game_id, idx) do update set letter = excluded.letter, revealed = true, filled_by = null;
end $$;

-- Word values no longer say whether a word is solved.
drop function word_values(uuid);
create function word_values(gm uuid)
returns table (dir text, number int, base_points int, multiplier numeric, points int, hints_left int)
language sql stable security definer set search_path = public as $$
  select w.dir, w.number,
         word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty),
         word_multiplier(gm, w.dir, w.number),
         floor(word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty) * word_multiplier(gm, w.dir, w.number))::int,
         cardinality(w.alt_clues) - (select count(*) from game_hints h where h.game_id = gm and h.dir = w.dir and h.number = w.number)::int
  from puzzle_words w join games g on g.puzzle_id = w.puzzle_id
  where g.id = gm and can_play(gm)
$$;

-- Your points for a finished puzzle.
create function my_game_points(gm uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(points), 0)::int from score_events where game_id = gm and user_id = auth.uid() and settled
$$;

-- Leaderboards, home regions and prizes only count settled points.
create or replace function weekly_home_regions(wk date)
returns table (user_id uuid, region text, total bigint)
language sql stable security definer set search_path = public as $$
  with by_region as (
    select s.user_id, s.region, sum(s.points) as pts, max(s.created_at) as last_at
    from score_events s
    where s.week = wk and s.region is not null and s.settled
    group by s.user_id, s.region
  ),
  home as (
    select distinct on (b.user_id) b.user_id, b.region
    from by_region b
    order by b.user_id, b.pts desc, b.last_at desc
  )
  select h.user_id, h.region, (select sum(s.points) from score_events s where s.user_id = h.user_id and s.week = wk and s.settled)
  from home h
$$;

create or replace function my_week_points(wk date default null) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(points), 0)::int from score_events
  where user_id = auth.uid() and week = coalesce(wk, current_week()) and settled
$$;

-- The hourly prize job first settles points from weeks that have ended.
create or replace function award_weekly_prizes(at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  rg regions;
  wk date;
  month_start date;
  winner record;
  start_at timestamptz;
begin
  perform settle_events(null, at);
  for rg in select * from regions loop
    month_start := date_trunc('month', at at time zone rg.time_zone)::date;
    for wk in
      select distinct s.week from score_events s
      where s.region = rg.code and s.settled
        and s.week < week_of(at, rg.time_zone)
        and s.week >= week_of(at, rg.time_zone) - 28
      order by 1
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = rg.code);
      for winner in
        with eligible as (
          select h.user_id, h.total from weekly_home_regions(wk) h
          where h.region = rg.code and h.total > 0
            and not exists (
              select 1 from prize_passes pp
              where pp.user_id = h.user_id
                and date_trunc('month', pp.awarded_at at time zone rg.time_zone)::date = month_start
            )
        )
        select e.user_id, e.total from eligible e where e.total = (select max(total) from eligible)
      loop
        select greatest(at, coalesce(max(ends_at), at)) into start_at from prize_passes where user_id = winner.user_id;
        insert into prize_passes (week, region, user_id, points, starts_at, ends_at, awarded_at)
        values (wk, rg.code, winner.user_id, winner.total, start_at, start_at + make_interval(days => config_int('prize_days')), at);
        awarded := awarded + 1;
      end loop;
    end loop;
  end loop;
  return awarded;
end $$;

revoke execute on function settle_events(uuid, timestamptz) from public, anon, authenticated;
grant execute on function word_values(uuid), my_game_points(uuid) to authenticated;
