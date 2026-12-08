-- The daily puzzle: one puzzle per date, the same for everyone, played solo
-- and free (it doesn't use up a free puzzle). Each player gets it when their
-- own day starts. Easier early in the week, harder at the weekend. A daily
-- leaderboard ranks finishers by time; anyone who revealed squares ranks after
-- everyone who didn't.

alter table puzzles add column daily_on date unique; -- set once a puzzle is (or was) a daily
create table daily_puzzles (
  day date primary key,
  puzzle_id uuid not null unique references puzzles,
  created_at timestamptz not null default now()
);
alter table daily_puzzles enable row level security;
create policy "daily puzzles are public" on daily_puzzles for select to authenticated using (true);
revoke all on table daily_puzzles from anon, authenticated;
grant select on table daily_puzzles to authenticated;
grant all on table daily_puzzles to service_role;

alter table games add column daily date; -- which day's daily puzzle this is
alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit', 'daily'));
create unique index games_one_daily on games (started_by, daily) where daily is not null;
create index games_daily on games (daily) where daily is not null;

-- The player's own date.
create function my_today() returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select time_zone from profiles where id = auth.uid()), 'UTC'))::date
$$;

-- The puzzle for a day, chosen the first time anyone asks: 15×15, easy on
-- Mon-Tue, medium Wed-Fri, hard Sat-Sun; a puzzle nobody has played if there
-- is one.
create function daily_puzzle_for(d date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  pz uuid;
  want text := case when extract(isodow from d) <= 2 then 'easy' when extract(isodow from d) <= 5 then 'medium' else 'hard' end;
begin
  select puzzle_id into pz from daily_puzzles where day = d;
  if pz is not null then return pz; end if;
  if d > (now() at time zone 'Pacific/Kiritimati')::date then raise exception 'not_yet'; end if; -- no peeking ahead
  perform pg_advisory_xact_lock(hashtext('daily ' || d));
  select puzzle_id into pz from daily_puzzles where day = d;
  if pz is not null then return pz; end if;
  select p.id into pz from puzzles p
  where p.published and p.daily_on is null and p.size = 15
  order by (level_of(p.size, p.difficulty_score) = want) desc,
           exists (select 1 from games g where g.puzzle_id = p.id),
           random()
  limit 1;
  if pz is null then raise exception 'no_puzzle_available'; end if;
  insert into daily_puzzles (day, puzzle_id) values (d, pz);
  update puzzles set daily_on = d where id = pz;
  return pz;
end $$;

-- Today's daily for me: the puzzle, my game (if started) and how I placed.
create function my_daily() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  d date := my_today();
  pz uuid;
  gm games;
  board record;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  pz := daily_puzzle_for(d);
  select * into gm from games where started_by = auth.uid() and daily = d;
  select count(*) as finished,
         count(*) filter (where r.is_me) as mine,
         max(r.rank) filter (where r.is_me) as my_rank
    into board from daily_board(d, false) r;
  return jsonb_build_object(
    'day', d,
    'puzzle_id', pz,
    'level', (select level_of(size, difficulty_score) from puzzles where id = pz),
    'game_id', gm.id,
    'started_at', gm.started_at,
    'completed_at', gm.completed_at,
    'secs', case when gm.completed_at is not null then extract(epoch from gm.completed_at - gm.started_at)::int end,
    'rank', board.my_rank,
    'finished', board.finished
  );
end $$;

-- Start (or carry on with) today's daily.
create function start_daily() returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  d date := my_today();
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));
  select * into gm from games where started_by = me and daily = d;
  if found then return gm; end if;
  insert into games (puzzle_id, group_id, started_by, paid_with, daily)
  values (daily_puzzle_for(d), null, me, 'daily', d) returning * into gm;
  return gm;
end $$;

-- Everyone who finished a day's daily, fastest first; clean solves (nothing
-- revealed) before ones that revealed squares.
create function daily_board(d date, friends_only boolean)
returns table (rank bigint, user_id uuid, display_name text, secs int, revealed boolean, is_me boolean, is_friend boolean)
language sql stable security definer set search_path = public as $$
  with f as (
    select g.started_by as uid, extract(epoch from g.completed_at - g.started_at)::int as secs,
           exists (select 1 from game_cells c where c.game_id = g.id and c.revealed) as revealed
    from games g
    join profiles p on p.id = g.started_by and p.banned_at is null
    where g.daily = d and g.completed_at is not null
  )
  select rank() over (order by f.revealed, f.secs), f.uid, p.display_name, f.secs, f.revealed,
         f.uid = auth.uid(), are_friends(auth.uid(), f.uid)
  from f join profiles p on p.id = f.uid
  where not friends_only or f.uid = auth.uid() or are_friends(auth.uid(), f.uid)
  order by f.revealed, f.secs
$$;

-- The leaderboard for a day (today by default): the top 100, plus me.
create function daily_leaderboard(d date default null, friends_only boolean default false)
returns table (rank bigint, user_id uuid, display_name text, secs int, revealed boolean, is_me boolean, is_friend boolean)
language sql stable security definer set search_path = public as $$
  select * from (
    select * from daily_board(coalesce(d, my_today()), friends_only) b
    where b.rank <= 100 or b.is_me
  ) x
  where auth.uid() is not null
  order by x.rank, x.display_name
$$;

-- Regular play (the picker, random starts, offline downloads) skips daily puzzles.
CREATE OR REPLACE FUNCTION public.start_game(g uuid DEFAULT NULL::uuid, want_size integer DEFAULT NULL::integer, want_difficulty text DEFAULT NULL::text, want_puzzle uuid DEFAULT NULL::uuid)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if want_difficulty = 'expert' then want_size := config_int('expert_size'); end if;

  if want_puzzle is not null then
    if not exists (select 1 from puzzles where id = want_puzzle and published and daily_on is null) then raise exception 'no_puzzle_available'; end if;
    if seen_by_players(want_puzzle, g, me) then raise exception 'puzzle_already_seen'; end if;
    pz := want_puzzle;
  else
    select p.id into pz from puzzles p
    where p.published and p.daily_on is null
      and (want_size is null or p.size = want_size)
      and (want_difficulty is null or level_of(p.size, p.difficulty_score) = want_difficulty)
      and not seen_by_players(p.id, g, me)
    order by random() limit 1;
    if pz is null then raise exception 'no_puzzle_available'; end if;
  end if;

  allowance := my_allowance();
  if (allowance ->> 'subscribed')::boolean then
    paid := 'subscription';
  elsif allowance ->> 'gift_until' is not null then
    paid := 'gift';
  elsif allowance ->> 'prize_until' is not null then
    paid := 'prize';
  elsif (allowance ->> 'free_used_today')::int < (allowance ->> 'free_per_day')::int then
    paid := 'free';
  elsif (allowance ->> 'credits')::int > 0 then
    paid := 'credit';
  else
    raise exception 'daily_limit_reached';
  end if;
  if paid = 'credit' then
    update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = me;
  end if;
  insert into games (puzzle_id, group_id, started_by, paid_with)
  values (pz, g, me, paid) returning * into gm;
  return gm;
end $function$;

CREATE OR REPLACE FUNCTION public.puzzle_choices(g uuid DEFAULT NULL::uuid, want_size integer DEFAULT 15, skip uuid[] DEFAULT '{}'::uuid[])
 RETURNS TABLE(puzzle_id uuid, title text, size integer, level text, difficulty_score integer, minutes integer, grid jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  lvl text;
  sz int;
  pick record;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  foreach lvl in array array['easy', 'medium', 'hard', 'expert'] loop
    sz := case when lvl = 'expert' then config_int('expert_size') else want_size end;
    continue when lvl = 'expert' and want_size <> config_int('pool_size');
    -- Prefer ones not shown yet; if all were shown, allow them again.
    select p.id, p.title, p.size, p.difficulty_score, p.grid into pick
    from puzzles p
    where p.published and p.daily_on is null and p.size = sz
      and level_of(p.size, p.difficulty_score) = lvl
      and not seen_by_players(p.id, g, me)
    order by (p.id = any (skip)), random()
    limit 1;
    if found then
      puzzle_id := pick.id; title := pick.title; size := pick.size; level := lvl;
      difficulty_score := coalesce(pick.difficulty_score, 5); minutes := estimated_minutes(pick.size, pick.difficulty_score);
      grid := pick.grid;
      return next;
    end if;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.offline_pack(have uuid[] DEFAULT '{}'::uuid[], per_level integer DEFAULT 5, games_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  select coalesce(array_agg(puzzle_id), '{}') into taken from offline_holdings
  where user_id = me and device <> dev and held_at > now() - interval '30 days';

  foreach lvl in array array['easy', 'medium', 'hard', 'expert'] loop
    select per_level - count(*) into want from puzzles p
    where p.id = any (keep) and level_of(p.size, p.difficulty_score) = lvl;
    continue when want <= 0;
    fresh := fresh || coalesce((
      select jsonb_agg(puzzle_json(x)) from (
        select p.* from puzzles p
        where p.published and p.daily_on is null and p.size = level_size(lvl)
          and level_of(p.size, p.difficulty_score) = lvl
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
end $function$;

revoke execute on function daily_puzzle_for(date), daily_board(date, boolean) from public, anon, authenticated;
revoke execute on function my_today(), my_daily(), start_daily(), daily_leaderboard(date, boolean) from public, anon;
grant execute on function my_today(), my_daily(), start_daily(), daily_leaderboard(date, boolean) to authenticated;
