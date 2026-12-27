-- When each of my groups last had something happen, for sorting the Groups
-- list: the latest chat message, letter played in one of its puzzles, puzzle
-- started or finished, member joining, or the group being made.
create or replace function my_group_activity()
returns table (group_id uuid, last_activity timestamptz)
language sql stable security definer set search_path = public as $$
  select g.id,
         greatest(
           g.created_at,
           (select max(gm.joined_at) from group_members gm where gm.group_id = g.id),
           (select max(m.created_at) from messages m where m.group_id = g.id),
           recent.started_at,
           recent.completed_at,
           recent.last_letter
         )
  from groups g
  join group_members me on me.group_id = g.id and me.user_id = auth.uid()
  left join lateral (
    -- The group's few most recent puzzles are enough to find its latest play.
    select max(x.started_at) started_at, max(x.completed_at) completed_at,
           max((select max(c.updated_at) from game_cells c where c.game_id = x.id)) last_letter
    from (select id, started_at, completed_at from games where games.group_id = g.id order by started_at desc limit 3) x
  ) recent on true
$$;

revoke execute on function my_group_activity() from public, anon;
grant execute on function my_group_activity() to authenticated;
