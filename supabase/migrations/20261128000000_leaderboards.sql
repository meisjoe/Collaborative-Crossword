-- Leaderboards: points for solving words, weekly global / regional / friends
-- rankings, and a free week of unlimited puzzles for each region's winner.

insert into app_config (key, value) values
  ('leaderboard_time_zone', '"America/New_York"'), -- weeks reset Saturday at midnight here
  ('prize_days', '7');

-- ---------------------------------------------------------------- regions

create table regions (
  code text primary key,
  name text not null,
  sort int not null default 0
);

insert into regions (code, name, sort) values
  ('US-AL','Alabama',1),('US-AK','Alaska',1),('US-AZ','Arizona',1),('US-AR','Arkansas',1),('US-CA','California',1),
  ('US-CO','Colorado',1),('US-CT','Connecticut',1),('US-DE','Delaware',1),('US-DC','District of Columbia',1),('US-FL','Florida',1),
  ('US-GA','Georgia',1),('US-HI','Hawaii',1),('US-ID','Idaho',1),('US-IL','Illinois',1),('US-IN','Indiana',1),
  ('US-IA','Iowa',1),('US-KS','Kansas',1),('US-KY','Kentucky',1),('US-LA','Louisiana',1),('US-ME','Maine',1),
  ('US-MD','Maryland',1),('US-MA','Massachusetts',1),('US-MI','Michigan',1),('US-MN','Minnesota',1),('US-MS','Mississippi',1),
  ('US-MO','Missouri',1),('US-MT','Montana',1),('US-NE','Nebraska',1),('US-NV','Nevada',1),('US-NH','New Hampshire',1),
  ('US-NJ','New Jersey',1),('US-NM','New Mexico',1),('US-NY','New York',1),('US-NC','North Carolina',1),('US-ND','North Dakota',1),
  ('US-OH','Ohio',1),('US-OK','Oklahoma',1),('US-OR','Oregon',1),('US-PA','Pennsylvania',1),('US-RI','Rhode Island',1),
  ('US-SC','South Carolina',1),('US-SD','South Dakota',1),('US-TN','Tennessee',1),('US-TX','Texas',1),('US-UT','Utah',1),
  ('US-VT','Vermont',1),('US-VA','Virginia',1),('US-WA','Washington',1),('US-WV','West Virginia',1),('US-WI','Wisconsin',1),
  ('US-WY','Wyoming',1),('US-PR','Puerto Rico',1),
  ('CA','Canada',2),('GB','United Kingdom',2),('IE','Ireland',2),('AU','Australia',2),('NZ','New Zealand',2),
  ('IN','India',2),('ZA','South Africa',2),('DE','Germany',2),('FR','France',2),('NL','Netherlands',2),
  ('SE','Sweden',2),('PH','Philippines',2),('SG','Singapore',2),('MX','Mexico',2),
  ('ZZ','Somewhere else',3);

alter table profiles add column region text references regions;
alter table profiles add column region_changed_at timestamptz;

-- Pick your region. Changeable once a week, so nobody can hop regions to win prizes.
create function set_region(code text) returns void
language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if p.region is not distinct from code then return; end if;
  if p.region_changed_at is not null and p.region_changed_at > now() - interval '7 days' then
    raise exception 'region_change_too_soon';
  end if;
  if not exists (select 1 from regions where regions.code = set_region.code) then
    raise exception 'unknown_region';
  end if;
  update profiles set region = code, region_changed_at = now() where id = auth.uid();
end $$;

-- Players may edit only their name and time zone directly; region goes
-- through set_region, and the friend code never changes.
revoke update on profiles from authenticated;
grant update (display_name, time_zone) on profiles to authenticated;

-- ---------------------------------------------------------------- weeks

-- The Sunday a leaderboard week starts on (weeks end Saturday at midnight).
create function week_of(ts timestamptz) returns date
language sql stable security definer set search_path = public as $$
  select d - extract(dow from d)::int
  from (select (ts at time zone (select value #>> '{}' from app_config where key = 'leaderboard_time_zone'))::date as d) x
$$;

create function current_week() returns date
language sql stable security definer set search_path = public as $$ select week_of(now()) $$;

-- When the current week's leaderboard resets.
create function week_resets_at() returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((current_week() + 7)::timestamp) at time zone (select value #>> '{}' from app_config where key = 'leaderboard_time_zone')
$$;

-- ---------------------------------------------------------------- word scoring

-- Each answer in a puzzle with what makes it hard. Server-only, like the answers.
create table puzzle_words (
  puzzle_id uuid not null references puzzles on delete cascade,
  dir text not null check (dir in ('across', 'down')),
  number int not null,
  cells int[] not null,             -- cell indexes (row * size + col)
  zipf real not null default 3,     -- how common the word is in US usage
  abbreviation boolean not null default false,
  clue_difficulty smallint not null default 2 check (clue_difficulty between 1 and 3),
  primary key (puzzle_id, dir, number)
);
alter table puzzle_words enable row level security; -- no policies: players never read it

-- Points for solving one word: letters x rarity bonus x clue bonus.
create function word_points(len int, zipf real, abbreviation boolean, clue_difficulty smallint) returns int
language sql immutable as $$
  select round(
    len
    * case when abbreviation then 1.0
           when zipf >= 4.5 then 1.0      -- very common
           when zipf >= 3.25 then 1.25    -- common
           when zipf >= 2.5 then 1.5      -- less common
           else 2.0 end                   -- rare
    * case clue_difficulty when 1 then 1.0 when 2 then 1.5 else 2.0 end
  )::int
$$;

create table score_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,
  game_id uuid not null references games on delete cascade,
  puzzle_id uuid not null references puzzles on delete cascade,
  dir text not null,
  number int not null,
  points int not null,
  week date not null,
  created_at timestamptz not null default now(),
  unique (game_id, dir, number)
);
create index on score_events (week, user_id);
create index on score_events (user_id, puzzle_id);
alter table score_events enable row level security;
create policy "see own points" on score_events for select to authenticated using (user_id = auth.uid());

-- When a square changes, any word through it that is now complete and right
-- earns points for whoever typed most of it (ties: whoever finished it).
-- Revealed words score nothing, and nobody scores the same puzzle twice.
create function score_words() returns trigger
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
    -- complete and correct, nothing revealed?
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
            word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty), current_week())
    on conflict do nothing;
  end loop;
  return new;
end $$;

create trigger game_cells_score after insert or update on game_cells
  for each row execute function score_words();

-- ---------------------------------------------------------------- leaderboards

-- Weekly rankings. scope: 'global', 'region' (yours), or 'friends' (you + friends).
-- Returns the top 100 plus your own row if you're further down.
create function leaderboard(scope text, wk date default null)
returns table (rank bigint, user_id uuid, display_name text, region text, points bigint, is_me boolean)
language sql stable security definer set search_path = public as $$
  with me as (select id, region from profiles where id = auth.uid()),
  week as (select coalesce(wk, current_week()) as w),
  pool as (
    select p.id, p.display_name, p.region from profiles p, me
    where case scope
      when 'global' then true
      when 'region' then p.region is not null and p.region = me.region
      when 'friends' then p.id = me.id or are_friends(p.id, me.id)
      else false end
  ),
  totals as (
    select pool.id, pool.display_name, pool.region, coalesce(sum(s.points), 0) as points, max(s.created_at) as last_at
    from pool
    left join score_events s on s.user_id = pool.id and s.week = (select w from week)
    group by pool.id, pool.display_name, pool.region
    having coalesce(sum(s.points), 0) > 0 or pool.id = (select id from me)
  ),
  ranked as (
    select rank() over (order by t.points desc, t.last_at asc nulls last) as rank, t.*
    from totals t
  )
  select r.rank, r.id, r.display_name, r.region, r.points, r.id = (select id from me)
  from ranked r
  where r.rank <= 100 or r.id = (select id from me)
  order by r.rank, r.display_name
$$;

-- Your total for a week (default: this week).
create function my_week_points(wk date default null) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(points), 0)::int from score_events where user_id = auth.uid() and week = coalesce(wk, current_week())
$$;

-- ---------------------------------------------------------------- prizes

create table prize_passes (
  week date not null,                 -- the week that was won
  region text not null references regions,
  user_id uuid not null references profiles on delete cascade,
  points int not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  primary key (week, region)
);
alter table prize_passes enable row level security;
create policy "see own prizes" on prize_passes for select to authenticated using (user_id = auth.uid());

-- Award each region's winner for finished weeks (idempotent; safe to run often).
-- Winner: most points; ties go to whoever got there first.
create function award_weekly_prizes() returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  wk date;
  r record;
  start_at timestamptz;
begin
  for wk in select distinct week from score_events where week < current_week() and week >= current_week() - 28 order by week loop
    for r in
      select distinct on (p.region) p.region, s.user_id, sum(s.points) as pts, max(s.created_at) as last_at
      from score_events s join profiles p on p.id = s.user_id
      where s.week = wk and p.region is not null and p.region <> 'ZZ'
      group by p.region, s.user_id
      having sum(s.points) > 0
      order by p.region, sum(s.points) desc, max(s.created_at) asc
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = r.region);
      -- Back-to-back wins stack.
      select greatest(now(), coalesce(max(ends_at), now())) into start_at from prize_passes where user_id = r.user_id;
      insert into prize_passes (week, region, user_id, points, starts_at, ends_at)
      values (wk, r.region, r.user_id, r.pts, start_at, start_at + make_interval(days => config_int('prize_days')));
      awarded := awarded + 1;
    end loop;
  end loop;
  return awarded;
end $$;

-- Prize passes count as unlimited.
create or replace function my_allowance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'subscribed', exists (select 1 from subscriptions where user_id = auth.uid() and active_until > now()),
    'prize_until', (select max(ends_at) from prize_passes where user_id = auth.uid() and ends_at > now()),
    'free_per_day', config_int('free_daily_starts'),
    'free_used_today', (select count(*) from games where started_by = auth.uid() and paid_with = 'free' and started_at >= local_day_start(auth.uid())),
    'credits', coalesce((select balance from puzzle_credits where user_id = auth.uid()), 0)
  )
$$;

alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check check (paid_with in ('free', 'subscription', 'prize', 'credit'));

create or replace function start_game(g uuid default null, want_size int default null, want_difficulty text default null)
returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  allowance jsonb;
  paid text;
  pz uuid;
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));

  allowance := my_allowance();
  if (allowance ->> 'subscribed')::boolean then
    paid := 'subscription';
  elsif allowance ->> 'prize_until' is not null then
    paid := 'prize';
  elsif (allowance ->> 'free_used_today')::int < (allowance ->> 'free_per_day')::int then
    paid := 'free';
  elsif (allowance ->> 'credits')::int > 0 then
    paid := 'credit';
  else
    raise exception 'daily_limit_reached';
  end if;

  select p.id into pz
  from puzzles p
  where p.published
    and (want_size is null or p.size = want_size)
    and (want_difficulty is null or p.difficulty = want_difficulty)
  order by
    exists (
      select 1 from games x
      where x.puzzle_id = p.id
        and (x.started_by = me or x.group_id = g
             or (x.group_id is not null and is_member(x.group_id, me)))
    ),
    random()
  limit 1;
  if pz is null then raise exception 'no_puzzle_available'; end if;

  if paid = 'credit' then
    update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = me;
  end if;
  insert into games (puzzle_id, group_id, started_by, paid_with)
  values (pz, g, me, paid) returning * into gm;
  return gm;
end $$;

-- Most recent prize, for the "you won" banner.
create function my_latest_prize() returns prize_passes
language sql stable security definer set search_path = public as $$
  select * from prize_passes where user_id = auth.uid() order by week desc limit 1
$$;

-- Winners of a week (default: last week), for showing on the leaderboard.
create function weekly_winners(wk date default null)
returns table (region text, region_name text, display_name text, points int)
language sql stable security definer set search_path = public as $$
  select pp.region, rg.name, p.display_name, pp.points
  from prize_passes pp join regions rg on rg.code = pp.region join profiles p on p.id = pp.user_id
  where pp.week = coalesce(wk, current_week() - 7)
  order by rg.sort, rg.name
$$;

create policy "regions readable" on regions for select to authenticated using (true);
alter table regions enable row level security;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  add_friend_by_code(text), remove_friend(uuid), create_group(text, uuid[]), add_group_member(uuid, uuid),
  remove_group_member(uuid, uuid), create_group_invite(uuid), revoke_group_invite(uuid), join_group(text),
  transfer_group_ownership(uuid, uuid), leave_group(uuid), rename_group(uuid, text), my_allowance(),
  start_game(uuid, int, text), check_game(uuid), reveal_cells(uuid, int[]),
  is_member(uuid, uuid), can_play(uuid, uuid),
  set_region(text), leaderboard(text, date), my_week_points(date), current_week(), week_resets_at(),
  my_latest_prize(), weekly_winners(date)
  to authenticated;

-- Run the prize job every hour (it only awards finished weeks, once each).
create extension if not exists pg_cron;
select cron.schedule('weekly-prizes', '7 * * * *', $$select public.award_weekly_prizes()$$);
