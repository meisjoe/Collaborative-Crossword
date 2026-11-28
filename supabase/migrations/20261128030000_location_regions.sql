-- Region comes from the device's location, and each account can win at most
-- one prize per calendar month.
--
-- The app sends an approximate location; the server finds the state (US) or
-- country it falls in using public-domain Natural Earth boundaries
-- (scripts/load-region-areas.mjs). Coordinates are used for the lookup only
-- and are never stored.

create extension if not exists postgis with schema extensions;

create table region_areas (
  id bigint generated always as identity primary key,
  region text not null references regions,
  geom extensions.geometry(MultiPolygon, 4326) not null
);
create index region_areas_geom on region_areas using gist (geom);
alter table region_areas enable row level security; -- server-only

alter table profiles add column region_located_at timestamptz;

drop function set_region(text);

-- Set your region from where your device is. Returns the region, or null if
-- the spot isn't in any known area (e.g. at sea), leaving your region as it was.
create function set_location(lat double precision, lon double precision) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  found text;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if lat not between -90 and 90 or lon not between -180 and 180 then raise exception 'bad_location'; end if;
  select a.region into found
  from region_areas a
  where st_covers(a.geom, st_setsrid(st_makepoint(lon, lat), 4326))
  order by (a.region = 'ZZ') -- a named region beats "somewhere else"
  limit 1;
  if found is null then return null; end if;
  update profiles set region = found, region_located_at = now() where id = auth.uid();
  return (select jsonb_build_object('code', code, 'name', name) from regions where code = found);
end $$;

-- Points count toward the region you were in when you scored them, so a
-- weekend trip doesn't move the rest of your week.
alter table score_events add column region text references regions;
update score_events s set region = p.region from profiles p where p.id = s.user_id and s.region is null;
create index on score_events (week, region);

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
            week_of(now(), user_tz(winner)), winner_region)
    on conflict do nothing;
  end loop;
  return new;
end $$;

-- Region board = points scored in your current region this week.
create or replace function leaderboard(scope text, wk date default null)
returns table (rank bigint, user_id uuid, display_name text, region text, points bigint, is_me boolean)
language sql stable security definer set search_path = public as $$
  with me as (select id, region from profiles where id = auth.uid()),
  week as (select coalesce(wk, current_week()) as w),
  events as (
    select s.* from score_events s, me
    where s.week = (select w from week)
      and case scope
        when 'global' then true
        when 'region' then me.region is not null and s.region = me.region
        when 'friends' then s.user_id = me.id or are_friends(s.user_id, me.id)
        else false end
  ),
  totals as (
    select e.user_id as id, sum(e.points) as points, max(e.created_at) as last_at from events e group by e.user_id
    union all
    select me.id, 0, null from me where not exists (select 1 from events e where e.user_id = me.id)
  ),
  ranked as (
    select rank() over (order by t.points desc, t.last_at asc nulls last) as rank, t.*
    from totals t
  )
  select r.rank, r.id, p.display_name, p.region, r.points, r.id = (select id from me)
  from ranked r join profiles p on p.id = r.id
  where r.rank <= 100 or r.id = (select id from me)
  order by r.rank, p.display_name
$$;

-- Prizes: each region's top player once its week ends in its own time zone,
-- skipping anyone who has already won this calendar month (the prize then goes
-- to the next player in that region).
alter table prize_passes add column awarded_at timestamptz;
update prize_passes set awarded_at = starts_at where awarded_at is null;
alter table prize_passes alter column awarded_at set not null;

drop function award_weekly_prizes(timestamptz);
create function award_weekly_prizes(at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  rg regions;
  wk date;
  r record;
  month_start date;
  start_at timestamptz;
begin
  for rg in select * from regions where code <> 'ZZ' loop
    month_start := date_trunc('month', at at time zone rg.time_zone)::date;
    for wk in
      select distinct s.week from score_events s
      where s.region = rg.code
        and s.week < week_of(at, rg.time_zone)
        and s.week >= week_of(at, rg.time_zone) - 28
      order by 1
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = rg.code);
      select s.user_id, sum(s.points) as pts into r
      from score_events s
      where s.week = wk and s.region = rg.code
        and not exists (
          select 1 from prize_passes pp
          where pp.user_id = s.user_id
            and date_trunc('month', pp.awarded_at at time zone rg.time_zone)::date = month_start
        )
      group by s.user_id
      having sum(s.points) > 0
      order by sum(s.points) desc, max(s.created_at) asc
      limit 1;
      continue when r.user_id is null;
      select greatest(at, coalesce(max(ends_at), at)) into start_at from prize_passes where user_id = r.user_id;
      insert into prize_passes (week, region, user_id, points, starts_at, ends_at, awarded_at)
      values (wk, rg.code, r.user_id, r.pts, start_at, start_at + make_interval(days => config_int('prize_days')), at);
      awarded := awarded + 1;
    end loop;
  end loop;
  return awarded;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  add_friend_by_code(text), remove_friend(uuid), create_group(text, uuid[]), add_group_member(uuid, uuid),
  remove_group_member(uuid, uuid), create_group_invite(uuid), revoke_group_invite(uuid), join_group(text),
  transfer_group_ownership(uuid, uuid), leave_group(uuid), rename_group(uuid, text), my_allowance(),
  start_game(uuid, int, text), check_game(uuid), reveal_cells(uuid, int[]),
  is_member(uuid, uuid), can_play(uuid, uuid), is_time_zone(text),
  set_location(double precision, double precision), leaderboard(text, date), my_week_points(date),
  current_week(), week_resets_at(), my_latest_prize(), weekly_winners(date), my_week_info()
  to authenticated;
