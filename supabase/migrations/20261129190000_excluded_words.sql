-- Words admins keep out of puzzles, edited in Admin > Excluded words. The
-- puzzle worker hands the list to the generator before each new puzzle, and
-- an admin can also hide existing puzzles that use a word as they add it.
-- (The generator's own adult-words list and blocklist still apply too.)

create table excluded_words (
  word text primary key check (word ~ '^[A-Z]{2,30}$'),
  reason text,
  added_by uuid references profiles on delete set null,
  added_at timestamptz not null default now()
);
alter table excluded_words enable row level security; -- no policies: admins use the functions, the worker uses the service key

-- The starting list (from generator/data/exclude.txt).
insert into excluded_words (word, reason) values
  ('KHZ', 'Obscure abbreviation'), ('MEV', 'Obscure abbreviation'), ('GAO', 'Obscure abbreviation'),
  ('CCC', 'Obscure abbreviation'), ('CPS', 'Obscure abbreviation'), ('DOD', 'Obscure abbreviation'),
  ('NAM', 'Obscure abbreviation'), ('MOL', 'Obscure abbreviation'), ('INST', 'Obscure abbreviation'),
  ('CIS', 'Obscure abbreviation'), ('HIV', 'Not family-friendly'), ('OBESE', 'Not family-friendly'),
  ('SMUT', 'Not family-friendly'), ('AROUSES', 'Not family-friendly'), ('PLO', 'Not family-friendly'),
  ('URINE', 'Not family-friendly'), ('RACISM', 'Not family-friendly'), ('SOT', 'Not family-friendly'),
  ('BUM', 'Not family-friendly'), ('LEPER', 'Not family-friendly')
on conflict do nothing;

-- The list, with how many puzzles players can still get that use each word.
create function admin_excluded_words(search text default '')
returns table (word text, reason text, added_by_name text, added_at timestamptz, live_puzzles bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query
  select e.word, e.reason, p.display_name, e.added_at,
    (select count(distinct w.puzzle_id) from puzzle_words w join puzzles z on z.id = w.puzzle_id where w.answer = e.word and z.published)
  from excluded_words e left join profiles p on p.id = e.added_by
  where e.word like '%' || upper(regexp_replace(coalesce(search, ''), '[^A-Za-z]', '', 'g')) || '%'
  order by e.added_at desc, e.word;
end $$;

-- How many live puzzles use a word (to show before excluding it).
create function admin_word_usage(the_word text) returns bigint
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return (select count(distinct w.puzzle_id) from puzzle_words w join puzzles z on z.id = w.puzzle_id
          where w.answer = upper(regexp_replace(the_word, '[^A-Za-z]', '', 'g')) and z.published);
end $$;

-- Exclude a word (spaces and punctuation are ignored: "ice cream" -> ICECREAM).
-- With hide_puzzles, puzzles using it are taken out of the library too (games
-- already started keep going); the worker makes replacements.
create function admin_exclude_word(the_word text, reason text default null, hide_puzzles boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  w text := upper(regexp_replace(coalesce(the_word, ''), '[^A-Za-z]', '', 'g'));
  hidden bigint := 0;
begin
  perform require_admin();
  if w !~ '^[A-Z]{2,30}$' then raise exception 'bad_word'; end if;
  insert into excluded_words (word, reason, added_by) values (w, nullif(trim(reason), ''), auth.uid())
  on conflict (word) do update set reason = coalesce(excluded.reason, excluded_words.reason);
  if hide_puzzles then
    with h as (
      update puzzles z set published = false
      where z.published and exists (select 1 from puzzle_words pw where pw.puzzle_id = z.id and pw.answer = w)
      returning 1
    ) select count(*) into hidden from h;
  end if;
  return hidden;
end $$;

create function admin_unexclude_word(the_word text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  delete from excluded_words where word = upper(the_word);
  if not found then raise exception 'not_excluded'; end if;
end $$;

grant execute on function admin_excluded_words(text), admin_word_usage(text), admin_exclude_word(text, text, boolean),
  admin_unexclude_word(text) to authenticated;
