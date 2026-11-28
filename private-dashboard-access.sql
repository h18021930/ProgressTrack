-- Run once on a project created with the earlier schema.
revoke all on public.members from anon;

revoke all on public.activities from anon;
grant select, delete on public.activities to authenticated;
grant insert (owner_id, category, title, occurred_at, minutes, status, notes)
  on public.activities to authenticated;

drop policy if exists read_activities on public.activities;
drop policy if exists public_read_activities on public.activities;
create policy read_activities
on public.activities for select to authenticated
using (
  exists (
    select 1 from public.members
    where id = auth.uid()
      and role in ('owner', 'viewer')
  )
);

create table if not exists public.shared_presence (
  id smallint primary key default 1 check(id = 1),
  is_working boolean not null default false,
  mode text not null default 'Not working' check(length(mode) between 1 and 80),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((is_working and started_at is not null) or (not is_working))
);

alter table public.shared_presence enable row level security;
revoke all on public.shared_presence from anon, authenticated;
grant select, insert, update on public.shared_presence to authenticated;

drop policy if exists read_shared_presence on public.shared_presence;
drop policy if exists public_read_shared_presence on public.shared_presence;
create policy read_shared_presence
on public.shared_presence for select to authenticated
using (
  exists (
    select 1 from public.members
    where id = auth.uid()
      and role in ('owner', 'viewer')
  )
);

drop policy if exists owner_insert_shared_presence on public.shared_presence;
create policy owner_insert_shared_presence
on public.shared_presence for insert to authenticated
with check (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

drop policy if exists owner_update_shared_presence on public.shared_presence;
create policy owner_update_shared_presence
on public.shared_presence for update to authenticated
using (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
)
with check (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

insert into public.shared_presence (id, is_working, mode, started_at, updated_at)
select 1, is_working, mode, started_at, updated_at
from public.presence_status
order by updated_at desc
limit 1
on conflict (id) do nothing;

revoke all on public.presence_status from anon, authenticated;
drop policy if exists read_presence on public.presence_status;
drop policy if exists owner_insert_presence on public.presence_status;
drop policy if exists owner_update_presence on public.presence_status;

drop policy if exists delete_activities on public.activities;
create policy delete_activities
on public.activities for delete to authenticated
using (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'shared_presence'
  ) then
    execute 'alter publication supabase_realtime add table public.shared_presence';
  end if;
end
$$;
