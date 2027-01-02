-- Letter Set: two daily schedules. Solo players get a smaller puzzle (about
-- 20 to 30 words); groups get a bigger one (30 to 70) to share. Dates from
-- 2027-01-03 are reassigned: the 363 smallest unscheduled puzzles become solo
-- dailies and the 363 biggest become group dailies, sizes mixed through the
-- year. Earlier days (and games already started) are left as they were.
alter table letter_puzzles add column group_daily_on date unique;

update letter_puzzles set daily_on = null where daily_on >= date '2027-01-03';

create temp table ranked on commit drop as
  select id, row_number() over (order by total_words, md5(id::text)) as r, count(*) over () as cnt
  from letter_puzzles where daily_on is null;
update letter_puzzles p set daily_on = date '2027-01-03' + s.n
from (select id, (row_number() over (order by md5(id::text || 'solo')) - 1)::int as n from ranked where r <= 363) s
where p.id = s.id;
update letter_puzzles p set group_daily_on = date '2027-01-03' + s.n
from (select id, (row_number() over (order by md5(id::text || 'group')) - 1)::int as n from ranked where r > cnt - 363) s
where p.id = s.id;

-- The puzzle for a day: the group one for groups (the solo one on days
-- without a group puzzle), else past the schedule a steady pick from the
-- unscheduled ones, so everyone gets the same letters.
drop function letter_puzzle_for(date);
create function letter_puzzle_for(d date, for_group boolean default false) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    case when for_group then (select id from letter_puzzles where group_daily_on = d) end,
    (select id from letter_puzzles where daily_on = d),
    (select id from letter_puzzles where daily_on is null and group_daily_on is null
     order by md5(id::text || d::text || case when for_group then 'group' else '' end) limit 1)
  )
$$;
revoke execute on function letter_puzzle_for(date, boolean) from public, anon, authenticated;

create or replace function start_letter_game(g uuid default null, daily boolean default false) returns letter_games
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
    pz := letter_puzzle_for(today, g is not null); -- groups get the bigger puzzle
    if pz is null then raise exception 'no_puzzle_available'; end if;
    insert into letter_games (puzzle_id, group_id, started_by, paid_with, daily)
    values (pz, g, me, 'daily', today) returning * into gm;
    return gm;
  end if;

  perform pg_advisory_xact_lock(hashtext(me::text));
  -- Not a coming solo or group daily, and not one I've played (solo or in a group) or this group has.
  select p.id into pz from letter_puzzles p
  where (p.daily_on is null or p.daily_on < today)
    and (p.group_daily_on is null or p.group_daily_on < today)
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
