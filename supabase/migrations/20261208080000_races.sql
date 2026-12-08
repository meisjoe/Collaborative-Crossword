-- Race mode: anyone in a group starts a race; every member gets the same
-- puzzle on their own private board. Everyone sees how far along each racer is
-- (squares filled, never letters) and who finished fastest. Your clock starts
-- when you open your board. The starter uses one puzzle like a group puzzle;
-- everyone else joins free. Races stay open for a day.

create table races (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups on delete cascade,
  puzzle_id uuid not null references puzzles,
  started_by uuid references profiles on delete set null,
  created_at timestamptz not null default now(),
  closes_at timestamptz not null default now() + interval '1 day'
);
create index races_group on races (group_id, created_at desc);
alter table races enable row level security;
create policy "see my groups' races" on races for select to authenticated using (is_member(group_id));
revoke all on table races from anon, authenticated;
grant select on table races to authenticated;
grant all on table races to service_role;

alter table games add column race_id uuid references races on delete set null;
create unique index games_one_per_race on games (race_id, started_by) where race_id is not null;
alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit', 'daily', 'race'));

-- Start a race in a group at a level: a puzzle nobody in the group has seen.
-- Returns the starter's own game.
create function start_race(g uuid, want_difficulty text default 'medium') returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  pz uuid;
  r races;
  gm games;
  gname text;
  m record;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not is_member(g, me) then raise exception 'not_a_member'; end if;
  select p.id into pz from puzzles p
  where p.published and p.daily_on is null
    and p.size = case when want_difficulty = 'expert' then config_int('expert_size') else 15 end
    and level_of(p.size, p.difficulty_score) = want_difficulty
    and not seen_by_players(p.id, g, me)
  order by random() limit 1;
  if pz is null then raise exception 'no_puzzle_available'; end if;
  gm := start_game(null, null, null, pz); -- pays like any puzzle you start
  insert into races (group_id, puzzle_id, started_by) values (g, pz, me) returning * into r;
  update games set race_id = r.id where id = gm.id returning * into gm;
  gname := (select name from groups where id = g);
  for m in select user_id from group_members where group_id = g and user_id <> me loop
    perform notify(m.user_id, 'new_puzzle', gname,
                   name_of(me) || ' started a ' || level_label(pz) || ' race. Join in!',
                   jsonb_build_object('url', '/race/' || r.id), g, me);
  end loop;
  return gm;
end $$;

-- Join a race (or carry on with your board in it). Free.
create function join_race(r uuid) returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  rc races;
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into rc from races where id = r;
  if rc.id is null or not is_member(rc.group_id, me) then raise exception 'not_found'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));
  select * into gm from games where race_id = r and started_by = me;
  if found then return gm; end if;
  if rc.closes_at < now() then raise exception 'race_closed'; end if;
  insert into games (puzzle_id, group_id, started_by, paid_with, race_id)
  values (rc.puzzle_id, null, me, 'race', r) returning * into gm;
  return gm;
end $$;

-- A race's standings: every member, with how far along they are (squares
-- filled, never letters) and their time once finished. Finished racers first,
-- fastest first; then the rest by how much they've filled.
create function race_status(r uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  rc races;
  total int;
  result jsonb;
begin
  select * into rc from races where id = r;
  if rc.id is null or not is_member(rc.group_id) then raise exception 'not_found'; end if;
  select length(replace(solution, '#', '')) into total from puzzle_solutions where puzzle_id = rc.puzzle_id;
  with racers as (
    select m.user_id, p.display_name, m.color, g.id as game_id, g.started_at, g.completed_at,
           case when g.completed_at is not null then extract(epoch from g.completed_at - g.started_at)::int end as secs,
           coalesce((select count(*) from game_cells c where c.game_id = g.id), 0)::int as filled,
           coalesce((select bool_or(c.revealed) from game_cells c where c.game_id = g.id), false) as revealed
    from group_members m
    join profiles p on p.id = m.user_id
    left join games g on g.race_id = r and g.started_by = m.user_id
    where m.group_id = rc.group_id
  )
  select jsonb_build_object(
    'id', rc.id, 'group_id', rc.group_id, 'group_name', (select name from groups where id = rc.group_id),
    'puzzle_id', rc.puzzle_id, 'level', (select level_of(size, difficulty_score) from puzzles where id = rc.puzzle_id),
    'started_by', rc.started_by, 'created_at', rc.created_at, 'closes_at', rc.closes_at, 'open', rc.closes_at > now(),
    'total', total,
    'racers', coalesce(jsonb_agg(to_jsonb(x) order by x.secs is null, x.revealed, x.secs, x.filled desc, x.display_name), '[]')
  ) into result
  from (
    select racers.*,
           case when secs is not null then rank() over (partition by secs is null order by revealed, secs) end as place,
           user_id = auth.uid() as is_me
    from racers
  ) x;
  return result;
end $$;

-- Races in a group from the last week, newest first, with my game in each.
create function group_races(g uuid)
returns table (id uuid, level text, created_at timestamptz, open boolean, started_by_name text, racers bigint, finished bigint, my_game uuid, my_done boolean, winner_name text)
language sql stable security definer set search_path = public as $$
  select r.id, level_of(p.size, p.difficulty_score), r.created_at, r.closes_at > now(), name_of(r.started_by),
         (select count(*) from games x where x.race_id = r.id),
         (select count(*) from games x where x.race_id = r.id and x.completed_at is not null),
         (select x.id from games x where x.race_id = r.id and x.started_by = auth.uid()),
         (select x.completed_at is not null from games x where x.race_id = r.id and x.started_by = auth.uid()),
         (select name_of(x.started_by) from games x
          where x.race_id = r.id and x.completed_at is not null
          order by exists (select 1 from game_cells c where c.game_id = x.id and c.revealed), x.completed_at - x.started_at
          limit 1)
  from races r join puzzles p on p.id = r.puzzle_id
  where r.group_id = g and is_member(g) and r.created_at > now() - interval '7 days'
  order by r.created_at desc
$$;

-- Tell the other racers when someone finishes.
create function notify_race_finish() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rc races;
  place int;
  m record;
begin
  if new.race_id is null or new.completed_at is null or old.completed_at is not null then return new; end if;
  select * into rc from races where id = new.race_id;
  select count(*) into place from games where race_id = new.race_id and completed_at is not null;
  for m in select started_by as user_id from games where race_id = new.race_id and started_by <> new.started_by and completed_at is null loop
    perform notify(m.user_id, 'new_puzzle', (select name from groups where id = rc.group_id),
                   name_of(new.started_by) || case when place = 1 then ' finished the race first!' else ' finished the race (#' || place || ').' end,
                   jsonb_build_object('url', '/race/' || rc.id), rc.group_id, new.started_by);
  end loop;
  return new;
end $$;
create trigger games_race_finish after update of completed_at on games for each row execute function notify_race_finish();

revoke execute on function start_race(uuid, text), join_race(uuid), race_status(uuid), group_races(uuid), notify_race_finish() from public, anon;
grant execute on function start_race(uuid, text), join_race(uuid), race_status(uuid), group_races(uuid) to authenticated;
