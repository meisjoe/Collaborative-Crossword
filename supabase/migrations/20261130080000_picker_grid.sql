-- The picker shows each puzzle's grid pattern (black squares only, no answers), so
-- "Show others" visibly swaps puzzles that share a level, time and score.

drop function puzzle_choices(uuid, int, uuid[]);
create function puzzle_choices(g uuid default null, want_size int default 15, skip uuid[] default '{}')
returns table (puzzle_id uuid, title text, size int, level text, difficulty_score int, minutes int, grid jsonb)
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
    select p.id, p.title, p.size, p.difficulty_score, p.grid into pick
    from puzzles p
    where p.published and p.size = sz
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
end $$;

grant execute on function puzzle_choices(uuid, int, uuid[]) to authenticated;
