-- Expert: a fourth level, played on 21x21 grids with the hardest vocabulary
-- and clues. Every 21x21 puzzle is expert, whatever its 1-10 score; the other
-- levels stay at the pool size (15x15) and are still set by the score.

insert into app_config (key, value) values ('expert_size', '21'), ('pool_min_unseen_expert', '10')
on conflict (key) do nothing;

alter table puzzles drop constraint puzzles_difficulty_check;
alter table puzzles add constraint puzzles_difficulty_check check (difficulty in ('easy', 'medium', 'hard', 'expert'));
alter table puzzle_requests drop constraint puzzle_requests_size_check;
alter table puzzle_requests add constraint puzzle_requests_size_check check (size in (5, 7, 9, 11, 13, 15, 21));
alter table puzzle_requests drop constraint puzzle_requests_level_check;
alter table puzzle_requests add constraint puzzle_requests_level_check check (level in ('easy', 'medium', 'hard', 'expert'));

-- A puzzle's level: expert for the big grid, otherwise from its 1-10 score.
create function level_of(size int, score int) returns text
language sql immutable as $$
  select case when size >= 21 then 'expert' else difficulty_level(coalesce(score, 5)) end
$$;

-- Which size each level is played at.
create function level_size(lvl text) returns int
language sql stable as $$
  select case when lvl = 'expert' then config_int('expert_size') else config_int('pool_size') end
$$;

create or replace function estimated_minutes(size int, score int) returns int
language sql immutable as $$
  select round(
    case when size <= 5 then 3 when size <= 7 then 6 when size <= 9 then 10 when size <= 11 then 15
         when size <= 15 then 25 else 50 end
    * (0.6 + 0.12 * coalesce(score, 5))
  )::int
$$;

-- One unseen puzzle per level: easy, medium and hard at `want_size`, and expert
-- at 21x21 (only when choosing at the pool size, i.e. the normal picker).
create or replace function puzzle_choices(g uuid default null, want_size int default 15, skip uuid[] default '{}')
returns table (puzzle_id uuid, title text, size int, level text, difficulty_score int, minutes int)
language plpgsql stable security definer set search_path = public as $$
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
    select p.id, p.title, p.size, p.difficulty_score into pick
    from puzzles p
    where p.published and p.size = sz
      and level_of(p.size, p.difficulty_score) = lvl
      and not seen_by_players(p.id, g, me)
    order by (p.id = any (skip)), random()
    limit 1;
    if found then
      puzzle_id := pick.id; title := pick.title; size := pick.size; level := lvl;
      difficulty_score := coalesce(pick.difficulty_score, 5); minutes := estimated_minutes(pick.size, pick.difficulty_score);
      return next;
    end if;
  end loop;
end $$;

-- As before, plus want_difficulty 'expert' (always 21x21).
create or replace function start_game(g uuid default null, want_size int default null, want_difficulty text default null, want_puzzle uuid default null)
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
  if want_difficulty = 'expert' then want_size := config_int('expert_size'); end if;

  if want_puzzle is not null then
    if not exists (select 1 from puzzles where id = want_puzzle and published) then raise exception 'no_puzzle_available'; end if;
    if seen_by_players(want_puzzle, g, me) then raise exception 'puzzle_already_seen'; end if;
    pz := want_puzzle;
  else
    select p.id into pz from puzzles p
    where p.published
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
end $$;

-- Asking for a new expert puzzle always means 21x21.
create or replace function request_puzzle(g uuid default null, want_size int default 15, want_level text default 'medium')
returns puzzle_requests
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r puzzle_requests;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  if want_level = 'expert' then want_size := config_int('expert_size'); end if;
  select * into r from puzzle_requests
  where status in ('pending', 'working') and size = want_size and level = want_level
    and (case when g is null then group_id is null and requested_by = me else group_id = g end)
  limit 1;
  if found then return r; end if;
  if (select count(*) from puzzle_requests where requested_by = me and created_at > now() - interval '1 day')
     >= config_int('puzzle_requests_per_day') then
    raise exception 'too_many_puzzle_requests';
  end if;
  insert into puzzle_requests (requested_by, group_id, size, level)
  values (me, g, want_size, want_level) returning * into r;
  return r;
end $$;

-- Open requests for the picker: the pool size, plus expert ones.
create or replace function my_open_puzzle_requests(g uuid default null, want_size int default 15)
returns setof puzzle_requests
language sql stable security definer set search_path = public as $$
  select * from puzzle_requests
  where status in ('pending', 'working')
    and (size = want_size or (level = 'expert' and want_size = config_int('pool_size')))
    and (case when g is null then group_id is null and requested_by = auth.uid() else group_id = g and is_member(g) end)
$$;

-- Stock per level, each at its own size.
create or replace function puzzle_stock() returns table (level text, published bigint, busiest_seen bigint, unseen_for_busiest bigint, queued bigint)
language sql stable security definer set search_path = public as $$
  with lvl_puzzles as (
    select id, level_of(size, difficulty_score) as lvl
    from puzzles
    where published and (size = config_int('pool_size') or size = config_int('expert_size'))
  ),
  seen as (
    select g.started_by as u, g.puzzle_id as p from games g
    union select c.filled_by, g.puzzle_id from game_cells c join games g on g.id = c.game_id where c.filled_by is not null
    union select m.user_id, g.puzzle_id from games g join group_members m on m.group_id = g.group_id
  ),
  per_user as (
    select s.u, lp.lvl, count(distinct lp.id) as n
    from seen s join lvl_puzzles lp on lp.id = s.p
    join profiles pr on pr.id = s.u and pr.banned_at is null
    group by 1, 2
  )
  select l.lvl,
    (select count(*) from lvl_puzzles where lvl = l.lvl),
    coalesce((select max(n) from per_user where lvl = l.lvl), 0),
    (select count(*) from lvl_puzzles where lvl = l.lvl) - coalesce((select max(n) from per_user where lvl = l.lvl), 0),
    (select count(*) from puzzle_requests r where r.level = l.lvl and r.size = level_size(l.lvl) and r.status in ('pending', 'working'))
  from unnest(array['easy', 'medium', 'hard', 'expert']) as l(lvl)
$$;

-- Expert puzzles take minutes to make, so keep a smaller stock of them.
create function stock_target(lvl text) returns int
language sql stable as $$
  select case when lvl = 'expert' then config_int('pool_min_unseen_expert') else config_int('pool_min_unseen') end
$$;

create or replace function stock_puzzle_requests() returns int
language plpgsql security definer set search_path = public as $$
declare
  s record;
  want int;
  added int := 0;
begin
  for s in select * from puzzle_stock() loop
    want := least(stock_target(s.level) - s.unseen_for_busiest - s.queued, config_int('pool_max_queued') - s.queued);
    if want > 0 then
      insert into puzzle_requests (requested_by, group_id, size, level, reason)
      select null, null, level_size(s.level), s.level, 'stock' from generate_series(1, want);
      added := added + want;
    end if;
  end loop;
  return added;
end $$;

create or replace function admin_puzzle_stock() returns table (level text, published bigint, busiest_seen bigint, unseen_for_busiest bigint, queued bigint, target int)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query select s.*, stock_target(s.level) from puzzle_stock() s;
end $$;

-- Offline downloads: up to `per_level` of each level, expert included.
create or replace function offline_pack(have uuid[] default '{}', per_level int default 5, games_since timestamptz default null) returns jsonb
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

  select coalesce(array_agg(puzzle_id), '{}') into taken from offline_holdings
  where user_id = me and device <> dev and held_at > now() - interval '30 days';

  foreach lvl in array array['easy', 'medium', 'hard', 'expert'] loop
    select per_level - count(*) into want from puzzles p
    where p.id = any (keep) and level_of(p.size, p.difficulty_score) = lvl;
    continue when want <= 0;
    fresh := fresh || coalesce((
      select jsonb_agg(puzzle_json(x)) from (
        select p.* from puzzles p
        where p.published and p.size = level_size(lvl)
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
end $$;
