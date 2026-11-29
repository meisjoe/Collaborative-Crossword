-- Words left out while writing the clue bank (generator/data/exclude.txt), so
-- the admin list and the puzzle worker have them too.
insert into excluded_words (word, reason) values
  ('URINE', 'Not family-friendly'), ('RACISM', 'Sensitive topic'), ('SOT', 'Not family-friendly'),
  ('BUM', 'Not family-friendly'), ('LEPER', 'Hurtful'), ('AROUSED', 'Not family-friendly'),
  ('ISIS', 'Sensitive topic'), ('CIGARETTE', 'Not family-friendly'), ('SLAVE', 'Sensitive topic'),
  ('LABIAL', 'Not family-friendly'), ('VERAPAMIL', 'Too obscure'), ('ESTRONE', 'Too obscure'),
  ('URETHRAL', 'Not family-friendly'), ('GOY', 'Hurtful'), ('HAREM', 'Not family-friendly'),
  ('GAY', 'Hard to clue well')
on conflict (word) do nothing;
