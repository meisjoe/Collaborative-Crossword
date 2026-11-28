-- Weeks and prizes by time zone: each region's week ends Saturday at
-- midnight in that region's own time zone, and its winner gets a free week of
-- unlimited puzzles right then. Players without a region use their device's zone.

create function is_time_zone(tz text) returns boolean
language sql stable as $$ select exists (select 1 from pg_timezone_names where name = tz) $$;

alter table profiles add constraint profiles_time_zone_valid check (is_time_zone(time_zone));

alter table regions add column time_zone text;
-- States spanning two zones use the zone most residents live in.
update regions set time_zone = 'America/New_York' where code in
  ('US-CT','US-DE','US-DC','US-FL','US-GA','US-IN','US-KY','US-ME','US-MD','US-MA','US-MI','US-NH','US-NJ','US-NY',
   'US-NC','US-OH','US-PA','US-RI','US-SC','US-VT','US-VA','US-WV');
update regions set time_zone = 'America/Chicago' where code in
  ('US-AL','US-AR','US-IL','US-IA','US-KS','US-LA','US-MN','US-MS','US-MO','US-NE','US-ND','US-OK','US-SD','US-TN',
   'US-TX','US-WI');
update regions set time_zone = 'America/Denver' where code in ('US-CO','US-ID','US-MT','US-NM','US-UT','US-WY');
update regions set time_zone = 'America/Phoenix' where code = 'US-AZ';
update regions set time_zone = 'America/Los_Angeles' where code in ('US-CA','US-NV','US-OR','US-WA');
update regions set time_zone = 'America/Anchorage' where code = 'US-AK';
update regions set time_zone = 'Pacific/Honolulu' where code = 'US-HI';
update regions set time_zone = 'America/Puerto_Rico' where code = 'US-PR';
update regions set time_zone = v.tz from (values
  ('CA','America/Toronto'),('GB','Europe/London'),('IE','Europe/Dublin'),('AU','Australia/Sydney'),
  ('NZ','Pacific/Auckland'),('IN','Asia/Kolkata'),('ZA','Africa/Johannesburg'),('DE','Europe/Berlin'),
  ('FR','Europe/Paris'),('NL','Europe/Amsterdam'),('SE','Europe/Stockholm'),('PH','Asia/Manila'),
  ('SG','Asia/Singapore'),('MX','America/Mexico_City'),('ZZ','UTC')) v(code, tz)
where regions.code = v.code;
alter table regions alter column time_zone set not null;
alter table regions add constraint regions_time_zone_valid check (is_time_zone(time_zone));

-- The time zone a player's week follows: their region's, else their own.
create function user_tz(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select r.time_zone from profiles p join regions r on r.code = p.region where p.id = u and p.region <> 'ZZ'),
    (select time_zone from profiles where id = u),
    'America/New_York')
$$;

-- The Sunday a week starts on, in a given time zone (weeks end Saturday at midnight).
create function week_of(ts timestamptz, tz text) returns date
language sql stable as $$
  select d - extract(dow from d)::int from (select (ts at time zone tz)::date as d) x
$$;

drop function week_of(timestamptz);

create or replace function current_week() returns date
language sql stable security definer set search_path = public as $$ select week_of(now(), user_tz(auth.uid())) $$;

create or replace function week_resets_at() returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((current_week() + 7)::timestamp) at time zone user_tz(auth.uid())
$$;

-- Points land in the scorer's own week.
create or replace function score_words() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  sol text;
  w puzzle_words;
  winner uuid;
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
    insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week)
    values (winner, gm.id, gm.puzzle_id, w.dir, w.number,
            word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty), week_of(now(), user_tz(winner)))
    on conflict do nothing;
  end loop;
  return new;
end $$;

-- Award each region's winner once that region's week has ended in its own
-- time zone. Idempotent; runs hourly. `at` exists so tests can pick a moment.
drop function award_weekly_prizes();
create function award_weekly_prizes(at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  rg regions;
  wk date;
  r record;
  start_at timestamptz;
begin
  for rg in select * from regions where code <> 'ZZ' loop
    for wk in
      select distinct s.week from score_events s join profiles p on p.id = s.user_id
      where p.region = rg.code
        and s.week < week_of(at, rg.time_zone)          -- that region's week is over
        and s.week >= week_of(at, rg.time_zone) - 28
      order by 1
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = rg.code);
      select s.user_id, sum(s.points) as pts into r
      from score_events s join profiles p on p.id = s.user_id
      where s.week = wk and p.region = rg.code
      group by s.user_id
      having sum(s.points) > 0
      order by sum(s.points) desc, max(s.created_at) asc
      limit 1;
      continue when r.user_id is null;
      -- Back-to-back wins stack.
      select greatest(at, coalesce(max(ends_at), at)) into start_at from prize_passes where user_id = r.user_id;
      insert into prize_passes (week, region, user_id, points, starts_at, ends_at)
      values (wk, rg.code, r.user_id, r.pts, start_at, start_at + make_interval(days => config_int('prize_days')));
      awarded := awarded + 1;
    end loop;
  end loop;
  return awarded;
end $$;

delete from app_config where key = 'leaderboard_time_zone';

-- What time zone your week follows, for the app to show.
create function my_week_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'time_zone', user_tz(auth.uid()),
    'week', current_week(),
    'resets_at', week_resets_at(),
    'region_name', (select r.name from profiles p join regions r on r.code = p.region where p.id = auth.uid() and p.region <> 'ZZ')
  )
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  add_friend_by_code(text), remove_friend(uuid), create_group(text, uuid[]), add_group_member(uuid, uuid),
  remove_group_member(uuid, uuid), create_group_invite(uuid), revoke_group_invite(uuid), join_group(text),
  transfer_group_ownership(uuid, uuid), leave_group(uuid), rename_group(uuid, text), my_allowance(),
  start_game(uuid, int, text), check_game(uuid), reveal_cells(uuid, int[]),
  is_member(uuid, uuid), can_play(uuid, uuid),
  set_region(text), leaderboard(text, date), my_week_points(date), current_week(), week_resets_at(),
  my_latest_prize(), weekly_winners(date), my_week_info()
  to authenticated;
-- Used inside the profile check constraint when players update their time zone.
grant execute on function is_time_zone(text) to authenticated;

select cron.unschedule('weekly-prizes');
select cron.schedule('weekly-prizes', '7 * * * *', $$select public.award_weekly_prizes()$$);
