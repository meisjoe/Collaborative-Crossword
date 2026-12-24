-- Themed puzzles: a weekly Sunday puzzle with themed long answers, and themed
-- dailies scheduled for holidays.
--
-- * puzzles.theme / theme_note: the theme's name and a short reveal shown
--   after solving ("Each starred answer is something you'd do on a snow day").
--   Theme answers are starred: their clue has "theme": true in puzzles.clues.
-- * The Sunday puzzle: puzzles.weekly_on is the Sunday it's for. It's open all
--   week (Sunday to Saturday, by each player's own date), free, and can be
--   played solo or with a group. Weekly puzzles stay unpublished, so regular
--   play never picks them; they can be read from their Sunday on. Past weeks
--   stay playable.
-- * A themed daily is just a puzzle put in daily_puzzles ahead of time (the
--   loader does this with --daily DATE); daily_puzzle_for already uses it.

alter table puzzles add column theme text, add column theme_note text, add column weekly_on date unique;

alter table games add column weekly date; -- which Sunday's puzzle this is
alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check
  check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit', 'daily', 'race', 'replay', 'weekly'));
create unique index games_one_weekly_solo on games (started_by, weekly) where weekly is not null and group_id is null;
create unique index games_one_weekly_group on games (group_id, weekly) where weekly is not null and group_id is not null;

-- Weekly puzzles can be read from their Sunday (the earliest time zone's).
drop policy "puzzles readable" on puzzles;
create policy "puzzles readable" on puzzles for select to authenticated
  using (published or (weekly_on is not null and weekly_on <= (now() at time zone 'Pacific/Kiritimati')::date));

-- The Sunday that starts the week a date is in.
create function week_of(d date) returns date
language sql immutable as $$ select d - extract(dow from d)::int $$;

-- This week's Sunday puzzle for me, my games of it, and the last few weeks'.
create function my_weekly() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  wk date := week_of(my_today());
  pz puzzles;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into pz from puzzles where weekly_on = wk;
  return jsonb_build_object(
    'week', wk,
    'puzzle_id', pz.id,
    'title', pz.title,
    'theme', pz.theme,
    'level', case when pz.id is not null then level_of(pz.size, pz.difficulty_score) end,
    'finished', (select count(distinct g.id) from games g where g.weekly = wk and g.completed_at is not null),
    -- My solo game and my groups' games of this week's puzzle.
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
               'game_id', g.id, 'group_id', g.group_id, 'group_name', gr.name, 'completed_at', g.completed_at,
               'secs', case when g.completed_at is not null then extract(epoch from g.completed_at - g.started_at)::int end)
             order by g.group_id nulls first)
      from games g left join groups gr on gr.id = g.group_id
      where g.weekly = wk and ((g.group_id is null and g.started_by = me) or (g.group_id is not null and is_member(g.group_id, me)))
    ), '[]'::jsonb),
    -- Earlier Sundays (up to 8), newest first, with whether I've played them solo.
    'past', coalesce((
      select jsonb_agg(x order by x ->> 'week' desc) from (
        select jsonb_build_object(
                 'week', p.weekly_on, 'puzzle_id', p.id, 'title', p.title, 'theme', p.theme,
                 'game_id', g.id, 'completed_at', g.completed_at) as x
        from puzzles p
        left join games g on g.weekly = p.weekly_on and g.started_by = me and g.group_id is null
        where p.weekly_on < wk
        order by p.weekly_on desc limit 8
      ) s
    ), '[]'::jsonb)
  );
end $$;

-- Start (or carry on with) a week's Sunday puzzle: this week's unless a past
-- Sunday is given; solo, or in a group I'm in (one game per group per week).
create function start_weekly(wk date default null, g uuid default null) returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  this_week date := week_of(my_today());
  pz uuid;
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  wk := coalesce(wk, this_week);
  if wk > this_week then raise exception 'not_yet'; end if;
  select id into pz from puzzles where weekly_on = wk;
  if pz is null then raise exception 'no_puzzle_available'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  perform pg_advisory_xact_lock(hashtext(coalesce(g, me)::text || ' weekly'));
  select * into gm from games
  where weekly = wk and (case when g is null then group_id is null and started_by = me else group_id = g end);
  if found then return gm; end if;
  insert into games (puzzle_id, group_id, started_by, paid_with, weekly)
  values (pz, g, me, 'weekly', wk) returning * into gm;
  return gm;
end $$;

-- Today's daily, now with its theme (if it's a themed daily).
CREATE OR REPLACE FUNCTION public.my_daily()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'theme', (select theme from puzzles where id = pz),
    'game_id', gm.id,
    'started_at', gm.started_at,
    'completed_at', gm.completed_at,
    'secs', case when gm.completed_at is not null then extract(epoch from gm.completed_at - gm.started_at)::int end,
    'rank', board.my_rank,
    'finished', board.finished
  );
end $function$;

revoke execute on function week_of(date), my_weekly(), start_weekly(date, uuid) from public, anon;
grant execute on function week_of(date), my_weekly(), start_weekly(date, uuid) to authenticated;
