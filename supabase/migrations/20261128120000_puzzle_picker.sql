-- Puzzle picker: a 1-10 difficulty score per puzzle, three choices (one Easy,
-- one Medium, one Hard), and a strict rule that a group is never offered a
-- puzzle any current member has seen.

-- ---------------------------------------------------------------- difficulty

-- 1-10 from the puzzle's words (how familiar, from US usage) and clues (how
-- tricky, 1-3 each), weighted equally.
create function compute_difficulty(p uuid) returns int
language sql stable security definer set search_path = public as $$
  select greatest(1, least(10, round(1 + 9 * (
    0.5 * avg(least(1, greatest(0, (4.5 - w.zipf) / 2.5)))
    + 0.5 * avg((w.clue_difficulty - 1) / 2.0)
  ))))::int
  from puzzle_words w where w.puzzle_id = p
$$;

alter table puzzles add column difficulty_score int;

create function refresh_difficulty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update puzzles set difficulty_score = compute_difficulty(new.puzzle_id) where id = new.puzzle_id;
  return new;
end $$;
create trigger puzzle_words_difficulty after insert or update on puzzle_words for each row execute function refresh_difficulty();

update puzzles p set difficulty_score = compute_difficulty(p.id);

-- Easy 1-3, Medium 4-6, Hard 7-10.
create function difficulty_level(score int) returns text
language sql immutable as $$
  select case when score <= 3 then 'easy' when score <= 6 then 'medium' else 'hard' end
$$;

-- Rough minutes for a typical solver.
create function estimated_minutes(size int, score int) returns int
language sql immutable as $$
  select round(
    case when size <= 5 then 3 when size <= 7 then 6 when size <= 9 then 10 when size <= 11 then 15 else 25 end
    * (0.6 + 0.12 * coalesce(score, 5))
  )::int
$$;

-- ---------------------------------------------------------------- seen

-- Has this person seen this puzzle? They started it, worked on it (in any
-- group, even one they've left), or it was played in a group they're in.
create function has_seen(u uuid, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from games gm
    where gm.puzzle_id = p
      and (gm.started_by = u
           or (gm.group_id is not null and is_member(gm.group_id, u))
           or exists (select 1 from game_cells c where c.game_id = gm.id and c.filled_by = u))
  )
$$;

-- Has anyone who'd play it seen it? (A group: every current member. Solo: just you.)
create function seen_by_players(p uuid, g uuid, me uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when g is null then has_seen(me, p)
    else exists (select 1 from group_members m where m.group_id = g and has_seen(m.user_id, p))
  end
$$;

-- ---------------------------------------------------------------- choices

-- Up to one unseen puzzle per level at a size. `skip` lists puzzles already
-- shown, so "Show others" brings new ones when there are any.
create function puzzle_choices(g uuid default null, want_size int default 15, skip uuid[] default '{}')
returns table (puzzle_id uuid, title text, size int, level text, difficulty_score int, minutes int)
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  lvl text;
  pick record;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  foreach lvl in array array['easy', 'medium', 'hard'] loop
    -- Prefer ones not shown yet; if all were shown, allow them again.
    select p.id, p.title, p.size, p.difficulty_score into pick
    from puzzles p
    where p.published and p.size = want_size
      and difficulty_level(coalesce(p.difficulty_score, 5)) = lvl -- unscored counts as medium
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

-- ---------------------------------------------------------------- starting

drop function start_game(uuid, int, text);

-- Start a puzzle: a chosen one (want_puzzle), or any unseen match. Nobody
-- playing may have seen it. The starter's allowance pays, as before.
create function start_game(g uuid default null, want_size int default null, want_difficulty text default null, want_puzzle uuid default null)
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

  if want_puzzle is not null then
    if not exists (select 1 from puzzles where id = want_puzzle and published) then raise exception 'no_puzzle_available'; end if;
    if seen_by_players(want_puzzle, g, me) then raise exception 'puzzle_already_seen'; end if;
    pz := want_puzzle;
  else
    select p.id into pz from puzzles p
    where p.published
      and (want_size is null or p.size = want_size)
      and (want_difficulty is null or difficulty_level(coalesce(p.difficulty_score, 5)) = want_difficulty)
      and not seen_by_players(p.id, g, me)
    order by random() limit 1;
    if pz is null then raise exception 'no_puzzle_available'; end if;
  end if;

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
  if paid = 'credit' then
    update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = me;
  end if;
  insert into games (puzzle_id, group_id, started_by, paid_with)
  values (pz, g, me, paid) returning * into gm;
  return gm;
end $$;

revoke execute on function has_seen(uuid, uuid), seen_by_players(uuid, uuid, uuid), compute_difficulty(uuid) from public, anon, authenticated;
grant execute on function puzzle_choices(uuid, int, uuid[]), start_game(uuid, int, text, uuid) to authenticated;

-- Keep game history when a group is deleted (its chat still goes), so
-- everyone who played still counts as having seen those puzzles.
alter table games drop constraint games_group_id_fkey;
alter table games add constraint games_group_id_fkey foreign key (group_id) references groups on delete set null;
