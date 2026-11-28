-- Regions come from the device's time zone (no location permission).
--
-- A region is a group of time zones that keep the same clock all year:
-- same UTC offset in January and in July. So New York, Detroit and Toronto
-- share "Eastern Time", while Arizona (no daylight saving) is separate from
-- Denver. Everyone in a region hits Saturday midnight at the same moment.
-- Nothing has launched yet, so earlier state/country regions and their test
-- data are simply replaced.

-- ---------------------------------------------------------------- remove location lookup
drop function if exists set_location(double precision, double precision);
drop table if exists region_areas;
drop extension if exists postgis;
alter table profiles rename column region_located_at to region_updated_at;

-- ---------------------------------------------------------------- time zone regions
update profiles set region = null;
update score_events set region = null;
delete from prize_passes;
delete from regions;

alter table regions add column short_name text;
alter table regions add column jan_offset int; -- minutes from UTC in mid-January
alter table regions add column jul_offset int; -- ...and mid-July
alter table regions add constraint regions_clock_unique unique (jan_offset, jul_offset);

-- Friendly names for common clocks. Others get a generated name like "UTC+5:45".
create table time_zone_names (
  jan_offset int not null,
  jul_offset int not null,
  name text not null,
  short_name text not null,
  primary key (jan_offset, jul_offset)
);
insert into time_zone_names values
  (-600, -600, 'Hawaii', 'Hawaii'),
  (-600, -540, 'Aleutian Islands', 'Aleutian'),
  (-540, -480, 'Alaska', 'Alaska'),
  (-480, -420, 'Pacific Time (US & Canada)', 'Pacific'),
  (-420, -420, 'Arizona', 'Arizona'),
  (-420, -360, 'Mountain Time (US & Canada)', 'Mountain'),
  (-360, -360, 'Mexico City & Central America', 'Mexico City'),
  (-360, -300, 'Central Time (US & Canada)', 'Central'),
  (-300, -300, 'Colombia, Peru & Panama', 'Bogotá'),
  (-300, -240, 'Eastern Time (US & Canada)', 'Eastern'),
  (-240, -240, 'Atlantic (Puerto Rico & Caribbean)', 'Atlantic'),
  (-240, -180, 'Atlantic Time (Canada)', 'Atlantic Canada'),
  (-210, -150, 'Newfoundland', 'Newfoundland'),
  (-180, -180, 'Brazil & Argentina', 'Brasília'),
  (0, 0, 'UTC & West Africa', 'UTC'),
  (0, 60, 'UK, Ireland & Portugal', 'UK & Ireland'),
  (60, 60, 'West Central Africa', 'Lagos'),
  (60, 120, 'Central Europe', 'Central Europe'),
  (120, 120, 'South Africa & Egypt', 'Johannesburg'),
  (120, 180, 'Eastern Europe', 'Eastern Europe'),
  (180, 180, 'Moscow, Istanbul & East Africa', 'Moscow'),
  (240, 240, 'Gulf (Dubai)', 'Dubai'),
  (300, 300, 'Pakistan', 'Pakistan'),
  (330, 330, 'India & Sri Lanka', 'India'),
  (345, 345, 'Nepal', 'Nepal'),
  (360, 360, 'Bangladesh', 'Bangladesh'),
  (420, 420, 'Thailand, Vietnam & Jakarta', 'Bangkok'),
  (480, 480, 'China, Singapore, Philippines & Perth', 'Singapore'),
  (540, 540, 'Japan & Korea', 'Tokyo'),
  (570, 570, 'Darwin', 'Darwin'),
  (630, 570, 'Adelaide', 'Adelaide'),
  (600, 600, 'Brisbane & Guam', 'Brisbane'),
  (660, 600, 'Sydney, Melbourne & Hobart', 'Sydney'),
  (780, 720, 'New Zealand', 'New Zealand');

create function tz_offset_minutes(tz text, at timestamptz) returns int
language sql stable as $$
  select (extract(epoch from (at at time zone tz) - (at at time zone 'UTC')) / 60)::int
$$;

-- The region for a time zone, creating it the first time anyone uses that clock.
create function region_for_tz(tz text) returns text
language plpgsql security definer set search_path = public as $$
declare
  yr int := extract(year from now())::int;
  jan int := tz_offset_minutes(tz, make_timestamptz(yr, 1, 15, 12, 0, 0, 'UTC'));
  jul int := tz_offset_minutes(tz, make_timestamptz(yr, 7, 15, 12, 0, 0, 'UTC'));
  code text;
  std int;
  label text;
  n time_zone_names;
begin
  select r.code into code from regions r where r.jan_offset = jan and r.jul_offset = jul;
  if code is not null then return code; end if;
  code := format('tz%s_%s', jan, jul);
  select * into n from time_zone_names where jan_offset = jan and jul_offset = jul;
  -- e.g. "UTC+5:45", using the standard (non-daylight-saving) offset
  std := least(jan, jul);
  label := 'UTC' || case when std < 0 then '-' else '+' end || (abs(std) / 60)
           || case when abs(std) % 60 <> 0 then ':' || lpad((abs(std) % 60)::text, 2, '0') else '' end;
  insert into regions (code, name, short_name, sort, time_zone, jan_offset, jul_offset)
  values (code, coalesce(n.name, label), coalesce(n.short_name, label), jan, tz, jan, jul)
  on conflict do nothing;
  return (select r.code from regions r where r.jan_offset = jan and r.jul_offset = jul);
end $$;

-- A profile's region always follows its time zone.
create function profile_region_from_tz() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.time_zone is distinct from old.time_zone or new.region is null then
    new.region := region_for_tz(new.time_zone);
    new.region_updated_at := now();
  end if;
  return new;
end $$;
create trigger profile_region before insert or update on profiles
  for each row execute function profile_region_from_tz();

update profiles set region = region_for_tz(time_zone), region_updated_at = now();

-- Your week runs on your own clock (which is your region's clock).
create or replace function user_tz(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select time_zone from profiles where id = u), 'America/New_York')
$$;

create or replace function my_week_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'time_zone', user_tz(auth.uid()),
    'week', current_week(),
    'resets_at', week_resets_at(),
    'region_name', (select r.name from profiles p join regions r on r.code = p.region where p.id = auth.uid()),
    'region_short_name', (select r.short_name from profiles p join regions r on r.code = p.region where p.id = auth.uid())
  )
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  add_friend_by_code(text), remove_friend(uuid), create_group(text, uuid[]), add_group_member(uuid, uuid),
  remove_group_member(uuid, uuid), create_group_invite(uuid), revoke_group_invite(uuid), join_group(text),
  transfer_group_ownership(uuid, uuid), leave_group(uuid), rename_group(uuid, text), my_allowance(),
  start_game(uuid, int, text), check_game(uuid), reveal_cells(uuid, int[]),
  is_member(uuid, uuid), can_play(uuid, uuid), is_time_zone(text),
  leaderboard(text, date), my_week_points(date), current_week(), week_resets_at(),
  my_latest_prize(), weekly_winners(date), my_week_info()
  to authenticated;
