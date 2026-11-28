-- Each week, a player's home region is where they scored most of their
-- points (an even split goes to the region they scored in most recently).
-- All of that week's points count there, so travelers aren't split across
-- boards. Tied first place: everyone tied gets the prize.

-- Home region per player for a week.
create function weekly_home_regions(wk date)
returns table (user_id uuid, region text, total bigint)
language sql stable security definer set search_path = public as $$
  with by_region as (
    select s.user_id, s.region, sum(s.points) as pts, max(s.created_at) as last_at
    from score_events s
    where s.week = wk and s.region is not null
    group by s.user_id, s.region
  ),
  home as (
    select distinct on (b.user_id) b.user_id, b.region
    from by_region b
    order by b.user_id, b.pts desc, b.last_at desc
  )
  select h.user_id, h.region, (select sum(s.points) from score_events s where s.user_id = h.user_id and s.week = wk)
  from home h
$$;

-- The region your board shows this week: your home region if you've scored,
-- otherwise the region of your device's time zone.
create function my_board_region(wk date default null) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select region from weekly_home_regions(coalesce(wk, current_week())) where user_id = auth.uid()),
    (select region from profiles where id = auth.uid())
  )
$$;

-- Boards. Equal scores share a rank (1, 1, 3), matching how prizes work.
create or replace function leaderboard(scope text, wk date default null)
returns table (rank bigint, user_id uuid, display_name text, region text, points bigint, is_me boolean)
language sql stable security definer set search_path = public as $$
  with me as (select id from profiles where id = auth.uid()),
  week as (select coalesce(wk, current_week()) as w),
  homes as (select * from weekly_home_regions((select w from week))),
  board_region as (select my_board_region((select w from week)) as r),
  pool as (
    select h.user_id, h.region, h.total from homes h, me
    where case scope
      when 'global' then true
      when 'region' then h.region = (select r from board_region)
      when 'friends' then h.user_id = me.id or are_friends(h.user_id, me.id)
      else false end
    union all
    select me.id, null, 0 from me where not exists (select 1 from homes h where h.user_id = me.id)
  ),
  ranked as (select rank() over (order by p.total desc) as rank, p.* from pool p)
  select r.rank, r.user_id, pr.display_name, coalesce(r.region, pr.region), r.total, r.user_id = (select id from me)
  from ranked r join profiles pr on pr.id = r.user_id
  where r.rank <= 100 or r.user_id = (select id from me)
  order by r.rank, pr.display_name
$$;

create or replace function my_week_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'time_zone', user_tz(auth.uid()),
    'week', current_week(),
    'resets_at', week_resets_at(),
    'board_region', my_board_region(),
    'region_name', (select name from regions where code = my_board_region()),
    'region_short_name', (select short_name from regions where code = my_board_region()),
    'device_region', (select region from profiles where id = auth.uid())
  )
$$;

-- Several players can share a region's prize for a week.
alter table prize_passes drop constraint prize_passes_pkey;
alter table prize_passes add primary key (week, region, user_id);

-- Award each region once its week has ended on its clock. Candidates are the
-- players whose home region it was, using their full weekly totals. Anyone who
-- already won this calendar month is skipped; everyone tied for the top score
-- among the rest wins.
create or replace function award_weekly_prizes(at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  rg regions;
  wk date;
  month_start date;
  winner record;
  start_at timestamptz;
begin
  for rg in select * from regions loop
    month_start := date_trunc('month', at at time zone rg.time_zone)::date;
    for wk in
      select distinct s.week from score_events s
      where s.region = rg.code
        and s.week < week_of(at, rg.time_zone)
        and s.week >= week_of(at, rg.time_zone) - 28
      order by 1
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = rg.code);
      for winner in
        with eligible as (
          select h.user_id, h.total from weekly_home_regions(wk) h
          where h.region = rg.code and h.total > 0
            and not exists (
              select 1 from prize_passes pp
              where pp.user_id = h.user_id
                and date_trunc('month', pp.awarded_at at time zone rg.time_zone)::date = month_start
            )
        )
        select e.user_id, e.total from eligible e where e.total = (select max(total) from eligible)
      loop
        select greatest(at, coalesce(max(ends_at), at)) into start_at from prize_passes where user_id = winner.user_id;
        insert into prize_passes (week, region, user_id, points, starts_at, ends_at, awarded_at)
        values (wk, rg.code, winner.user_id, winner.total, start_at, start_at + make_interval(days => config_int('prize_days')), at);
        awarded := awarded + 1;
      end loop;
    end loop;
  end loop;
  return awarded;
end $$;

revoke execute on function weekly_home_regions(date) from public, anon, authenticated;
grant execute on function my_board_region(date) to authenticated;
