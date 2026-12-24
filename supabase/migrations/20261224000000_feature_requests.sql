-- Feature requests: players suggest features and back the ones they want.
--
--   review       just suggested; only its author and staff see it until a
--                moderator or admin approves it (keeps the public list family
--                friendly).
--   open         on the public list, collecting votes.
--   planned / in_progress / done
--                staff progress, shown on the list.
--   declined     shown under "Done and declined" with the staff note.
--
-- The list is ranked by money donated toward a request, then by votes.
-- Donations come later (in-app purchase / Stripe); feature_donations is the
-- table their webhook will write to. Nothing in the app writes to it yet.

create table feature_requests (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 4 and 80),
  details text check (char_length(details) <= 500),
  created_by uuid references profiles on delete set null,
  created_at timestamptz not null default now(),
  status text not null default 'review' check (status in ('review', 'open', 'planned', 'in_progress', 'done', 'declined')),
  hidden boolean not null default false,
  merged_into bigint references feature_requests on delete set null,
  staff_note text check (char_length(staff_note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles on delete set null
);
create index feature_requests_status on feature_requests (status) where not hidden;
create index feature_requests_by on feature_requests (created_by, created_at);

create table feature_votes (
  request_id bigint not null references feature_requests on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  voted_at timestamptz not null default now(),
  primary key (request_id, user_id)
);
create index feature_votes_user on feature_votes (user_id);

create table feature_donations (
  id bigint generated always as identity primary key,
  request_id bigint references feature_requests on delete set null,
  user_id uuid references profiles on delete set null,
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'usd',
  provider text not null check (provider in ('app_store', 'google_play', 'stripe', 'manual')),
  provider_ref text,
  created_at timestamptz not null default now(),
  refunded_at timestamptz,
  unique (provider, provider_ref)
);
create index feature_donations_request on feature_donations (request_id) where refunded_at is null;

alter table feature_requests enable row level security;
alter table feature_votes enable row level security;
alter table feature_donations enable row level security;
-- No direct access: everything goes through the functions below.

-- Suggest a feature. You back your own suggestion automatically. Five a day.
create function submit_feature_request(the_title text, the_details text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  t text := btrim(regexp_replace(coalesce(the_title, ''), '\s+', ' ', 'g'));
  d text := nullif(btrim(the_details), '');
  new_id bigint;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = auth.uid() and banned_at is not null) then raise exception 'not_allowed'; end if;
  if char_length(t) < 4 then raise exception 'title_too_short'; end if;
  if char_length(t) > 80 then raise exception 'title_too_long'; end if;
  if char_length(d) > 500 then raise exception 'details_too_long'; end if;
  if contains_link(t) or contains_link(d) then raise exception 'links_not_allowed'; end if;
  if (select count(*) from feature_requests where created_by = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_requests';
  end if;
  insert into feature_requests (title, details, created_by) values (t, d, auth.uid()) returning id into new_id;
  insert into feature_votes (request_id, user_id) values (new_id, auth.uid());
  return new_id;
end $$;

-- Back a request (or take your vote back). Only on requests that are on the
-- public list and still being considered.
create function vote_feature_request(r bigint, want boolean default true) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  fr feature_requests;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into fr from feature_requests where id = r;
  if fr.id is null or fr.hidden or (fr.status = 'review' and fr.created_by is distinct from auth.uid()) then raise exception 'not_found'; end if;
  if fr.status in ('done', 'declined', 'review') then raise exception 'voting_closed'; end if;
  if want then
    insert into feature_votes (request_id, user_id) values (r, auth.uid()) on conflict do nothing;
  else
    delete from feature_votes where request_id = r and user_id = auth.uid();
  end if;
  return (select count(*) from feature_votes where request_id = r);
end $$;

-- The list everyone sees: public requests plus your own ones waiting for
-- review. Ranked by donations, then votes, then newest.
create function feature_requests_list() returns table (
  id bigint, title text, details text, status text, staff_note text, created_at timestamptz,
  votes bigint, donated_cents bigint, donors bigint, i_voted boolean, mine boolean)
language sql stable security definer set search_path = public as $$
  select f.id, f.title, f.details, f.status, f.staff_note, f.created_at,
    (select count(*) from feature_votes v where v.request_id = f.id),
    coalesce((select sum(d.amount_cents) from feature_donations d where d.request_id = f.id and d.refunded_at is null), 0)::bigint,
    (select count(distinct d.user_id) from feature_donations d where d.request_id = f.id and d.refunded_at is null),
    exists (select 1 from feature_votes v where v.request_id = f.id and v.user_id = auth.uid()),
    f.created_by is not distinct from auth.uid() and auth.uid() is not null
  from feature_requests f
  where not f.hidden and (f.status <> 'review' or (auth.uid() is not null and f.created_by = auth.uid()))
  order by 8 desc, 7 desc, f.created_at desc;
$$;

-- Staff list: everything, including hidden and merged requests, with who
-- suggested it. Moderators and admins.
create function admin_feature_requests() returns table (
  id bigint, title text, details text, status text, staff_note text, hidden boolean, merged_into bigint,
  created_at timestamptz, created_by uuid, author_name text, votes bigint, donated_cents bigint, donors bigint,
  updated_at timestamptz, updated_by_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_staff(2);
  return query
  select f.id, f.title, f.details, f.status, f.staff_note, f.hidden, f.merged_into, f.created_at, f.created_by,
    (select p.display_name from profiles p where p.id = f.created_by),
    (select count(*) from feature_votes v where v.request_id = f.id),
    coalesce((select sum(d.amount_cents) from feature_donations d where d.request_id = f.id and d.refunded_at is null), 0)::bigint,
    (select count(distinct d.user_id) from feature_donations d where d.request_id = f.id and d.refunded_at is null),
    f.updated_at,
    (select p.display_name from profiles p where p.id = f.updated_by)
  from feature_requests f
  order by (f.status = 'review' and not f.hidden) desc, f.hidden, 12 desc, 11 desc, f.created_at desc;
end $$;

create function admin_open_feature_reviews() returns bigint
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_staff(2);
  return (select count(*) from feature_requests where status = 'review' and not hidden);
end $$;

-- Edit wording, move it along, add a note players see, or hide it.
create function admin_update_feature_request(r bigint, the_title text, the_details text, the_status text, the_note text, is_hidden boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t text := btrim(regexp_replace(coalesce(the_title, ''), '\s+', ' ', 'g'));
begin
  perform require_staff(2);
  if not exists (select 1 from feature_requests where id = r) then raise exception 'not_found'; end if;
  if char_length(t) < 4 then raise exception 'title_too_short'; end if;
  update feature_requests set
    title = t,
    details = nullif(btrim(the_details), ''),
    status = the_status,
    staff_note = nullif(btrim(the_note), ''),
    hidden = coalesce(is_hidden, false),
    updated_at = now(),
    updated_by = auth.uid()
  where id = r;
end $$;

-- Fold a duplicate into another request: votes and donations move over and
-- the duplicate is hidden.
create function admin_merge_feature_request(dup bigint, keep bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff(2);
  if dup = keep then raise exception 'same_request'; end if;
  if not exists (select 1 from feature_requests where id = dup) or not exists (select 1 from feature_requests where id = keep and not hidden) then
    raise exception 'not_found';
  end if;
  insert into feature_votes (request_id, user_id, voted_at)
    select keep, v.user_id, v.voted_at from feature_votes v where v.request_id = dup
    on conflict do nothing;
  delete from feature_votes where request_id = dup;
  update feature_donations set request_id = keep where request_id = dup;
  update feature_requests set hidden = true, merged_into = keep, updated_at = now(), updated_by = auth.uid() where id = dup;
  update feature_requests set status = 'open', updated_at = now(), updated_by = auth.uid() where id = keep and status = 'review';
end $$;

revoke all on table feature_requests, feature_votes, feature_donations from public, anon, authenticated;
revoke execute on function submit_feature_request(text, text), vote_feature_request(bigint, boolean), feature_requests_list(),
  admin_feature_requests(), admin_open_feature_reviews(), admin_update_feature_request(bigint, text, text, text, text, boolean),
  admin_merge_feature_request(bigint, bigint) from public, anon;
grant execute on function submit_feature_request(text, text), vote_feature_request(bigint, boolean), feature_requests_list(),
  admin_feature_requests(), admin_open_feature_reviews(), admin_update_feature_request(bigint, text, text, text, text, boolean),
  admin_merge_feature_request(bigint, bigint) to authenticated;
grant all on table feature_requests, feature_votes, feature_donations to service_role;
