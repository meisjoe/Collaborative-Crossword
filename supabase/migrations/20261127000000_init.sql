-- Crossword app: core schema.
--
-- Accounts come from Supabase Auth (auth.users). Everything a client can read
-- or write is guarded by row-level security; anything with rules (joining,
-- starting a game, ownership changes, checking answers) goes through
-- SECURITY DEFINER functions so the rules live in one place.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- settings

create table app_config (
  key text primary key,
  value jsonb not null
);
insert into app_config (key, value) values
  ('free_daily_starts', '3'),          -- free puzzle starts per person per day
  ('activity_window_days', '30');      -- window for "most active member"

create function config_int(k text) returns int
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::int from app_config where key = k
$$;

-- ---------------------------------------------------------------- profiles

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  friend_code text not null unique,
  time_zone text not null default 'America/New_York',
  created_at timestamptz not null default now()
);

create function new_code(len int) returns text
language sql volatile as $$
  -- No 0/O/1/I/L so codes are easy to read aloud.
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, len)
$$;

create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name, friend_code)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Player'),
    new_code(8)
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ---------------------------------------------------------------- friends

create table friendships (
  user_a uuid not null references profiles on delete cascade,
  user_b uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create function are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships where user_a = least(a, b) and user_b = greatest(a, b))
$$;

-- Opening someone's friend link calls this with their code.
create function add_friend_by_code(code text) returns profiles
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  them profiles;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into them from profiles where friend_code = upper(trim(code));
  if not found then raise exception 'friend_code_not_found'; end if;
  if them.id = me then raise exception 'cannot_friend_self'; end if;
  insert into friendships (user_a, user_b) values (least(me, them.id), greatest(me, them.id))
  on conflict do nothing;
  return them;
end $$;

create function remove_friend(friend uuid) returns void
language sql security definer set search_path = public as $$
  delete from friendships where user_a = least(auth.uid(), friend) and user_b = greatest(auth.uid(), friend)
$$;

-- ---------------------------------------------------------------- groups

create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  owner_id uuid not null references profiles,
  invite_code text unique,
  created_at timestamptz not null default now()
);

create table group_members (
  group_id uuid not null references groups on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index on group_members (user_id);

-- Activity points per member per day: 1 per letter entered, 1 per message.
create table member_activity (
  group_id uuid not null references groups on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  day date not null default current_date,
  points int not null default 0,
  primary key (group_id, user_id, day)
);

create function is_member(g uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = g and user_id = u)
$$;

create function add_activity(g uuid, u uuid, pts int) returns void
language sql security definer set search_path = public as $$
  insert into member_activity (group_id, user_id, points) values (g, u, pts)
  on conflict (group_id, user_id, day) do update set points = member_activity.points + excluded.points
$$;

-- Create a group from people you're friends with.
create function create_group(group_name text, member_ids uuid[] default '{}') returns groups
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  g groups;
  m uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  insert into groups (name, owner_id) values (trim(group_name), me) returning * into g;
  insert into group_members (group_id, user_id) values (g.id, me);
  foreach m in array coalesce(member_ids, '{}') loop
    if m <> me then
      if not are_friends(me, m) then raise exception 'not_friends'; end if;
      insert into group_members (group_id, user_id) values (g.id, m) on conflict do nothing;
    end if;
  end loop;
  return g;
end $$;

create function require_owner(g uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from groups where id = g and owner_id = auth.uid()) then
    raise exception 'not_group_owner';
  end if;
end $$;

-- Owner adds a friend to the group.
create function add_group_member(g uuid, member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner(g);
  if not are_friends(auth.uid(), member) then raise exception 'not_friends'; end if;
  insert into group_members (group_id, user_id) values (g, member) on conflict do nothing;
end $$;

-- Owner removes someone.
create function remove_group_member(g uuid, member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner(g);
  if member = auth.uid() then raise exception 'use_leave_group'; end if;
  delete from group_members where group_id = g and user_id = member;
end $$;

-- Owner makes (or refreshes) the group's invite link code.
create function create_group_invite(g uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text := new_code(10);
begin
  perform require_owner(g);
  update groups set invite_code = code where id = g;
  return code;
end $$;

create function revoke_group_invite(g uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner(g);
  update groups set invite_code = null where id = g;
end $$;

-- Anyone signed in with the link can join.
create function join_group(code text) returns groups
language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into g from groups where invite_code = upper(trim(code));
  if not found then raise exception 'invite_not_found'; end if;
  insert into group_members (group_id, user_id) values (g.id, auth.uid()) on conflict do nothing;
  return g;
end $$;

-- Owner hands the group to another member.
create function transfer_group_ownership(g uuid, new_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner(g);
  if not is_member(g, new_owner) then raise exception 'not_a_member'; end if;
  update groups set owner_id = new_owner where id = g;
end $$;

-- Most active member other than `excluding`: activity points in the window,
-- then all-time points, then whoever joined first.
create function most_active_member(g uuid, excluding uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select m.user_id
  from group_members m
  left join lateral (
    select
      coalesce(sum(points) filter (where day > current_date - config_int('activity_window_days')), 0) as recent,
      coalesce(sum(points), 0) as total
    from member_activity a where a.group_id = m.group_id and a.user_id = m.user_id
  ) act on true
  where m.group_id = g and m.user_id <> excluding
  order by act.recent desc, act.total desc, m.joined_at asc
  limit 1
$$;

-- Leave a group. An owner who leaves passes the group to the most active
-- member; the last person out deletes the group (and its chat).
create function leave_group(g uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  next_owner uuid;
begin
  if not is_member(g, me) then raise exception 'not_a_member'; end if;
  if exists (select 1 from groups where id = g and owner_id = me) then
    next_owner := most_active_member(g, me);
    if next_owner is null then
      delete from groups where id = g;
      return;
    end if;
    update groups set owner_id = next_owner where id = g;
  end if;
  delete from group_members where group_id = g and user_id = me;
end $$;

create function rename_group(g uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner(g);
  update groups set name = trim(new_name) where id = g;
end $$;

-- ---------------------------------------------------------------- puzzles

-- What solvers see: the layout, numbers and clues. No answers.
create table puzzles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text not null default '',
  size int not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  -- grid: array of rows; each cell is "#" (black) or the clue number (0 = none)
  grid jsonb not null,
  -- clues: {"across": [{number, clue, cells: [[r,c],...]}], "down": [...]}
  clues jsonb not null,
  published boolean not null default true,
  created_at timestamptz not null default now()
);

-- The answers. Never readable by clients; checked by functions below.
create table puzzle_solutions (
  puzzle_id uuid primary key references puzzles on delete cascade,
  solution text not null -- row-major letters, '#' for black squares
);

-- ---------------------------------------------------------------- games

create table games (
  id uuid primary key default gen_random_uuid(),
  puzzle_id uuid not null references puzzles,
  group_id uuid references groups on delete cascade, -- null = solo
  started_by uuid not null references profiles on delete cascade,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  paid_with text not null check (paid_with in ('free', 'subscription', 'credit'))
);
create index on games (group_id, started_at desc);
create index on games (started_by, started_at desc);

-- Current letter in each square. idx = row * size + col.
create table game_cells (
  game_id uuid not null references games on delete cascade,
  idx int not null,
  letter text not null check (letter ~ '^[A-Z]$'),
  filled_by uuid references profiles on delete set null,
  revealed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (game_id, idx)
);

create function can_play(gm uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from games
    where id = gm and (started_by = u or (group_id is not null and is_member(group_id, u)))
  )
$$;

-- ---------------------------------------------------------------- paying

-- Written only by the server (payment webhooks), never by clients.
create table subscriptions (
  user_id uuid primary key references profiles on delete cascade,
  active_until timestamptz not null,
  source text not null, -- 'app_store', 'play_store', 'web'
  updated_at timestamptz not null default now()
);

create table puzzle_credits (
  user_id uuid primary key references profiles on delete cascade,
  balance int not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

-- Start of "today" in the user's own time zone, so the free puzzles reset at their midnight.
create function local_day_start(u uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select date_trunc('day', now() at time zone p.time_zone) at time zone p.time_zone
  from profiles p where p.id = u
$$;

-- What the signed-in user can do right now.
create function my_allowance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'subscribed', exists (select 1 from subscriptions where user_id = auth.uid() and active_until > now()),
    'free_per_day', config_int('free_daily_starts'),
    'free_used_today', (select count(*) from games where started_by = auth.uid() and paid_with = 'free' and started_at >= local_day_start(auth.uid())),
    'credits', coalesce((select balance from puzzle_credits where user_id = auth.uid()), 0)
  )
$$;

-- Start a puzzle, alone (group_id null) or with a group. Only the person who
-- starts it uses a free start, subscription or credit; joining is free.
create function start_game(g uuid default null, want_size int default null, want_difficulty text default null)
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

  -- One request at a time per user, so two taps can't both use the last free start.
  perform pg_advisory_xact_lock(hashtext(me::text));

  allowance := my_allowance();
  if (allowance ->> 'subscribed')::boolean then
    paid := 'subscription';
  elsif (allowance ->> 'free_used_today')::int < (allowance ->> 'free_per_day')::int then
    paid := 'free';
  elsif (allowance ->> 'credits')::int > 0 then
    paid := 'credit';
  else
    raise exception 'daily_limit_reached';
  end if;

  -- A puzzle nobody playing has seen before (falls back to any match).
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

-- After each letter: credit activity, and mark the game complete when every square is right.
create function after_cell_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  sol text;
  correct int;
begin
  select * into gm from games where id = new.game_id;
  if gm.group_id is not null and new.filled_by is not null and not new.revealed then
    perform add_activity(gm.group_id, new.filled_by, 1);
  end if;
  if gm.completed_at is null then
    select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
    select count(*) into correct
    from game_cells c
    where c.game_id = gm.id and substr(sol, c.idx + 1, 1) = c.letter;
    if correct = length(replace(sol, '#', '')) then
      update games set completed_at = now() where id = gm.id;
    end if;
  end if;
  return new;
end $$;

create trigger game_cells_changed after insert or update on game_cells
  for each row execute function after_cell_change();

-- Entering letters: stamp who and when, and refuse black squares or finished games.
create function before_cell_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare sol text;
begin
  select s.solution into sol from games gm join puzzle_solutions s on s.puzzle_id = gm.puzzle_id
  where gm.id = new.game_id;
  if new.idx < 0 or new.idx >= length(sol) or substr(sol, new.idx + 1, 1) = '#' then
    raise exception 'not_a_square';
  end if;
  if exists (select 1 from games where id = new.game_id and completed_at is not null) then
    raise exception 'game_finished';
  end if;
  if tg_op = 'UPDATE' and old.revealed then
    raise exception 'square_revealed';
  end if;
  if not coalesce(new.revealed, false) then
    new.filled_by := auth.uid();
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger game_cells_changing before insert or update on game_cells
  for each row execute function before_cell_change();

-- Which filled squares are wrong (for the "Check" button).
create function check_game(gm uuid) returns int[]
language plpgsql stable security definer set search_path = public as $$
declare sol text;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  select s.solution into sol from games x join puzzle_solutions s on s.puzzle_id = x.puzzle_id where x.id = gm;
  return coalesce(
    (select array_agg(idx order by idx) from game_cells where game_id = gm and substr(sol, idx + 1, 1) <> letter),
    '{}'
  );
end $$;

-- Reveal some squares (or all, if cells is null).
create function reveal_cells(gm uuid, cells int[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare sol text;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  select s.solution into sol from games x join puzzle_solutions s on s.puzzle_id = x.puzzle_id where x.id = gm;
  insert into game_cells (game_id, idx, letter, filled_by, revealed)
  select gm, i - 1, substr(sol, i, 1), null, true
  from generate_series(1, length(sol)) i
  where substr(sol, i, 1) <> '#' and (cells is null or (i - 1) = any (cells))
  on conflict (game_id, idx) do update set letter = excluded.letter, revealed = true, filled_by = null;
end $$;

-- ---------------------------------------------------------------- chat

-- One running chat per group. Each message remembers which puzzle was going on.
create table messages (
  id bigint generated always as identity primary key,
  group_id uuid not null references groups on delete cascade,
  game_id uuid references games on delete set null,
  user_id uuid references profiles on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on messages (group_id, created_at desc);

create function after_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform add_activity(new.group_id, new.user_id, 1);
  return new;
end $$;
create trigger message_sent after insert on messages for each row execute function after_message();

-- ---------------------------------------------------------------- security

alter table app_config enable row level security;
alter table profiles enable row level security;
alter table friendships enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table member_activity enable row level security;
alter table puzzles enable row level security;
alter table puzzle_solutions enable row level security; -- no policies: nobody reads it directly
alter table games enable row level security;
alter table game_cells enable row level security;
alter table subscriptions enable row level security;
alter table puzzle_credits enable row level security;
alter table messages enable row level security;

-- Profiles: anyone signed in can see names (needed for friends, groups, chat).
create policy "profiles readable" on profiles for select to authenticated using (true);
create policy "edit own profile" on profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "see own friendships" on friendships for select to authenticated
  using (auth.uid() in (user_a, user_b));

create policy "see my groups" on groups for select to authenticated using (is_member(id));
create policy "see members of my groups" on group_members for select to authenticated using (is_member(group_id));
create policy "see activity in my groups" on member_activity for select to authenticated using (is_member(group_id));

create policy "puzzles readable" on puzzles for select to authenticated using (published);

create policy "see my games" on games for select to authenticated using (can_play(id));
create policy "see cells of my games" on game_cells for select to authenticated using (can_play(game_id));
create policy "fill cells" on game_cells for insert to authenticated
  with check (can_play(game_id) and not revealed);
create policy "change cells" on game_cells for update to authenticated
  using (can_play(game_id)) with check (can_play(game_id) and not revealed);
create policy "clear cells" on game_cells for delete to authenticated
  using (can_play(game_id) and not revealed
         and not exists (select 1 from games where id = game_id and completed_at is not null));

create policy "see own subscription" on subscriptions for select to authenticated using (user_id = auth.uid());
create policy "see own credits" on puzzle_credits for select to authenticated using (user_id = auth.uid());

create policy "read group chat" on messages for select to authenticated using (is_member(group_id));
create policy "post in group chat" on messages for insert to authenticated
  with check (
    user_id = auth.uid() and is_member(group_id)
    and (game_id is null or exists (select 1 from games where id = game_id and group_id = messages.group_id))
  );

-- Functions callable by signed-in users only.
revoke execute on all functions in schema public from public, anon;
grant execute on function
  add_friend_by_code(text), remove_friend(uuid), create_group(text, uuid[]), add_group_member(uuid, uuid),
  remove_group_member(uuid, uuid), create_group_invite(uuid), revoke_group_invite(uuid), join_group(text),
  transfer_group_ownership(uuid, uuid), leave_group(uuid), rename_group(uuid, text), my_allowance(),
  start_game(uuid, int, text), check_game(uuid), reveal_cells(uuid, int[]),
  -- used inside row-level security policies:
  is_member(uuid, uuid), can_play(uuid, uuid)
  to authenticated;

-- Live updates for the grid, chat, games and membership.
alter publication supabase_realtime add table game_cells, messages, games, group_members, groups;
alter table game_cells replica identity full; -- so deletes carry game_id for filtering
