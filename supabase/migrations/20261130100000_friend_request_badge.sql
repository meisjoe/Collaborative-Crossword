-- A badge for friend requests waiting for you: the app counts them and hears
-- about new ones live. You can see requests sent to you (only you).
create policy "requests to you" on friend_requests for select to authenticated using (to_user = auth.uid());
alter publication supabase_realtime add table friend_requests;
