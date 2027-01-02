-- Letter Set: a second game type. Seven different letters; find every common
-- word of 4 to 7 letters made only from them (a letter may repeat in a word).
-- Less common real words are bonus words: they score but aren't needed.
--
-- * Today's Letter Set is free: one solo game a day, and each group gets its
--   own shared game of the same letters. It doesn't count toward the limit.
-- * Extra Letter Sets use one puzzle from the same daily allowance as
--   crosswords (free starts, then subscription/gift/prize/credits).
-- * The answer lists are in letter_answers, which players can't read; words
--   are checked by letter_submit on the server.
-- Puzzles come from generator/letter-game.mjs (see scripts/letter-puzzles-sql.mjs).

create table letter_puzzles (
  id uuid primary key default gen_random_uuid(),
  letters text not null unique check (letters ~ '^[A-Z]{7}$'),
  -- Required words by length, e.g. {"4": 21, "5": 6, "6": 4}: enough to draw the blanks.
  counts jsonb not null,
  total_words int not null,
  total_points int not null,
  daily_on date unique,
  created_at timestamptz not null default now()
);
alter table letter_puzzles enable row level security;
create policy "letter puzzles are public" on letter_puzzles for select to authenticated using (true);

-- The answers. No policies: only these functions read them.
create table letter_answers (
  puzzle_id uuid primary key references letter_puzzles on delete cascade,
  words text[] not null,
  bonus text[] not null default '{}'
);
alter table letter_answers enable row level security;

create table letter_games (
  id uuid primary key default gen_random_uuid(),
  puzzle_id uuid not null references letter_puzzles,
  group_id uuid references groups on delete cascade,
  started_by uuid not null references auth.users on delete cascade,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  daily date,
  paid_with text not null check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit', 'daily'))
);
create unique index letter_games_one_daily_solo on letter_games (started_by, daily) where daily is not null and group_id is null;
create unique index letter_games_one_daily_group on letter_games (group_id, daily) where daily is not null and group_id is not null;
create index letter_games_group on letter_games (group_id, started_at desc);
create index letter_games_starter on letter_games (started_by, started_at desc);

create table letter_finds (
  game_id uuid not null references letter_games on delete cascade,
  word text not null,
  user_id uuid references auth.users on delete set null,
  points int not null,
  bonus boolean not null default false,
  found_at timestamptz not null default now(),
  primary key (game_id, word)
);

-- Who can see and play a letter game: its starter if solo, its group's members otherwise.
create function can_play_letters(gm uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from letter_games g
    where g.id = gm and (case when g.group_id is null then g.started_by = u else is_member(g.group_id, u) end)
  )
$$;

alter table letter_games enable row level security;
alter table letter_finds enable row level security;
create policy "see my letter games" on letter_games for select to authenticated using (can_play_letters(id));
create policy "see finds in my letter games" on letter_finds for select to authenticated using (can_play_letters(game_id));
alter publication supabase_realtime add table letter_finds, letter_games;

-- Points for a word: 1 for 4 letters, one more per extra letter, +3 if it uses all 7.
create function letter_points(w text, letters text) returns int
language sql immutable as $$
  select length(w) - 3 + case when (select count(distinct c) from regexp_split_to_table(w, '') c) = length(letters) then 3 else 0 end
$$;

-- How a start beyond the free ones is paid for, the same order as start_game.
-- Raises daily_limit_reached when nothing's left; takes a credit if that's what pays.
create function pay_for_start() returns text
language plpgsql security definer set search_path = public as $$
declare
  a jsonb := my_allowance();
begin
  if (a ->> 'subscribed')::boolean then return 'subscription'; end if;
  if a ->> 'gift_until' is not null then return 'gift'; end if;
  if a ->> 'prize_until' is not null then return 'prize'; end if;
  if (a ->> 'free_used_today')::int < (a ->> 'free_per_day')::int then return 'free'; end if;
  if (a ->> 'credits')::int > 0 then
    update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = auth.uid();
    return 'credit';
  end if;
  raise exception 'daily_limit_reached';
end $$;

-- Free starts now count both crosswords and extra Letter Sets.
create or replace function my_allowance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'subscribed', exists (select 1 from subscriptions where user_id = auth.uid() and active_until > now()),
    'gift_until', case when gift_until(auth.uid()) = 'infinity' then 'forever' else gift_until(auth.uid())::text end,
    'prize_until', (select max(ends_at) from prize_passes where user_id = auth.uid() and ends_at > now()),
    'free_per_day', config_int('free_daily_starts'),
    'free_used_today',
      (select count(*) from games where started_by = auth.uid() and paid_with = 'free' and started_at >= local_day_start(auth.uid()))
      + (select count(*) from letter_games where started_by = auth.uid() and paid_with = 'free' and started_at >= local_day_start(auth.uid())),
    'credits', coalesce((select balance from puzzle_credits where user_id = auth.uid()), 0)
  )
$$;

-- The puzzle for a day: the one scheduled for it, or (past the schedule) a
-- steady pick from the unscheduled ones, so everyone gets the same letters.
create function letter_puzzle_for(d date) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from letter_puzzles where daily_on = d),
    (select id from letter_puzzles where daily_on is null order by md5(id::text || d::text) limit 1)
  )
$$;

-- Start a Letter Set, solo or in a group I'm in. daily: today's (free, one
-- game per player or group per day; the same game comes back if it exists).
-- Otherwise an extra one nobody here has played, paid like a puzzle start.
create function start_letter_game(g uuid default null, daily boolean default false) returns letter_games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  today date := my_today();
  pz uuid;
  gm letter_games;
  paid text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  if daily then
    perform pg_advisory_xact_lock(hashtext(coalesce(g, me)::text || ' letters daily'));
    select * into gm from letter_games lg
    where lg.daily = today and (case when g is null then lg.group_id is null and lg.started_by = me else lg.group_id = g end);
    if found then return gm; end if;
    pz := letter_puzzle_for(today);
    if pz is null then raise exception 'no_puzzle_available'; end if;
    insert into letter_games (puzzle_id, group_id, started_by, paid_with, daily)
    values (pz, g, me, 'daily', today) returning * into gm;
    return gm;
  end if;

  perform pg_advisory_xact_lock(hashtext(me::text));
  -- Not a coming daily, and not one I've played (solo or in a group) or this group has.
  select p.id into pz from letter_puzzles p
  where (p.daily_on is null or p.daily_on < today)
    and not exists (
      select 1 from letter_games lg
      where lg.puzzle_id = p.id
        and (lg.started_by = me
             or (lg.group_id is not null and is_member(lg.group_id, me))
             or (g is not null and lg.group_id = g)))
  order by random() limit 1;
  if pz is null then raise exception 'no_puzzle_available'; end if;
  paid := pay_for_start();
  insert into letter_games (puzzle_id, group_id, started_by, paid_with)
  values (pz, g, me, paid) returning * into gm;
  return gm;
end $$;

-- Everything the game screen needs: the letters, how many words of each
-- length, what's been found and by whom, and the players' names and colors.
create function letter_game_state(gm uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  g letter_games;
  p letter_puzzles;
begin
  if not can_play_letters(gm) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm;
  select * into p from letter_puzzles where id = g.puzzle_id;
  return jsonb_build_object(
    'id', g.id, 'group_id', g.group_id, 'group_name', (select name from groups where id = g.group_id),
    'daily', g.daily, 'started_at', g.started_at, 'completed_at', g.completed_at,
    'letters', p.letters, 'counts', p.counts, 'total_words', p.total_words, 'total_points', p.total_points,
    'finds', coalesce((select jsonb_agg(jsonb_build_object('word', f.word, 'user_id', f.user_id, 'points', f.points, 'bonus', f.bonus, 'found_at', f.found_at) order by f.found_at)
                       from letter_finds f where f.game_id = gm), '[]'::jsonb),
    'players', case when g.group_id is null then
        jsonb_build_array(jsonb_build_object('id', g.started_by, 'name', (select display_name from profiles where id = g.started_by), 'color', null))
      else coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', pr.display_name, 'color', m.color) order by m.joined_at)
                     from group_members m join profiles pr on pr.id = m.user_id where m.group_id = g.group_id), '[]'::jsonb)
      end
  );
end $$;

-- Try a word. Returns {result, word, points, by}: result is found, bonus,
-- already (by = who found it), too_short, bad_letters, not_a_word or finished.
-- Finding the last required word finishes the game.
create function letter_submit(gm uuid, w text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  g letter_games;
  p letter_puzzles;
  a letter_answers;
  wd text := upper(trim(w));
  is_bonus boolean;
  pts int;
  prior letter_finds;
begin
  if not can_play_letters(gm, me) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm for update;
  if g.completed_at is not null then return jsonb_build_object('result', 'finished', 'word', wd); end if;
  select * into p from letter_puzzles where id = g.puzzle_id;
  if length(wd) < 4 then return jsonb_build_object('result', 'too_short', 'word', wd); end if;
  if wd !~ ('^[' || p.letters || ']+$') then return jsonb_build_object('result', 'bad_letters', 'word', wd); end if;
  select * into a from letter_answers where puzzle_id = p.id;
  if wd = any (a.words) then is_bonus := false;
  elsif wd = any (a.bonus) then is_bonus := true;
  else return jsonb_build_object('result', 'not_a_word', 'word', wd);
  end if;
  select * into prior from letter_finds f where f.game_id = gm and f.word = wd;
  if found then
    return jsonb_build_object('result', 'already', 'word', wd, 'by', prior.user_id, 'points', prior.points);
  end if;
  pts := letter_points(wd, p.letters);
  insert into letter_finds (game_id, word, user_id, points, bonus) values (gm, wd, me, pts, is_bonus);
  if not is_bonus and (select count(*) from letter_finds where game_id = gm and not bonus) >= p.total_words then
    update letter_games set completed_at = now() where id = gm;
  end if;
  return jsonb_build_object('result', case when is_bonus then 'bonus' else 'found' end, 'word', wd, 'points', pts, 'by', me);
end $$;

-- Today's Letter Set for the Play tab: the letters, my solo game (if any) and
-- how far along it is.
create function my_letter_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  d date := my_today();
  p letter_puzzles;
  g letter_games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into p from letter_puzzles where id = letter_puzzle_for(d);
  select * into g from letter_games where started_by = me and daily = d and group_id is null;
  return jsonb_build_object(
    'day', d, 'total_words', p.total_words,
    'game_id', g.id, 'completed_at', g.completed_at,
    'found', case when g.id is null then 0 else (select count(*) from letter_finds where game_id = g.id and not bonus) end
  );
end $$;

-- Letter games to list (Play tab, group page): mine solo and my groups', newest first.
create function my_letter_games(g uuid default null, max_rows int default 20) returns table (
  id uuid, group_id uuid, group_name text, daily date, started_at timestamptz, completed_at timestamptz,
  letters text, total_words int, found int
)
language sql stable security definer set search_path = public as $$
  select lg.id, lg.group_id, gr.name, lg.daily, lg.started_at, lg.completed_at, p.letters, p.total_words,
         (select count(*)::int from letter_finds f where f.game_id = lg.id and not f.bonus)
  from letter_games lg
  join letter_puzzles p on p.id = lg.puzzle_id
  left join groups gr on gr.id = lg.group_id
  where can_play_letters(lg.id)
    and (g is null or lg.group_id = g)
  order by lg.started_at desc
  limit max_rows
$$;

-- Group activity for sorting the Groups tab now includes Letter Set finds.
create or replace function my_group_activity()
returns table (group_id uuid, last_activity timestamptz)
language sql stable security definer set search_path = public as $$
  select g.id,
         greatest(
           g.created_at,
           (select max(gm.joined_at) from group_members gm where gm.group_id = g.id),
           (select max(m.created_at) from messages m where m.group_id = g.id),
           recent.started_at,
           recent.completed_at,
           recent.last_letter,
           (select max(f.found_at) from letter_finds f
             where f.game_id in (select lg.id from letter_games lg where lg.group_id = g.id order by lg.started_at desc limit 3))
         )
  from groups g
  join group_members me on me.group_id = g.id and me.user_id = auth.uid()
  left join lateral (
    select max(x.started_at) started_at, max(x.completed_at) completed_at,
           max((select max(c.updated_at) from game_cells c where c.game_id = x.id)) last_letter
    from (select id, started_at, completed_at from games where games.group_id = g.id order by started_at desc limit 3) x
  ) recent on true
$$;

revoke execute on function can_play_letters(uuid, uuid), letter_points(text, text), pay_for_start(), letter_puzzle_for(date) from public, anon, authenticated;
revoke execute on function start_letter_game(uuid, boolean), letter_game_state(uuid), letter_submit(uuid, text), my_letter_today(), my_letter_games(uuid, int) from public, anon;
grant execute on function start_letter_game(uuid, boolean), letter_game_state(uuid), letter_submit(uuid, text), my_letter_today(), my_letter_games(uuid, int) to authenticated;
-- The row-level policies call this as the signed-in user.
grant execute on function can_play_letters(uuid, uuid) to authenticated;
