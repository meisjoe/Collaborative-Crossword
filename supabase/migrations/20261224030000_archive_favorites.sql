-- Puzzle archive and favorites. Me → Puzzle archive lists every puzzle you've
-- finished (solo, daily, races and group puzzles you typed in), newest first,
-- with your time and points. Star a puzzle to keep it in Favorites. "Play
-- again" starts a fresh solo copy for free: replays never earn points and
-- don't count toward streaks or stats.

create table puzzle_favorites (
  user_id uuid not null references profiles on delete cascade,
  puzzle_id uuid not null references puzzles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, puzzle_id)
);
alter table puzzle_favorites enable row level security;
revoke all on table puzzle_favorites from public, anon, authenticated;
grant all on table puzzle_favorites to service_role;

alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check
  check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit', 'daily', 'race', 'replay'));
alter table games add column replay_of uuid references games on delete set null;

-- Puzzles I finished (or helped finish), whether or not I started the game.
create function finished_by(u uuid) returns table (game_id uuid)
language sql stable security definer set search_path = public as $$
  select g.id from games g
  where g.completed_at is not null
    and (g.started_by = u and g.group_id is null
         or exists (select 1 from cell_entries e where e.game_id = g.id and e.user_id = u and not e.revealed))
$$;

-- Star or unstar a puzzle. Only puzzles you've played can be starred.
create function set_favorite(pz uuid, fav boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if fav then
    if not exists (select 1 from games g where g.puzzle_id = pz and g.id in (select fb.game_id from finished_by(me) fb)) then
      raise exception 'not_found';
    end if;
    insert into puzzle_favorites (user_id, puzzle_id) values (me, pz) on conflict do nothing;
  else
    delete from puzzle_favorites where user_id = me and puzzle_id = pz;
  end if;
  return fav;
end $$;

-- The archive, newest first, 30 at a time (pass the last row's completed_at
-- as `before` for the next page). One row per finished game.
create function my_archive(only_favorites boolean default false, before timestamptz default null, max_rows int default 30)
returns table (
  game_id uuid, puzzle_id uuid, title text, size int, level text, difficulty_score int,
  completed_at timestamptz, secs int, group_id uuid, group_name text, daily date,
  race boolean, replay boolean, points int, favorite boolean
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  return query
  select g.id, p.id, p.title, p.size, level_of(p.size, p.difficulty_score), p.difficulty_score,
    g.completed_at, extract(epoch from g.completed_at - g.started_at)::int,
    g.group_id, gr.name, g.daily, g.paid_with = 'race', g.paid_with = 'replay',
    coalesce((select sum(s.points) from score_events s where s.game_id = g.id and s.user_id = me and s.settled), 0)::int,
    exists (select 1 from puzzle_favorites f where f.user_id = me and f.puzzle_id = p.id)
  from games g
  join puzzles p on p.id = g.puzzle_id
  left join groups gr on gr.id = g.group_id
  where g.id in (select fb.game_id from finished_by(me) fb)
    and (before is null or g.completed_at < before)
    and (not only_favorites or exists (select 1 from puzzle_favorites f where f.user_id = me and f.puzzle_id = p.id))
  order by g.completed_at desc
  limit least(greatest(coalesce(max_rows, 30), 1), 100);
end $$;

-- Play a finished puzzle again, solo and free. Carries on with an unfinished
-- replay of the same puzzle if there is one.
create function replay_puzzle(pz uuid) returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  orig uuid;
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select g.id into orig from games g
  where g.puzzle_id = pz and g.id in (select fb.game_id from finished_by(me) fb)
  order by g.completed_at desc limit 1;
  if orig is null then raise exception 'not_found'; end if;
  perform pg_advisory_xact_lock(hashtext('replay ' || me::text));
  select * into gm from games g
  where g.started_by = me and g.puzzle_id = pz and g.paid_with = 'replay' and g.completed_at is null
  limit 1;
  if found then return gm; end if;
  insert into games (puzzle_id, group_id, started_by, paid_with, replay_of)
  values (pz, null, me, 'replay', orig) returning * into gm;
  return gm;
end $$;

-- Replays never score, even for words that were revealed the first time.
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
  if gm.paid_with = 'replay' then return new; end if;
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

-- Streaks and stats leave replays out.
create or replace function solve_days(u uuid) returns table (day date)
language sql stable security definer set search_path = public as $$
  select distinct (g.completed_at at time zone coalesce(p.time_zone, 'UTC'))::date
  from games g
  join profiles p on p.id = u
  where g.completed_at is not null and g.paid_with <> 'replay'
    and (g.started_by = u and g.group_id is null
         or exists (select 1 from cell_entries e where e.game_id = g.id and e.user_id = u and not e.revealed))
$$;

create or replace function my_stats() returns jsonb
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
    where g.completed_at is not null and g.paid_with <> 'replay'
      and (g.started_by = me and g.group_id is null
           or exists (select 1 from cell_entries e where e.game_id = g.id and e.user_id = me and not e.revealed))
  )
  select jsonb_build_object(
    'solved', (select count(*) from played),
    'solo', (select count(*) from played where group_id is null),
    'with_groups', (select count(*) from played where group_id is not null),
    'by_level', coalesce((select jsonb_object_agg(level, n) from (select level, count(*) n from played group by level) x), '{}'),
    'fastest_solo', coalesce((select jsonb_object_agg(level, secs) from (
        select level, min(extract(epoch from completed_at - started_at))::int secs from played where group_id is null group by level) x), '{}'),
    'words', (select count(*) from score_events where user_id = me and settled),
    'points', (select coalesce(sum(points), 0) from score_events where user_id = me and settled),
    'best_week', (select coalesce(max(w), 0) from (select sum(points) w from score_events where user_id = me and settled group by week) x),
    'current_streak', s.current_streak,
    'longest_streak', s.longest_streak,
    'played_today', s.played_today,
    'days_played', (select count(*) from solve_days(me)),
    'favorites', (select count(*) from puzzle_favorites where user_id = me)
  ) into result;
  return result;
end $$;

revoke execute on function finished_by(uuid), set_favorite(uuid, boolean), my_archive(boolean, timestamptz, int), replay_puzzle(uuid) from public, anon, authenticated;
grant execute on function set_favorite(uuid, boolean), my_archive(boolean, timestamptz, int), replay_puzzle(uuid) to authenticated;
grant execute on function finished_by(uuid), set_favorite(uuid, boolean), my_archive(boolean, timestamptz, int), replay_puzzle(uuid) to service_role;
revoke execute on function solve_days(uuid) from public, anon, authenticated;

create function is_favorite(pz uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from puzzle_favorites where user_id = auth.uid() and puzzle_id = pz)
$$;
revoke execute on function is_favorite(uuid) from public, anon;
grant execute on function is_favorite(uuid) to authenticated, service_role;
