-- When a group (or solo player) has seen every puzzle at a size and level,
-- they can ask for a new one. Requests go in this queue; the puzzle worker
-- (scripts/puzzle-worker.mjs) makes the puzzle and adds it to the library.

insert into app_config (key, value) values ('puzzle_requests_per_day', '10');

create table puzzle_requests (
  id bigint generated always as identity primary key,
  requested_by uuid not null references profiles on delete cascade,
  group_id uuid references groups on delete cascade, -- null = solo
  size int not null check (size in (5, 7, 9, 11, 13, 15)),
  level text not null check (level in ('easy', 'medium', 'hard')),
  status text not null default 'pending' check (status in ('pending', 'working', 'done', 'failed')),
  puzzle_id uuid references puzzles on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on puzzle_requests (status, created_at);
alter table puzzle_requests enable row level security;
create policy "see requests for me or my groups" on puzzle_requests for select to authenticated
  using (requested_by = auth.uid() or (group_id is not null and is_member(group_id)));
alter publication supabase_realtime add table puzzle_requests;

-- Ask for a new puzzle. Joins an existing open request for the same group (or
-- you, solo), size and level rather than making a second one.
create function request_puzzle(g uuid default null, want_size int default 15, want_level text default 'medium')
returns puzzle_requests
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r puzzle_requests;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  select * into r from puzzle_requests
  where status in ('pending', 'working') and size = want_size and level = want_level
    and (case when g is null then group_id is null and requested_by = me else group_id = g end)
  limit 1;
  if found then return r; end if;
  if (select count(*) from puzzle_requests where requested_by = me and created_at > now() - interval '1 day')
     >= config_int('puzzle_requests_per_day') then
    raise exception 'too_many_puzzle_requests';
  end if;
  insert into puzzle_requests (requested_by, group_id, size, level)
  values (me, g, want_size, want_level) returning * into r;
  return r;
end $$;

-- Open requests for what you're looking at (to show "Making your puzzle...").
create function my_open_puzzle_requests(g uuid default null, want_size int default 15)
returns setof puzzle_requests
language sql stable security definer set search_path = public as $$
  select * from puzzle_requests
  where status in ('pending', 'working') and size = want_size
    and (case when g is null then group_id is null and requested_by = auth.uid() else group_id = g and is_member(g) end)
$$;

-- For the worker (service role only): take the oldest waiting request.
create function claim_puzzle_request() returns puzzle_requests
language plpgsql security definer set search_path = public as $$
declare r puzzle_requests;
begin
  -- Requests stuck "working" for 15 minutes (a worker crashed) go back in line.
  update puzzle_requests set status = 'pending', updated_at = now()
  where status = 'working' and updated_at < now() - interval '15 minutes';
  update puzzle_requests set status = 'working', updated_at = now()
  where id = (select id from puzzle_requests where status = 'pending' order by created_at for update skip locked limit 1)
  returning * into r;
  return r;
end $$;

create function finish_puzzle_request(req bigint, made uuid, err text default null) returns void
language sql security definer set search_path = public as $$
  update puzzle_requests
  set status = case when err is null then 'done' else 'failed' end, puzzle_id = made, error = err, updated_at = now()
  where id = req
$$;

revoke execute on function claim_puzzle_request(), finish_puzzle_request(bigint, uuid, text) from public, anon, authenticated;
grant execute on function claim_puzzle_request(), finish_puzzle_request(bigint, uuid, text) to service_role;
grant execute on function request_puzzle(uuid, int, text), my_open_puzzle_requests(uuid, int) to authenticated;
