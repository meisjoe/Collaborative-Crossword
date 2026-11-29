-- Words left out while writing clue batches 101-140.
insert into excluded_words (word, reason) values
  ('SCREW', 'Not family-friendly'),
  ('ABUSED', 'Not family-friendly'),
  ('CULT', 'Not family-friendly'),
  ('HATRED', 'Not family-friendly'),
  ('MMHG', 'Not family-friendly'),
  ('MUSLIM', 'Not family-friendly'),
  ('FETUS', 'Not family-friendly'),
  ('GLANDS', 'Not family-friendly'),
  ('KILLER', 'Not family-friendly'),
  ('LESION', 'Not family-friendly'),
  ('ABUSES', 'Not family-friendly'),
  ('AUTISM', 'Not family-friendly'),
  ('DUMB', 'Not family-friendly'),
  ('ERECT', 'Not family-friendly'),
  ('MATING', 'Not family-friendly'),
  ('SCREWS', 'Not family-friendly'),
  ('HERPES', 'Not family-friendly')
on conflict (word) do nothing;
