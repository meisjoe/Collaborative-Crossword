-- A finished puzzle's scoreboard: everyone who scored on it, with their
-- points and how many words they got. Only for people in the game, and only
-- once it's finished (points stay hidden while solving).
create function game_scoreboard(gm uuid)
returns table (user_id uuid, display_name text, points int, words int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_play(gm, auth.uid()) then raise exception 'not_a_player'; end if;
  if not exists (select 1 from games where id = gm and completed_at is not null) then return; end if;
  return query
  select s.user_id, p.display_name, sum(s.points)::int, count(*)::int
  from score_events s join profiles p on p.id = s.user_id
  where s.game_id = gm and s.settled
  group by s.user_id, p.display_name
  having sum(s.points) > 0
  order by 3 desc, 4 desc, 2;
end $$;
revoke execute on function game_scoreboard(uuid) from public, anon;
grant execute on function game_scoreboard(uuid) to authenticated, service_role;

-- Points for the word that finishes a puzzle were never settled: the trigger
-- that marks the game finished (and settles its points) runs before the one
-- that scores words, so the last word's points (or, when several letters
-- arrive at once, all of them) came in after settling and stayed unsettled
-- until the week closed. Now points scored on a finished game settle at once.
create function settle_if_finished() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from games where id = new.game_id and completed_at is not null) then
    perform settle_events(new.game_id, null);
  end if;
  return null;
end $$;
create trigger score_events_settle_if_finished after insert on score_events
for each row when (not new.settled) execute function settle_if_finished();

-- Points already left unsettled that way.
select settle_events(g.id, null) from games g
where g.completed_at is not null and exists (select 1 from score_events s where s.game_id = g.id and not s.settled);
