-- Sign in with Apple and Google.

-- New accounts: a name from the sign-in (Google gives a full name; Apple only
-- sometimes), else the email's first part. Apple's hidden "relay" addresses
-- aren't a useful name, so those start as "Player".
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}');
  name text := coalesce(
    nullif(trim(meta ->> 'display_name'), ''),
    nullif(trim(meta ->> 'full_name'), ''),
    nullif(trim(meta ->> 'name'), ''),
    case when new.email not like '%@privaterelay.appleid.com' then nullif(split_part(new.email, '@', 1), '') end,
    'Player');
begin
  if contains_link(name) then name := 'Player'; end if;
  insert into profiles (id, display_name, friend_code)
  values (new.id, left(name, 40), new_code(8));
  return new;
end $$;

-- Apple shares the person's name only on their very first sign-in, in the app
-- rather than the sign-in token. A brand-new account (10 minutes) that hasn't
-- changed its name yet may set it once without an emailed code.
create function set_first_name(new_name text) returns profiles
language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if not found then raise exception 'not_signed_in'; end if;
  if p.created_at < now() - interval '10 minutes' or p.name_changed_at is not null then raise exception 'use_change_display_name'; end if;
  if char_length(trim(coalesce(new_name, ''))) not between 1 and 40 then raise exception 'bad_name_length'; end if;
  perform set_config('app.name_change', 'on', true);
  update profiles set display_name = trim(new_name), name_changed_at = now() where id = auth.uid() returning * into p;
  return p;
end $$;
grant execute on function set_first_name(text) to authenticated;

-- Setting a first password (accounts made with Apple or Google have none) needs
-- the same emailed-code permission as changing one, and is remembered.
alter table profiles add column password_set boolean not null default false;
create or replace function guard_account_changes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.trusted_account_change', true), '') = 'on' then
    return new;
  end if;
  if new.encrypted_password is distinct from old.encrypted_password and coalesce(new.encrypted_password, '') <> '' then
    if not use_permit(new.id, 'password') then raise exception 'confirm_email_first'; end if;
    update profiles set password_set = true where id = new.id;
  end if;
  if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
    if not use_permit(new.id, 'email') then raise exception 'confirm_email_first'; end if;
  end if;
  return new;
end $$;

-- Which ways can I sign in? Accounts made with Apple or Google have no email
-- login until they set a password (the app then says "Set a password").
create function my_sign_in_methods() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'has_password', exists (select 1 from auth.identities where user_id = auth.uid() and provider = 'email')
                    or coalesce((select password_set from profiles where id = auth.uid()), false),
    'providers', coalesce((select jsonb_agg(distinct provider) from auth.identities where user_id = auth.uid()), '[]')
  )
$$;
grant execute on function my_sign_in_methods() to authenticated;
