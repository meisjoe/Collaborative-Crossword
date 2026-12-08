-- Staff roles below admin.
--   clue_editor: flag clues for a rewrite and rewrite them (the Clues page,
--                and the flag on a puzzle's clue bar).
--   moderator:   everything a clue editor can do, plus looking up accounts,
--                giving free access and credits, banning and unbanning, and
--                changing display names. Not on other staff at their own level
--                or above, and not on themselves.
--   admin:       everything (support inbox, excluded words, stats, two-factor
--                resets, and choosing who's a clue editor or moderator).
-- Staff tools need two-factor on, as admin tools always have. Admins are still
-- only made from the command line (scripts/make-admin.mjs); an admin can make
-- or unmake clue editors and moderators in the app.

alter table admins add column role text not null default 'admin'
  check (role in ('admin', 'moderator', 'clue_editor'));

-- "Admin" keeps meaning a full admin everywhere it's already checked (support
-- conversations' row rules, "admins can't be banned", the admin badge).
create or replace function is_admin(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = u and role = 'admin')
$$;

create function staff_role(u uuid default auth.uid()) returns text
language sql stable security definer set search_path = public as $$
  select role from admins where user_id = u
$$;

-- 3 admin, 2 moderator, 1 clue editor, 0 everyone else.
create function staff_rank(u uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select case role when 'admin' then 3 when 'moderator' then 2 when 'clue_editor' then 1 end from admins where user_id = u), 0)
$$;

-- Like require_admin, for a minimum role (same errors, so the app's messages hold).
create function require_staff(min_rank int) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if staff_rank() < min_rank then raise exception 'not_admin'; end if;
  if not has_two_factor(auth.uid()) or not passed_two_factor() then raise exception 'admin_needs_two_factor'; end if;
end $$;

-- Moderators act on players, not on themselves or on staff at their level or above.
create function require_outranks(u uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare mine int := staff_rank();
begin
  if mine >= 3 then return; end if;
  if u = auth.uid() or staff_rank(u) >= mine then raise exception 'not_allowed_for_your_role'; end if;
end $$;

create function am_i_staff() returns text
language sql stable security definer set search_path = public as $$ select staff_role() $$;

create or replace function my_security_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'two_factor', has_two_factor(auth.uid()),
    'recovery_codes_left', (select count(*) from mfa_recovery_codes where user_id = auth.uid() and used_at is null),
    'is_admin', is_admin(),
    'staff_role', staff_role()
  )
$$;

-- Each admin tool, opened to the lowest role allowed to use it. The functions
-- are rewritten in place (their check line swapped), so their bodies and
-- grants stay exactly as they were.
do $$
declare
  clue_tools text[] := array['admin_flag_clue', 'admin_flagged_clues', 'admin_clue_review', 'admin_clue_changes', 'admin_keep_clue', 'admin_rewrite_clue'];
  look_up text[] := array['admin_users', 'admin_user_detail', 'admin_user_usage'];
  act_on text[] := array['admin_ban', 'admin_unban', 'admin_give_access', 'admin_end_access', 'admin_give_credits', 'admin_rename_user'];
  r record;
  d text;
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any(clue_tools || look_up || act_on)
  loop
    d := pg_get_functiondef(r.oid);
    if position('perform require_admin();' in d) = 0 then raise exception '% has no require_admin()', r.proname; end if;
    d := replace(d, 'perform require_admin();',
      case
        when r.proname = any(clue_tools) then 'perform require_staff(1);'
        when r.proname = any(look_up) then 'perform require_staff(2);'
        else 'perform require_staff(2); perform require_outranks(u);'
      end);
    if r.proname = 'admin_user_detail' then
      d := replace(d, '''is_admin'', is_admin(p.id),', '''is_admin'', is_admin(p.id), ''staff_role'', staff_role(p.id),');
    end if;
    if r.proname = 'admin_users' then
      -- One more column (the role), which needs the function made afresh.
      d := replace(d, 'is_admin boolean)', 'is_admin boolean, staff_role text)');
      d := replace(d, 'p.banned_at is not null, is_admin(p.id)', 'p.banned_at is not null, is_admin(p.id), staff_role(p.id)');
      execute 'drop function admin_users(text, text, text, int, int)';
    end if;
    execute d;
  end loop;
end $$;
revoke execute on function admin_users(text, text, text, int, int) from public, anon;
grant execute on function admin_users(text, text, text, int, int) to authenticated, service_role;

-- An admin makes someone a clue editor or moderator (or neither: null).
-- Admins themselves are only made and removed from the command line.
create function admin_set_staff_role(u uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
declare old text := staff_role(u);
begin
  perform require_staff(3);
  if not exists (select 1 from profiles where id = u) then raise exception 'no_such_account'; end if;
  if old = 'admin' then raise exception 'cannot_change_admin'; end if;
  if new_role is not null and new_role not in ('moderator', 'clue_editor') then raise exception 'bad_role'; end if;
  if new_role is not distinct from old then return; end if;
  if new_role is null then
    delete from admins where user_id = u;
  else
    insert into admins (user_id, role) values (u, new_role)
    on conflict (user_id) do update set role = excluded.role, added_at = now();
  end if;
  perform log_admin_action(u, 'staff_role', jsonb_build_object('from', old, 'to', new_role));
end $$;

revoke execute on function staff_role(uuid), staff_rank(uuid), require_staff(int), require_outranks(uuid) from public, anon, authenticated;
revoke execute on function am_i_staff(), admin_set_staff_role(uuid, text) from public, anon;
grant execute on function am_i_staff(), admin_set_staff_role(uuid, text) to authenticated;
grant execute on function staff_role(uuid), staff_rank(uuid), require_staff(int), require_outranks(uuid), am_i_staff(), admin_set_staff_role(uuid, text) to service_role;
