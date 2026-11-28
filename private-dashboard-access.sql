-- Run on an existing project to require sign-in for all dashboard data.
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

create table if not exists public.presence_status (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  is_working boolean not null default false,
  mode text not null default 'Not working' check(length(mode) between 1 and 80),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((is_working and started_at is not null) or (not is_working))
);

alter table public.presence_status enable row level security;
revoke all on public.presence_status from anon, authenticated;
grant select, insert, update on public.presence_status to authenticated;

drop policy if exists read_presence on public.presence_status;
drop policy if exists public_read_presence on public.presence_status;
create policy read_presence
on public.presence_status for select to authenticated
using (
  exists (
    select 1 from public.members
    where id = auth.uid()
      and role in ('owner', 'viewer')
  )
);

drop policy if exists owner_insert_presence on public.presence_status;
create policy owner_insert_presence
on public.presence_status for insert to authenticated
with check (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

drop policy if exists owner_update_presence on public.presence_status;
create policy owner_update_presence
on public.presence_status for update to authenticated
using (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
)
with check (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

drop policy if exists delete_activities on public.activities;
create policy delete_activities
on public.activities for delete to authenticated
using (
  exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

do $$
begin
  if to_regclass('public.shared_presence') is not null then
    execute 'revoke all on public.shared_presence from anon, authenticated';
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'presence_status'
  ) then
    execute 'alter publication supabase_realtime add table public.presence_status';
  end if;
end
$$;
