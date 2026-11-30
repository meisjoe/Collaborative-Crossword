-- Admins can change someone's display name (say, one that isn't family
-- friendly). It doesn't use up the person's own once-a-month name change, and
-- it's kept in the account's admin history with the old and new names.
create function admin_rename_user(u uuid, new_name text) returns profiles
language plpgsql security definer set search_path = public as $$
declare
  old text;
  nn text := trim(coalesce(new_name, ''));
  p profiles;
begin
  perform require_admin();
  select display_name into old from profiles where id = u;
  if old is null then raise exception 'not_found'; end if;
  if char_length(nn) not between 1 and 40 then raise exception 'bad_name_length'; end if;
  if nn = old then raise exception 'same_name'; end if;
  perform set_config('app.name_change', 'on', true);
  update profiles set display_name = nn where id = u returning * into p; -- links are still refused (profiles_no_links)
  perform log_admin_action(u, 'rename', jsonb_build_object('from', old, 'to', nn));
  return p;
end $$;
revoke execute on function admin_rename_user(uuid, text) from public, anon;
grant execute on function admin_rename_user(uuid, text) to authenticated;

-- Changing your own name no longer needs an emailed code (email and password
-- changes still do). The once-every-N-days limit, when set, still applies.
create or replace function change_display_name(new_name text) returns profiles
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  nxt timestamptz := next_name_change(me);
  p profiles;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if char_length(trim(coalesce(new_name, ''))) not between 1 and 40 then raise exception 'bad_name_length'; end if;
  if trim(new_name) = (select display_name from profiles where id = me) then raise exception 'same_name'; end if;
  if nxt is not null and nxt > now() then raise exception 'name_change_too_soon'; end if;
  perform set_config('app.name_change', 'on', true);
  update profiles set display_name = trim(new_name), name_changed_at = now() where id = me returning * into p;
  return p;
end $$;
