-- Keep puzzles ready ahead of demand. For each level, the busiest player (the
-- one who has seen the most puzzles at that level) should still have at least
-- `pool_min_unseen` (20) they haven't seen. When there are fewer, the puzzle
-- worker queues "stock" requests and makes more. Players' own "Make a new one"
-- requests still go first.

insert into app_config (key, value) values ('pool_min_unseen', '20'), ('pool_size', '15'), ('pool_max_queued', '5');

alter table puzzle_requests alter column requested_by drop not null; -- stock requests have no requester
alter table puzzle_requests add column reason text not null default 'player' check (reason in ('player', 'stock'));

-- Per level: puzzles ready, and how many the busiest player hasn't seen.
create function puzzle_stock() returns table (level text, published bigint, busiest_seen bigint, unseen_for_busiest bigint, queued bigint)
language sql stable security definer set search_path = public as $$
  with lvl_puzzles as (
    select id, difficulty_level(coalesce(difficulty_score, 5)) as lvl
    from puzzles where published and size = config_int('pool_size')
  ),
  -- Who has seen which puzzle: same rule as has_seen (started it, worked on it,
  -- or it was played in a group they're in now).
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
    (select count(*) from puzzle_requests r where r.level = l.lvl and r.size = config_int('pool_size') and r.status in ('pending', 'working'))
  from unnest(array['easy', 'medium', 'hard']) as l(lvl)
$$;

-- For the worker: queue stock requests to top each level up (a few at a time).
create function stock_puzzle_requests() returns int
language plpgsql security definer set search_path = public as $$
declare
  s record;
  want int;
  added int := 0;
begin
  for s in select * from puzzle_stock() loop
    want := least(config_int('pool_min_unseen') - s.unseen_for_busiest - s.queued, config_int('pool_max_queued') - s.queued);
    if want > 0 then
      insert into puzzle_requests (requested_by, group_id, size, level, reason)
      select null, null, config_int('pool_size'), s.level, 'stock' from generate_series(1, want);
      added := added + want;
    end if;
  end loop;
  return added;
end $$;

-- Players' requests first, then stock; oldest first within each.
create or replace function claim_puzzle_request() returns puzzle_requests
language plpgsql security definer set search_path = public as $$
declare r puzzle_requests;
begin
  update puzzle_requests set status = 'pending', updated_at = now()
  where status = 'working' and updated_at < now() - interval '15 minutes';
  update puzzle_requests set status = 'working', updated_at = now()
  where id = (
    select id from puzzle_requests where status = 'pending'
    order by (reason = 'stock'), created_at
    for update skip locked limit 1
  )
  returning * into r;
  return r;
end $$;

-- Admins can see the stock on the dashboard.
create function admin_puzzle_stock() returns table (level text, published bigint, busiest_seen bigint, unseen_for_busiest bigint, queued bigint, target int)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query select s.*, config_int('pool_min_unseen') from puzzle_stock() s;
end $$;

revoke execute on function puzzle_stock(), stock_puzzle_requests() from public, anon, authenticated;
grant execute on function puzzle_stock(), stock_puzzle_requests() to service_role;
grant execute on function admin_puzzle_stock() to authenticated;
