-- One-time: rewrite the 9 clues admins flagged (Admin > Clues), everywhere
-- they're used. Same as "Save new clue" in Admin > Clues for each: puzzles show
-- the new wording, the change is recorded (it feeds the clue bank via
-- scripts/export-clue-feedback.mjs), and the flags clear.
-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to re-run
-- (a clue already rewritten no longer matches).
do $$
declare
  r record;
  w record;
  n int;
begin
  for r in select * from (values
    ('NAMEPLATE',  'Kind of plate',        'Desk sign showing who sits there', 2),
    ('GOFAR',      'Have a bright future', 'What a promising newcomer may do', 2),
    ('CATCHMENT',  '___ area',             'Rain-collecting region',           3),
    ('LANDAREA',   'Kind of area',         'Square miles, excluding water',    2),
    ('TYPESET',    'Set',                  'Arranged for printing',            1),
    ('REMNANTS',   'Kinds of remainders',  'Odds and ends at a fabric store',  2),
    ('STOMP',      'Stamp',                'Walk with heavy steps',            1),
    ('MERE',       'Just a',               'Nothing more than',                1),
    ('BEEFCATTLE', 'Kind of cattle',       'Ranch animals raised for steaks',  2)
  ) as v(answer, old_clue, new_clue, difficulty) loop
    n := 0;
    for w in select puzzle_id, dir, number from puzzle_words where answer = r.answer and clue = r.old_clue loop
      update puzzles p set clues = jsonb_set(p.clues, array[w.dir],
        coalesce((select jsonb_agg(case when (x ->> 'number')::int = w.number then jsonb_set(x, '{clue}', to_jsonb(r.new_clue)) else x end order by o)
         from jsonb_array_elements(p.clues -> w.dir) with ordinality as t(x, o)), p.clues -> w.dir, '[]'))
      where p.id = w.puzzle_id and p.clues ? w.dir;
      n := n + 1;
    end loop;
    update puzzle_words set clue = r.new_clue, clue_difficulty = r.difficulty, rated_difficulty = r.difficulty
    where answer = r.answer and clue = r.old_clue;
    if n > 0 then
      insert into clue_adjustments (answer, clue, from_difficulty, to_difficulty, reason, new_clue)
      values (r.answer, r.old_clue, null, r.difficulty, 'admin_rewrite', r.new_clue);
    end if;
    delete from clue_flags where answer = r.answer and clue = r.old_clue;
    raise notice '% : % puzzle(s) now say "%"', r.answer, n, r.new_clue;
  end loop;
end $$;

select count(*) as flags_left from clue_flags;
