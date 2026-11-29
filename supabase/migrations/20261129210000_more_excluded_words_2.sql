-- More words left out while writing the clue bank (generator/data/exclude.txt).
insert into excluded_words (word, reason) values
  ('SHARIA', 'Sensitive topic'), ('ARABS', 'Sensitive topic'), ('ASIANS', 'Sensitive topic'),
  ('TAMILS', 'Sensitive topic'), ('HMONG', 'Sensitive topic'), ('REICH', 'Sensitive topic'),
  ('SATAN', 'Not family-friendly'), ('BUTT', 'Not family-friendly'), ('KILLED', 'Not family-friendly'),
  ('NICOTINE', 'Not family-friendly'), ('LEPROSY', 'Hurtful'), ('MENOPAUSAL', 'Not family-friendly'),
  ('PUS', 'Not family-friendly'), ('MOONON', 'Not a real entry')
on conflict (word) do nothing;
