-- Letter Set answer fixes, made in place so games in progress carry on:
-- * Words with an apostrophe count, typed without it (YOURE for you're,
--   DONT, ISNT, THATS, MENS...): added wherever a puzzle's tiles spell them.
-- * Odd forms that slipped in (OLDS, METS, LEDS...) move to bonus words.
-- Finds are re-marked to match, totals recomputed, and a game that now has
-- every required word found is finished.
do $$
declare
  contr text[] := array['YOURE','THEYRE','DONT','DOESNT','DIDNT','ISNT','ARENT','WASNT','WERENT','HASNT','HAVENT','HADNT','WONT','CANT','COULDNT','WOULDNT','MUSTNT','NEEDNT','SHANT','YOUVE','THEYVE','YOULL','THEYLL','ITLL','SHES','HERES','THATS','WHATS','THERES','WHERES','WHOS','HOWS','LETS','YOUD','THEYD','MENS','WOMENS','OCLOCK']::text[];
  junk text[] := array['LEDS','METS','MUDS','OLDS','LOGICS','BORINGS','SUBPART','LANDERS']::text[];
  r record;
  nw text[];
  nb text[];
begin
  for r in select a.puzzle_id, a.words, a.bonus, p.letters from letter_answers a join letter_puzzles p on p.id = a.puzzle_id loop
    nw := array(select x from unnest(r.words) x where x <> all (junk)
                union select c from unnest(contr) c where letter_from_tiles(c, r.letters)
                order by 1);
    nb := array(select x from unnest(r.bonus) x where x <> all (contr)
                union select x from unnest(r.words) x where x = any (junk)
                order by 1);
    if nw is distinct from r.words or nb is distinct from r.bonus then
      update letter_answers set words = nw, bonus = nb where puzzle_id = r.puzzle_id;
      update letter_puzzles set
        total_words = cardinality(nw),
        total_points = (select sum(letter_points(x, r.letters)) from unnest(nw) x),
        counts = (select jsonb_object_agg(l, n) from (select length(x)::text l, count(*) n from unnest(nw) x group by 1) s)
      where id = r.puzzle_id;
    end if;
  end loop;
end $$;

update letter_finds f set bonus = not (f.word = any (a.words))
from letter_games g join letter_answers a on a.puzzle_id = g.puzzle_id
where f.game_id = g.id and f.bonus is distinct from not (f.word = any (a.words));

update letter_games g set completed_at = now()
where completed_at is null
  and (select count(*) from letter_finds f where f.game_id = g.id and not f.bonus)
      >= (select total_words from letter_puzzles p where p.id = g.puzzle_id);
