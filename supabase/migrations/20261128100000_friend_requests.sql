-- Friend suggestions and requests. Suggestions only ever come from groups you
-- are in right now (never friends of friends), and you can only send a
-- request to someone you currently share a group with.

create table friend_requests (
  from_user uuid not null references profiles on delete cascade,
  to_user uuid not null references profiles on delete cascade,
  declined boolean not null default false, -- the sender is never told
  created_at timestamptz not null default now(),
  primary key (from_user, to_user),
  check (from_user <> to_user)
);
alter table friend_requests enable row level security; -- read through the functions below

create table suggestion_dismissals (
  user_id uuid not null references profiles on delete cascade,
  hidden_user uuid not null references profiles on delete cascade,
  primary key (user_id, hidden_user)
);
alter table suggestion_dismissals enable row level security;

create function share_a_group(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from group_members x join group_members y on y.group_id = x.group_id
    where x.user_id = a and y.user_id = b
  )
$$;

-- People in your current groups who aren't your friends yet.
create function friend_suggestions()
returns table (user_id uuid, display_name text, shared_groups text[], puzzles_together int, requested boolean)
language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as id),
  shared as (
    select y.user_id, array_agg(distinct g.name order by g.name) as groups, array_agg(distinct g.id) as group_ids
    from group_members x
    join group_members y on y.group_id = x.group_id and y.user_id <> x.user_id
    join groups g on g.id = x.group_id
    where x.user_id = (select id from me)
    group by y.user_id
  )
  select s.user_id, p.display_name, s.groups,
    (select count(distinct gm.id)::int from games gm
      where gm.group_id = any (s.group_ids)
        and exists (select 1 from game_cells c where c.game_id = gm.id and c.filled_by = (select id from me))
        and exists (select 1 from game_cells c where c.game_id = gm.id and c.filled_by = s.user_id)),
    exists (select 1 from friend_requests r where r.from_user = (select id from me) and r.to_user = s.user_id)
  from shared s join profiles p on p.id = s.user_id
  where not are_friends((select id from me), s.user_id)
    and not exists (select 1 from suggestion_dismissals d where d.user_id = (select id from me) and d.hidden_user = s.user_id)
    -- people who asked you appear under requests instead
    and not exists (select 1 from friend_requests r where r.from_user = s.user_id and r.to_user = (select id from me) and not r.declined)
  order by cardinality(s.groups) desc, 4 desc, p.display_name
$$;

-- Requests waiting for your answer.
create function incoming_friend_requests()
returns table (user_id uuid, display_name text, shared_groups text[], created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.from_user, p.display_name,
    coalesce((select array_agg(distinct g.name order by g.name) from group_members x
      join group_members y on y.group_id = x.group_id join groups g on g.id = x.group_id
      where x.user_id = auth.uid() and y.user_id = r.from_user), '{}'),
    r.created_at
  from friend_requests r join profiles p on p.id = r.from_user
  where r.to_user = auth.uid() and not r.declined
  order by r.created_at desc
$$;

create function send_friend_request(to_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if to_user = me then raise exception 'cannot_friend_self'; end if;
  if are_friends(me, to_user) then return 'already_friends'; end if;
  if not share_a_group(me, to_user) then raise exception 'no_shared_group'; end if;
  -- They already asked you: you're friends now.
  if exists (select 1 from friend_requests r where r.from_user = send_friend_request.to_user and r.to_user = me and not r.declined) then
    insert into friendships (user_a, user_b) values (least(me, to_user), greatest(me, to_user)) on conflict do nothing;
    delete from friend_requests r where (r.from_user = me and r.to_user = send_friend_request.to_user)
      or (r.from_user = send_friend_request.to_user and r.to_user = me);
    return 'friends';
  end if;
  insert into friend_requests (from_user, to_user) values (me, to_user) on conflict do nothing;
  return 'requested';
end $$;

create function respond_friend_request(from_user uuid, accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from friend_requests r where r.from_user = respond_friend_request.from_user and r.to_user = me and not r.declined) then
    raise exception 'no_such_request';
  end if;
  if accept then
    insert into friendships (user_a, user_b) values (least(me, from_user), greatest(me, from_user)) on conflict do nothing;
    delete from friend_requests r where (r.from_user = respond_friend_request.from_user and r.to_user = me)
      or (r.from_user = me and r.to_user = respond_friend_request.from_user);
  else
    -- Kept (marked declined) so it can't be sent again; the sender sees no change.
    update friend_requests r set declined = true where r.from_user = respond_friend_request.from_user and r.to_user = me;
  end if;
end $$;

create function cancel_friend_request(to_user uuid) returns void
language sql security definer set search_path = public as $$
  -- A declined request stays, so cancelling it can't be used to ask again.
  delete from friend_requests r where r.from_user = auth.uid() and r.to_user = cancel_friend_request.to_user and not r.declined
$$;

create function hide_suggestion(hidden uuid) returns void
language sql security definer set search_path = public as $$
  insert into suggestion_dismissals (user_id, hidden_user) values (auth.uid(), hidden) on conflict do nothing
$$;

-- Becoming friends through a friend link clears any requests between the two.
create function clear_requests_on_friendship() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from friend_requests r where (r.from_user = new.user_a and r.to_user = new.user_b) or (r.from_user = new.user_b and r.to_user = new.user_a);
  return new;
end $$;
create trigger friendships_clear_requests after insert on friendships for each row execute function clear_requests_on_friendship();

revoke execute on function share_a_group(uuid, uuid) from public, anon, authenticated;
grant execute on function friend_suggestions(), incoming_friend_requests(), send_friend_request(uuid),
  respond_friend_request(uuid, boolean), cancel_friend_request(uuid), hide_suggestion(uuid) to authenticated;
