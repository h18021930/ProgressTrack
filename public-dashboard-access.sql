grant select on public.activities, public.presence_status to anon, authenticated;

drop policy if exists read_activities on public.activities;
create policy read_activities
on public.activities for select to anon, authenticated
using (true);

drop policy if exists read_presence on public.presence_status;
create policy read_presence
on public.presence_status for select to anon, authenticated
using (true);

drop policy if exists delete_activities on public.activities;
create policy delete_activities
on public.activities for delete to authenticated
using (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);
