-- Offline play across several devices.
--
-- Each device sends an id in the x-device-id header. With it:
--   * "the last download" (which offline letters must come after) is per
--     device, so a web tab left open at home doesn't make a phone's flight
--     letters look untrusted;
--   * each device downloads different puzzles, so the same puzzle isn't
--     started offline on two devices;
--   * in group games, offline letters typed after the account was active
--     online on another device get no head start: they count as typed at sync
--     (they can still score if nobody else had the word). Otherwise someone
--     could watch friends solve on one device and backdate the answers on
--     another;
--   * a sync says when someone else (say, the same player on another device)
--     added letters to a game since the device last looked, so it reloads.
-- Every sync and download also returns the server's time, so devices can
-- correct their clocks.

create function request_device() returns text
language sql stable as $$
  select left(nullif(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json ->> 'x-device-id', ''), 64)
$$;

alter table offline_packs add column device text;
alter table cell_entries add column device text;

create or replace function log_cell_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from games where id = old.game_id) then
      insert into cell_entries (game_id, user_id, idx, letter, typed_at, device)
      values (old.game_id, auth.uid(), old.idx, null, now(), request_device());
    end if;
  else
    insert into cell_entries (game_id, user_id, idx, letter, revealed, typed_at, device)
    values (new.game_id, new.filled_by, new.idx, new.letter, new.revealed, now(), request_device());
  end if;
  return null;
end $$;

-- Which downloaded puzzles each device holds.
create table offline_holdings (
  user_id uuid not null references profiles on delete cascade,
  device text not null,
  puzzle_id uuid not null references puzzles on delete cascade,
  held_at timestamptz not null default now(),
  primary key (user_id, device, puzzle_id)
);
alter table offline_holdings enable row level security;

drop function offline_pack(uuid[], int, timestamptz);
create function offline_pack(have uuid[] default '{}', per_level int default 5, games_since timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  dev text := coalesce(request_device(), '');
  keep uuid[];
  fresh jsonb := '[]';
  lvl text;
  want int;
  ids uuid[];
  taken uuid[];
begin
  if me is null then raise exception 'not_signed_in'; end if;
  per_level := least(greatest(coalesce(per_level, 5), 0), 5);
  insert into offline_packs (user_id, device) values (me, dev) on conflict do nothing;

  select coalesce(array_agg(p.id), '{}') into keep from puzzles p
  where p.id = any (coalesce(have, '{}')) and p.published and not has_seen(me, p.id);

  -- Puzzles another of this player's devices holds (downloaded in the last 30 days).
  select coalesce(array_agg(puzzle_id), '{}') into taken from offline_holdings
  where user_id = me and device <> dev and held_at > now() - interval '30 days';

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
          and not (p.id = any (taken))
          and not has_seen(me, p.id)
        order by random() limit want
      ) x), '[]');
  end loop;

  delete from offline_holdings where user_id = me and device = dev;
  insert into offline_holdings (user_id, device, puzzle_id)
  select me, dev, x from unnest(keep) x
  union
  select me, dev, (f ->> 'id')::uuid from jsonb_array_elements(fresh) f
  on conflict do nothing;

  select coalesce(array_agg(id), '{}') into ids from (
    select gm.id from games gm
    where gm.completed_at is null and can_play(gm.id, me)
    order by gm.started_at desc limit 10
  ) g;

  return jsonb_build_object(
    'packed_at', now(),
    'server_time', now(),
    'puzzles', fresh,
    'drop', coalesce((select jsonb_agg(h) from unnest(coalesce(have, '{}')) h where not (h = any (keep))), '[]'),
    'game_ids', to_jsonb(ids),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'game', to_jsonb(g),
        'puzzle', puzzle_json(p),
        'latest', (select max(id) from cell_entries ce where ce.game_id = g.id),
        'cells', coalesce((select jsonb_agg(to_jsonb(c)) from game_cells c where c.game_id = g.id), '[]')))
      from games g join puzzles p on p.id = g.puzzle_id
      where g.id = any (ids)
        and (games_since is null or g.started_at > games_since
             or exists (select 1 from cell_entries ce where ce.game_id = g.id and ce.received_at > games_since))
    ), '[]')
  );
end $$;

-- payload: {"games": [{"local_id", "game_id" (null if started offline),
--   "puzzle_id", "group_id", "started_at", "known" (the last entry id this
--   device has seen for the game), "entries": [{"i", "l", "t"}]}]}
-- Returns {"server_time", "results": [{"local_id", "status", "game_id",
--   "flagged", "latest", "others"}]}.
drop function sync_offline(jsonb);
create function sync_offline(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  dev text := request_device();
  since timestamptz;
  elsewhere timestamptz;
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
  prev_max bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));
  -- This device's last download (any device's, for old app versions without an id).
  select max(packed_at) into since from offline_packs
  where user_id = me and (dev is null or device = dev);
  week_start := player_week_resets_at(me) - interval '7 days';
  -- When was this account last active online on another device, since then?
  if dev is not null and since is not null then
    select least(
      (select min(packed_at) from offline_packs where user_id = me and device is distinct from dev and packed_at > since),
      (select min(received_at) from cell_entries where user_id = me and device is distinct from dev and received_at > since)
    ) into elsewhere;
  end if;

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
        grp := null;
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
      delete from offline_holdings where user_id = me and puzzle_id = gm.puzzle_id;
    end if;

    select max(id) into prev_max from cell_entries where game_id = gm.id;
    select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
    insert into cell_entries (game_id, user_id, idx, letter, typed_at, offline, scores, device)
    select gm.id, me, (x ->> 'i')::int, nullif(x ->> 'l', ''),
           case
             when flagged or (x ->> 't')::timestamptz < week_start then now()
             -- group games: no head start once the account was online elsewhere
             when gm.group_id is not null and (x ->> 't')::timestamptz > elsewhere then now()
             else (x ->> 't')::timestamptz
           end,
           true,
           not flagged and (x ->> 't')::timestamptz >= week_start,
           dev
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
    results := results || jsonb_build_object(
      'local_id', g -> 'local_id', 'status', 'synced', 'game_id', gm.id, 'flagged', flagged,
      'latest', (select max(id) from cell_entries where game_id = gm.id),
      'others', nullif(g ->> 'known', '') is not null and coalesce(prev_max, 0) > (g ->> 'known')::bigint);
  end loop;

  return jsonb_build_object('server_time', now(), 'results', results);
end $$;

revoke execute on function request_device() from public, anon;
grant execute on function offline_pack(uuid[], int, timestamptz), sync_offline(jsonb) to authenticated;
