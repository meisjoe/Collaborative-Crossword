-- Changing your password, email or display name always needs a 6-digit code
-- emailed to your current address. Verifying that code gives the session a
-- fresh "otp" sign-in (in the token's amr claim); these rules check for one
-- from the last 10 minutes. Display names can change once every 30 days and
-- don't have to be unique (people sign in with their email).

-- Did this session confirm a code from the account's email in the last 10 minutes?
create function identity_confirmed() returns boolean
language sql stable as $$
  select coalesce((
    select bool_or(a ->> 'method' = 'otp' and (a ->> 'timestamp')::bigint > extract(epoch from now()) - 600)
    from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
  ), false)
$$;

-- ---------------------------------------------------------------- password and email

-- The sign-in service changes passwords and emails itself, so the app asks for
-- a short permission first, right after the code is confirmed. A change that
-- arrives without one is refused by the database.
create table account_change_permits (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('password', 'email')),
  expires_at timestamptz not null,
  primary key (user_id, kind)
);
alter table account_change_permits enable row level security; -- no policies

create function allow_account_change(what text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if what not in ('password', 'email') then raise exception 'bad_kind'; end if;
  if not identity_confirmed() then raise exception 'confirm_email_first'; end if;
  insert into account_change_permits as p (user_id, kind, expires_at) values (auth.uid(), what, now() + interval '10 minutes')
  on conflict (user_id, kind) do update set expires_at = excluded.expires_at;
end $$;

create function use_permit(u uuid, k text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from account_change_permits where user_id = u and kind = k and expires_at > now();
  return found;
end $$;

-- Guards on the sign-in service's user table. New accounts (inserts) aren't
-- checked. To change someone's email or password by hand (e.g. for support),
-- run `set local app.trusted_account_change = 'on'` first in the same transaction.
create function guard_account_changes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.trusted_account_change', true), '') = 'on' then
    return new;
  end if;
  if new.encrypted_password is distinct from old.encrypted_password and old.encrypted_password is not null and old.encrypted_password <> '' then
    if not use_permit(new.id, 'password') then raise exception 'confirm_email_first'; end if;
  end if;
  -- An email change starts when a new address is put on hold for confirming.
  if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
    if not use_permit(new.id, 'email') then raise exception 'confirm_email_first'; end if;
  end if;
  return new;
end $$;
create trigger guard_account_changes before update on auth.users for each row execute function guard_account_changes();

-- ---------------------------------------------------------------- display name

alter table profiles add column name_changed_at timestamptz;
insert into app_config (key, value) values ('name_change_days', '30');

-- Only change_display_name() may change a name after sign-up.
create function guard_display_name() returns trigger
language plpgsql as $$
begin
  if new.display_name is distinct from old.display_name
     and coalesce(current_setting('app.name_change', true), '') <> 'on'
     and current_user in ('authenticated', 'anon') then
    raise exception 'use_change_display_name';
  end if;
  return new;
end $$;
create trigger guard_display_name before update on profiles for each row execute function guard_display_name();

create function next_name_change(u uuid default auth.uid()) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when name_changed_at is null then null
    else name_changed_at + make_interval(days => config_int('name_change_days')) end
  from profiles where id = u
$$;

create function change_display_name(new_name text) returns profiles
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
  if not identity_confirmed() then raise exception 'confirm_email_first'; end if;
  perform set_config('app.name_change', 'on', true);
  update profiles set display_name = trim(new_name), name_changed_at = now() where id = me returning * into p;
  return p;
end $$;

-- Can I change my name now, and if not, when?
create function my_name_change_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'next_change_at', case when next_name_change() > now() then next_name_change() end,
    'every_days', config_int('name_change_days')
  )
$$;

revoke execute on function use_permit(uuid, text), guard_account_changes(), next_name_change(uuid) from public, anon, authenticated;
grant execute on function identity_confirmed(), allow_account_change(text), change_display_name(text), my_name_change_info() to authenticated;
