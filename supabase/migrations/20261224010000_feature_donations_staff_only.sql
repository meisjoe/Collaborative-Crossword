-- Donation amounts are for staff only (moderators and admins). Players still
-- see the list ranked by support, but not the money behind it.
drop function feature_requests_list();
create function feature_requests_list() returns table (
  id bigint, title text, details text, status text, staff_note text, created_at timestamptz,
  votes bigint, i_voted boolean, mine boolean)
language sql stable security definer set search_path = public as $$
  select f.id, f.title, f.details, f.status, f.staff_note, f.created_at,
    (select count(*) from feature_votes v where v.request_id = f.id),
    exists (select 1 from feature_votes v where v.request_id = f.id and v.user_id = auth.uid()),
    f.created_by is not distinct from auth.uid() and auth.uid() is not null
  from feature_requests f
  where not f.hidden and (f.status <> 'review' or (auth.uid() is not null and f.created_by = auth.uid()))
  order by coalesce((select sum(d.amount_cents) from feature_donations d where d.request_id = f.id and d.refunded_at is null), 0) desc,
    7 desc, f.created_at desc;
$$;
revoke execute on function feature_requests_list() from public, anon;
grant execute on function feature_requests_list() to authenticated;
