-- Run once in Supabase SQL editor. Create both users in Authentication first.
create table public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check(role in ('owner','viewer'))
);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  category text not null check(category in ('Job application','Studying','Course','Work programme','Other application','Other work')),
  title text not null check(length(trim(title)) between 1 and 200),
  occurred_at timestamptz not null,
  minutes integer not null check(minutes between 0 and 10080),
  status text not null check(status in ('Completed','Submitted','In progress','Interview','Accepted','Rejected')),
  notes text not null default '' check(length(notes) <= 4000),
  created_at timestamptz not null default now()
);

create table public.presence_status (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  is_working boolean not null default false,
  mode text not null default 'Not working' check(length(mode) between 1 and 80),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((is_working and started_at is not null) or (not is_working))
);

alter table public.members enable row level security;
alter table public.activities enable row level security;
alter table public.presence_status enable row level security;

revoke all on public.members, public.activities, public.presence_status from anon, authenticated;

grant select on public.members to authenticated;
grant select, delete on public.activities to authenticated;
grant insert (owner_id, category, title, occurred_at, minutes, status, notes) on public.activities to authenticated;
grant select, insert, update on public.presence_status to authenticated;

create policy own_membership
on public.members for select to authenticated
using (id = auth.uid());

create policy read_activities
on public.activities for select to authenticated
using (
  exists (
    select 1 from public.members
    where id = auth.uid()
      and (role = 'viewer' or (role = 'owner' and activities.owner_id = auth.uid()))
  )
);

create policy insert_activities
on public.activities for insert to authenticated
with check (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

create policy delete_activities
on public.activities for delete to authenticated
using (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

create policy read_presence
on public.presence_status for select to authenticated
using (
  exists (select 1 from public.members where id = auth.uid())
);

create policy owner_insert_presence
on public.presence_status for insert to authenticated
with check (
  owner_id = auth.uid()
  and exists (select 1 from public.members where id = auth.uid() and role = 'owner')
);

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

alter publication supabase_realtime add table public.activities;
alter publication supabase_realtime add table public.presence_status;

-- Replace the example email addresses below, then run the statements separately.
-- insert into public.members(id, role) select id, 'owner' from auth.users where email = 'your-email@example.com';
-- insert into public.members(id, role) select id, 'viewer' from auth.users where email = 'dad-email@example.com';
