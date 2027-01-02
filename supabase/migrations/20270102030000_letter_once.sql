-- Letter Set: each tile can be used only once per word (was: letters could
-- repeat), and puzzles have 8 tiles (was 7) so there are more words to find.
-- letter_submit checks words against the tiles that way; the puzzles are
-- replaced in the next migration with answer lists built the same way.

alter table letter_puzzles drop constraint letter_puzzles_letters_check;
alter table letter_puzzles add constraint letter_puzzles_letters_check check (letters ~ '^[A-Z]{7,9}$');

-- True if w can be spelled with these tiles, each used at most once.
create function letter_from_tiles(w text, letters text) returns boolean
language sql immutable as $$
  select w ~ ('^[' || letters || ']+$')
     and not exists (
       select 1 from regexp_split_to_table(w, '') c
       group by c
       having count(*) > length(letters) - length(replace(letters, c, '')))
$$;
revoke execute on function letter_from_tiles(text, text) from public, anon, authenticated;

create or replace function letter_submit(gm uuid, w text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  g letter_games;
  p letter_puzzles;
  a letter_answers;
  wd text := upper(trim(w));
  is_bonus boolean;
  pts int;
  prior letter_finds;
begin
  if not can_play_letters(gm, me) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm for update;
  if g.completed_at is not null then return jsonb_build_object('result', 'finished', 'word', wd); end if;
  select * into p from letter_puzzles where id = g.puzzle_id;
  if length(wd) < 4 then return jsonb_build_object('result', 'too_short', 'word', wd); end if;
  if not letter_from_tiles(wd, p.letters) then return jsonb_build_object('result', 'bad_letters', 'word', wd); end if;
  select * into a from letter_answers where puzzle_id = p.id;
  if wd = any (a.words) then is_bonus := false;
  elsif wd = any (a.bonus) then is_bonus := true;
  else return jsonb_build_object('result', 'not_a_word', 'word', wd);
  end if;
  select * into prior from letter_finds f where f.game_id = gm and f.word = wd;
  if found then
    return jsonb_build_object('result', 'already', 'word', wd, 'by', prior.user_id, 'points', prior.points);
  end if;
  pts := letter_points(wd, p.letters);
  insert into letter_finds (game_id, word, user_id, points, bonus) values (gm, wd, me, pts, is_bonus);
  if not is_bonus and (select count(*) from letter_finds where game_id = gm and not bonus) >= p.total_words then
    update letter_games set completed_at = now() where id = gm;
  end if;
  return jsonb_build_object('result', case when is_bonus then 'bonus' else 'found' end, 'word', wd, 'points', pts, 'by', me);
end $$;
