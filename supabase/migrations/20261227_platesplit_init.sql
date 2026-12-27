-- PlateSplit Supabase schema: real-time shared squad rooms, auth-scoped RLS,
-- private receipt-photo storage bucket, and push notification subscriptions.
-- Run this in Supabase Dashboard -> SQL Editor (or via supabase db push).

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique,
  name text not null check (char_length(name) between 1 and 80),
  default_currency text not null default 'INR',
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists idx_rooms_invite_code on public.rooms (invite_code);
create index if not exists idx_rooms_created_by on public.rooms (created_by);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists idx_room_members_user on public.room_members (user_id);

create table if not exists public.room_state (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  state_json jsonb not null default '{"version":1,"friends":[],"outings":[]}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_room_state_updated_by on public.room_state (updated_by);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_push_subs_room on public.push_subscriptions (room_id);
create index if not exists idx_push_subs_user on public.push_subscriptions (user_id);

-- Row Level Security
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_state enable row level security;
alter table public.push_subscriptions enable row level security;

-- Helper membership check (SECURITY DEFINER avoids recursive RLS on room_members)
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.room_members rm
    where rm.room_id = p_room_id
      and rm.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_room_member(uuid) from public, anon;
grant execute on function public.is_room_member(uuid) to authenticated;

-- Rooms policies
drop policy if exists "rooms_select_member_or_creator" on public.rooms;
create policy "rooms_select_member_or_creator"
  on public.rooms for select
  to authenticated
  using (created_by = (select auth.uid()) or public.is_room_member(id));

drop policy if exists "rooms_insert_authenticated" on public.rooms;
create policy "rooms_insert_authenticated"
  on public.rooms for insert
  to authenticated
  with check (created_by = (select auth.uid()));

drop policy if exists "rooms_update_owner" on public.rooms;
create policy "rooms_update_owner"
  on public.rooms for update
  to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- Room members policies
drop policy if exists "room_members_select_same_room" on public.room_members;
create policy "room_members_select_same_room"
  on public.room_members for select
  to authenticated
  using (public.is_room_member(room_id));

drop policy if exists "room_members_insert_self" on public.room_members;
create policy "room_members_insert_self"
  on public.room_members for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "room_members_delete_self" on public.room_members;
create policy "room_members_delete_self"
  on public.room_members for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Room state policies (shared read/write for members of that room)
drop policy if exists "room_state_select_member" on public.room_state;
create policy "room_state_select_member"
  on public.room_state for select
  to authenticated
  using (public.is_room_member(room_id));

drop policy if exists "room_state_insert_member" on public.room_state;
create policy "room_state_insert_member"
  on public.room_state for insert
  to authenticated
  with check (public.is_room_member(room_id));

drop policy if exists "room_state_update_member" on public.room_state;
create policy "room_state_update_member"
  on public.room_state for update
  to authenticated
  using (public.is_room_member(room_id))
  with check (public.is_room_member(room_id));

-- Push subscription policies
drop policy if exists "push_subs_manage_own" on public.push_subscriptions;
create policy "push_subs_manage_own"
  on public.push_subscriptions for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_room_member(room_id));

-- Secure invite-code join RPC (never exposes rooms table to arbitrary browsing)
create or replace function public.join_room_by_code(p_code text, p_display_name text)
returns table (id uuid, invite_code text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_room
  from public.rooms r
  where upper(r.invite_code) = upper(trim(p_code))
  limit 1;

  if not found then
    raise exception 'Invalid room invite code';
  end if;

  insert into public.room_members (room_id, user_id, display_name, role)
  values (
    v_room.id,
    v_uid,
    left(coalesce(nullif(trim(p_display_name), ''), 'Member'), 60),
    'member'
  )
  on conflict (room_id, user_id) do update
    set display_name = excluded.display_name;

  return query select v_room.id, v_room.invite_code, v_room.name;
end;
$$;

revoke all on function public.join_room_by_code(text, text) from public, anon;
grant execute on function public.join_room_by_code(text, text) to authenticated;

-- Enable Postgres Realtime on room_state so every member updates live
do $$
begin
  alter publication supabase_realtime add table public.room_state;
exception when duplicate_object then
  null;
end $$;

-- Private Storage bucket for shared receipt photos (<room_id>/<outing_id>.jpg)
insert into storage.buckets (id, name, public)
values ('receipt-photos', 'receipt-photos', false)
on conflict (id) do nothing;

drop policy if exists "receipt_photos_read_member" on storage.objects;
create policy "receipt_photos_read_member"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'receipt-photos'
    and public.is_room_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "receipt_photos_write_member" on storage.objects;
create policy "receipt_photos_write_member"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'receipt-photos'
    and public.is_room_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "receipt_photos_update_member" on storage.objects;
create policy "receipt_photos_update_member"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'receipt-photos'
    and public.is_room_member(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'receipt-photos'
    and public.is_room_member(((storage.foldername(name))[1])::uuid)
  );
