-- Unread chat: the last message each person has read in each group, so the
-- app can show unread counts (chat button, group cards, Groups tab) that stay
-- right across devices.

create table group_reads (
  user_id uuid not null references profiles on delete cascade,
  group_id uuid not null references groups on delete cascade,
  last_read_id bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, group_id)
);
alter table group_reads enable row level security;
create policy "see own reads" on group_reads for select to authenticated using (user_id = auth.uid());

-- Existing members start with everything read; so do people who join later
-- (the chat history from before they joined isn't "new" to them).
insert into group_reads (user_id, group_id, last_read_id)
select m.user_id, m.group_id, coalesce((select max(id) from messages x where x.group_id = m.group_id), 0)
from group_members m
on conflict do nothing;

create function start_reads_on_join() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into group_reads (user_id, group_id, last_read_id)
  values (new.user_id, new.group_id, coalesce((select max(id) from messages where group_id = new.group_id), 0))
  on conflict (user_id, group_id) do update set last_read_id = excluded.last_read_id, updated_at = now();
  return new;
end $$;
create trigger group_members_reads after insert on group_members
  for each row execute function start_reads_on_join();

-- Mark a group's chat read, up to a message (default: the latest).
create function mark_group_read(g uuid, upto bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare top bigint;
begin
  if not is_member(g, auth.uid()) then raise exception 'not_a_member'; end if;
  top := coalesce(upto, (select max(id) from messages where group_id = g), 0);
  insert into group_reads (user_id, group_id, last_read_id) values (auth.uid(), g, top)
  on conflict (user_id, group_id) do update
    set last_read_id = greatest(group_reads.last_read_id, excluded.last_read_id), updated_at = now();
end $$;

-- Unread messages (from others) in each of my groups.
create function my_unread() returns table (group_id uuid, unread int)
language sql stable security definer set search_path = public as $$
  select m.group_id, (
    select count(*) from messages x
    where x.group_id = m.group_id
      and x.id > coalesce((select r.last_read_id from group_reads r where r.user_id = auth.uid() and r.group_id = m.group_id), 0)
      and x.user_id is distinct from auth.uid()
  )::int
  from group_members m
  where m.user_id = auth.uid()
$$;

grant execute on function mark_group_read(uuid, bigint), my_unread() to authenticated;
