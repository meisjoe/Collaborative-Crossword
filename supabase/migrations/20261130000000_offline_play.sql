-- Offline play.
--
-- Before going offline the app downloads a "pack": up to 5 unplayed puzzles
-- per level plus the player's games in progress. Offline, it keeps every
-- letter with the time it was typed. On reconnecting it sends them all to
-- sync_offline(), which:
--   * creates games started offline, charging each one against the day it
--     was started (no allowance left: the game isn't created);
--   * adds the letters to the game's log and replays the whole log in typing
--     order. Each word goes to whoever completed it first; its squares then
--     keep that solver's letters, and the points move to them;
--   * applies a hard weekly cutoff: letters typed before the player's current
--     week began still go on the board, but as if typed at sync time, and
--     earn nothing. Weeks that have closed are never changed.
-- Times before the last download, in the future, out of order, or impossibly
-- fast are not trusted: those letters also count as typed at sync time and
-- score nothing.

-- ---------------------------------------------------------------- letter log

-- Every change to a square, online or offline, in the order it was typed.
create table cell_entries (
  id bigint generated always as identity primary key,
  game_id uuid not null references games on delete cascade,
  user_id uuid references profiles on delete set null,
  idx int not null,
  letter text check (letter ~ '^[A-Z]$'),   -- null = cleared
  revealed boolean not null default false,
  typed_at timestamptz not null,
  received_at timestamptz not null default now(),
  offline boolean not null default false,
  scores boolean not null default true      -- false: late or untrusted
);
create index on cell_entries (game_id, typed_at, id);
alter table cell_entries enable row level security; -- no policies: server only

-- Games already under way start their log from the current board.
insert into cell_entries (game_id, user_id, idx, letter, revealed, typed_at, received_at)
select game_id, filled_by, idx, letter, revealed, updated_at, updated_at from game_cells;

-- While a sync rewrites a board, the per-letter triggers stand aside.
create function replaying() returns boolean
language sql stable as $$ select coalesce(current_setting('app.replaying', true), '') = 'on' $$;

drop trigger game_cells_changing on game_cells;
create trigger game_cells_changing before insert or update on game_cells
  for each row when (not replaying()) execute function before_cell_change();
drop trigger game_cells_changed on game_cells;
create trigger game_cells_changed after insert or update on game_cells
  for each row when (not replaying()) execute function after_cell_change();
drop trigger game_cells_score on game_cells;
create trigger game_cells_score after insert or update on game_cells
  for each row when (not replaying()) execute function score_words();

create function log_cell_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    -- skip squares removed because their game was deleted
    if exists (select 1 from games where id = old.game_id) then
      insert into cell_entries (game_id, user_id, idx, letter, typed_at)
      values (old.game_id, auth.uid(), old.idx, null, now());
    end if;
  else
    insert into cell_entries (game_id, user_id, idx, letter, revealed, typed_at)
    values (new.game_id, new.filled_by, new.idx, new.letter, new.revealed, now());
  end if;
  return null;
end $$;
create trigger game_cells_log after insert or update or delete on game_cells
  for each row when (not replaying()) execute function log_cell_change();

-- ---------------------------------------------------------------- downloads

create table offline_packs (
  user_id uuid not null references profiles on delete cascade,
  packed_at timestamptz not null default now(),
  primary key (user_id, packed_at)
);
alter table offline_packs enable row level security;

create function puzzle_json(p puzzles) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'author', p.author, 'size', p.size,
    'difficulty', p.difficulty, 'difficulty_score', p.difficulty_score, 'grid', p.grid, 'clues', p.clues)
$$;

-- What to keep on the device. `have` lists the downloaded puzzles the app
-- still holds; the answer tops each level back up to `per_level` (at most 5)
-- and says which of `have` to drop (played since, or withdrawn).
create function offline_pack(have uuid[] default '{}', per_level int default 5) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  keep uuid[];
  fresh jsonb := '[]';
  lvl text;
  want int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  per_level := least(greatest(coalesce(per_level, 5), 0), 5);
  insert into offline_packs (user_id) values (me) on conflict do nothing;

  select coalesce(array_agg(p.id), '{}') into keep from puzzles p
  where p.id = any (coalesce(have, '{}')) and p.published and not has_seen(me, p.id);

  foreach lvl in array array['easy', 'medium', 'hard'] loop
    select per_level - count(*) into want from puzzles p
    where p.id = any (keep) and difficulty_level(coalesce(p.difficulty_score, 5)) = lvl;
    continue when want <= 0;
    fresh := fresh || coalesce((
      select jsonb_agg(puzzle_json(x)) from (
        select p.* from puzzles p
        where p.published and p.size = config_int('pool_size')
          and difficulty_level(coalesce(p.difficulty_score, 5)) = lvl
          and not (p.id = any (keep))
          and not has_seen(me, p.id)
        order by random() limit want
      ) x), '[]');
  end loop;

  return jsonb_build_object(
    'packed_at', now(),
    'puzzles', fresh,
    'drop', coalesce((select jsonb_agg(h) from unnest(coalesce(have, '{}')) h where not (h = any (keep))), '[]'),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'game', to_jsonb(g),
        'puzzle', puzzle_json(p),
        'cells', coalesce((select jsonb_agg(to_jsonb(c)) from game_cells c where c.game_id = g.id), '[]')))
      from (
        select * from games gm
        where gm.completed_at is null and can_play(gm.id, me)
        order by gm.started_at desc limit 10
      ) g join puzzles p on p.id = g.puzzle_id), '[]')
  );
end $$;

-- ---------------------------------------------------------------- paying

-- Pay for a game started offline, counted against the day it was started.
-- Null when there's nothing left to pay with.
create function charge_offline_start(me uuid, at timestamptz) returns text
language plpgsql security definer set search_path = public as $$
declare
  tz text := coalesce((select time_zone from profiles where id = me), 'UTC');
  day_start timestamptz := date_trunc('day', at at time zone tz) at time zone tz;
begin
  if exists (select 1 from subscriptions where user_id = me and active_until > now()) then return 'subscription'; end if;
  if gift_until(me) is not null then return 'gift'; end if;
  if exists (select 1 from prize_passes where user_id = me and ends_at > now()) then return 'prize'; end if;
  if (select count(*) from games where started_by = me and paid_with = 'free'
      and started_at >= day_start and started_at < day_start + interval '1 day') < config_int('free_daily_starts') then
    return 'free';
  end if;
  update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = me and balance > 0;
  if found then return 'credit'; end if;
  return null;
end $$;

-- ---------------------------------------------------------------- replay

-- Rebuild a game's board from its log, give each word to whoever completed it
-- first, and move points to match.
create function replay_game(gm_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  sol text;
  total int;
  correct int := 0;
  letters text[];
  byu uuid[];
  rev boolean[];
  elig boolean[];
  locked boolean[];
  e cell_entries;
  w puzzle_words;
  i int;
  c int;
  ok boolean;
  winner uuid;
  done_at timestamptz;
  s record;
  ev score_events;
begin
  select * into gm from games where id = gm_id for update;
  select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
  total := length(replace(sol, '#', ''));
  letters := array_fill(null::text, array[length(sol)]);
  byu := array_fill(null::uuid, array[length(sol)]);
  rev := array_fill(false, array[length(sol)]);
  elig := array_fill(true, array[length(sol)]);
  locked := array_fill(false, array[length(sol)]);

  create temp table if not exists replay_solves (dir text, number int, user_id uuid, at timestamptz, eligible boolean) on commit drop;
  delete from replay_solves where true;

  for e in select * from cell_entries where game_id = gm_id order by typed_at, id loop
    i := e.idx + 1;
    continue when rev[i];                          -- revealed squares stay revealed
    continue when locked[i] and not e.revealed;    -- solved words keep the solver's letters
    if letters[i] = substr(sol, i, 1) then correct := correct - 1; end if;
    if e.revealed then
      letters[i] := substr(sol, i, 1); byu[i] := null; rev[i] := true; elig[i] := false;
    else
      letters[i] := e.letter;
      byu[i] := case when e.letter is null then null else e.user_id end;
      elig[i] := e.scores;
    end if;
    if letters[i] = substr(sol, i, 1) then correct := correct + 1; end if;

    if not e.revealed and e.letter is not null then
      for w in select * from puzzle_words where puzzle_id = gm.puzzle_id and e.idx = any (cells) loop
        continue when exists (select 1 from replay_solves r where r.dir = w.dir and r.number = w.number);
        ok := true;
        foreach c in array w.cells loop
          if letters[c + 1] is distinct from substr(sol, c + 1, 1) or rev[c + 1] then ok := false; exit; end if;
        end loop;
        continue when not ok;
        -- whoever typed most of it; a tie goes to whoever finished it
        select u into winner from (select byu[x + 1] as u from unnest(w.cells) x) y
        where u is not null group by u order by count(*) desc, (u = e.user_id) desc limit 1;
        insert into replay_solves
        select w.dir, w.number, winner, e.typed_at,
               coalesce(bool_and(elig[x + 1]), false)
        from unnest(w.cells) x where byu[x + 1] = winner;
        foreach c in array w.cells loop locked[c + 1] := true; end loop;
      end loop;
    end if;

    if correct = total then done_at := e.typed_at; exit; end if; -- later letters came after the finish
  end loop;

  -- Write the board (changed squares only, so live viewers see just the changes).
  perform set_config('app.replaying', 'on', true);
  delete from game_cells gc where gc.game_id = gm_id and letters[gc.idx + 1] is null;
  insert into game_cells (game_id, idx, letter, filled_by, revealed, updated_at)
  select gm_id, k - 1, letters[k], byu[k], rev[k], now()
  from generate_subscripts(letters, 1) k where letters[k] is not null
  on conflict (game_id, idx) do update
    set letter = excluded.letter, filled_by = excluded.filled_by, revealed = excluded.revealed, updated_at = excluded.updated_at
    where (game_cells.letter, game_cells.filled_by, game_cells.revealed)
          is distinct from (excluded.letter, excluded.filled_by, excluded.revealed);
  perform set_config('app.replaying', 'off', true);

  -- Points follow the words.
  for s in select * from replay_solves loop
    select * into ev from score_events where game_id = gm_id and dir = s.dir and number = s.number;
    if found then
      continue when ev.user_id = s.user_id;
      continue when ev.week < player_week(ev.user_id);   -- closed weeks never change
      delete from score_events where id = ev.id;
    end if;
    continue when s.user_id is null or not s.eligible;
    continue when s.at < player_week_resets_at(s.user_id) - interval '7 days'; -- solved before their week began
    continue when exists (select 1 from score_events where user_id = s.user_id and puzzle_id = gm.puzzle_id and dir = s.dir and number = s.number);
    insert into score_events (user_id, game_id, puzzle_id, dir, number, base_points, points, settled, week, region)
    select s.user_id, gm_id, gm.puzzle_id, s.dir, s.number,
           word_points(cardinality(pw.cells), pw.zipf, pw.abbreviation, pw.clue_difficulty), 0, false,
           player_week(s.user_id), (select region from profiles where id = s.user_id)
    from puzzle_words pw where pw.puzzle_id = gm.puzzle_id and pw.dir = s.dir and pw.number = s.number
    on conflict do nothing;
  end loop;

  if done_at is not null and (gm.completed_at is null or done_at < gm.completed_at) then
    update games set completed_at = greatest(done_at, gm.started_at) where id = gm_id; -- settles on first finish
  end if;
  if exists (select 1 from games where id = gm_id and completed_at is not null) then
    perform settle_events(gm_id, null);
  end if;
end $$;

-- ---------------------------------------------------------------- sync

-- payload: {"games": [{"local_id", "game_id" (null if started offline),
--   "puzzle_id", "group_id", "started_at", "entries": [{"i": idx, "l": letter or "", "t": typed_at}]}]}
-- Returns {"results": [{"local_id", "status", "game_id", "flagged"}]}; status is
-- synced, unpaid, already_played, no_puzzle or not_a_player.
create function sync_offline(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  since timestamptz;
  week_start timestamptz;
  g jsonb;
  e jsonb;
  results jsonb := '[]';
  gm games;
  grp uuid;
  st timestamptz;
  sol text;
  t timestamptz;
  prev timestamptz;
  t0 timestamptz;
  t1 timestamptz;
  n int;
  flagged boolean;
  paid text;
  added int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));
  select max(packed_at) into since from offline_packs where user_id = me;
  week_start := player_week_resets_at(me) - interval '7 days';

  for g in select * from jsonb_array_elements(coalesce(payload -> 'games', '[]')) loop
    -- Can the times be trusted?
    flagged := since is null;
    prev := null; t0 := null; t1 := null; n := 0;
    for e in select * from jsonb_array_elements(coalesce(g -> 'entries', '[]')) loop
      t := (e ->> 't')::timestamptz;
      if t > now() + interval '1 minute' or t < since - interval '1 minute' or t < prev then flagged := true; end if;
      prev := t; n := n + 1;
      t0 := least(coalesce(t0, t), t); t1 := greatest(coalesce(t1, t), t);
    end loop;
    if n >= 30 and t1 - t0 < make_interval(secs => n * 0.3) then flagged := true; end if;

    gm := null;
    if nullif(g ->> 'game_id', '') is not null then
      select * into gm from games where id = (g ->> 'game_id')::uuid;
      if gm.id is null or not can_play(gm.id, me) then
        results := results || jsonb_build_object('local_id', g -> 'local_id', 'status', 'not_a_player');
        continue;
      end if;
    else
      -- Started offline: create it now.
      if not exists (select 1 from puzzles where id = (g ->> 'puzzle_id')::uuid and published) then
        results := results || jsonb_build_object('local_id', g -> 'local_id', 'status', 'no_puzzle');
        continue;
      end if;
      if has_seen(me, (g ->> 'puzzle_id')::uuid) then
        results := results || jsonb_build_object('local_id', g -> 'local_id', 'status', 'already_played');
        continue;
      end if;
      grp := nullif(g ->> 'group_id', '')::uuid;
      if grp is not null and (not is_member(grp, me) or seen_by_players((g ->> 'puzzle_id')::uuid, grp, me)) then
        grp := null; -- the group has played it meanwhile: it becomes a solo game
      end if;
      st := coalesce((g ->> 'started_at')::timestamptz, now());
      if flagged then st := now(); end if;
      st := least(greatest(st, coalesce(since, st)), now());
      paid := charge_offline_start(me, st);
      if paid is null then
        results := results || jsonb_build_object('local_id', g -> 'local_id', 'status', 'unpaid');
        continue;
      end if;
      insert into games (puzzle_id, group_id, started_by, started_at, paid_with)
      values ((g ->> 'puzzle_id')::uuid, grp, me, st, paid) returning * into gm;
    end if;

    select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
    insert into cell_entries (game_id, user_id, idx, letter, typed_at, offline, scores)
    select gm.id, me, (x ->> 'i')::int, nullif(x ->> 'l', ''),
           case when flagged or (x ->> 't')::timestamptz < week_start then now() else (x ->> 't')::timestamptz end,
           true,
           not flagged and (x ->> 't')::timestamptz >= week_start
    from jsonb_array_elements(coalesce(g -> 'entries', '[]')) with ordinality as y(x, ord)
    where (x ->> 'i') ~ '^\d+$'
      and (x ->> 'i')::int < length(sol)
      and substr(sol, (x ->> 'i')::int + 1, 1) <> '#'
      and coalesce(x ->> 'l', '') ~ '^[A-Z]?$'
    order by ord;
    get diagnostics added = row_count;

    if gm.group_id is not null and added > 0 then
      perform add_activity(gm.group_id, me, added);
    end if;
    perform replay_game(gm.id);
    results := results || jsonb_build_object('local_id', g -> 'local_id', 'status', 'synced', 'game_id', gm.id, 'flagged', flagged);
  end loop;

  return jsonb_build_object('results', results);
end $$;

revoke execute on function replay_game(uuid), charge_offline_start(uuid, timestamptz), log_cell_change() from public, anon, authenticated;
grant execute on function offline_pack(uuid[], int), sync_offline(jsonb) to authenticated;
