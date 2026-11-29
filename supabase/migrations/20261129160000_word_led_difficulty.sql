-- All puzzles are 15x15 now, and the levels differ mainly in their words, so
-- the 1-10 difficulty leans on the words: 70% how unfamiliar they are (US usage),
-- 30% how tricky the clues are. Word familiarity is scaled to what 15x15 grids
-- actually span (an easy grid averages about Zipf 4.0, a hard one about 3.25).

create or replace function compute_difficulty(p uuid) returns int
language sql stable security definer set search_path = public as $$
  with parts as (
    select
      avg(least(1, greatest(0, (4.5 - w.zipf) / 2.5))) as words,
      avg((w.clue_difficulty - 1) / 2.0) as clues
    from puzzle_words w where w.puzzle_id = p
  )
  select greatest(1, least(10, round(1 + 9 * (
    0.7 * least(1, greatest(0, (words - 0.2) / 0.4)) + 0.3 * clues
  ))))::int
  from parts
$$;

update puzzles p set difficulty_score = compute_difficulty(p.id)
where exists (select 1 from puzzle_words w where w.puzzle_id = p.id);
