-- User profiles for Splitwise-style phone & email matching (free tier, no SMS billing)
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  email text,
  phone_digits text,
  dietary_tag text not null default 'veg' check (dietary_tag in ('veg', 'non-veg')),
  upi_id text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_phone_digits on public.profiles (phone_digits) where phone_digits is not null and phone_digits <> '';
create index if not exists idx_profiles_email_lower on public.profiles (lower(email)) where email is not null and email <> '';

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.room_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  invited_by uuid references auth.users (id) on delete set null,
  invitee_name text,
  invitee_phone_digits text,
  invitee_email text,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  accepted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_room_invites_room on public.room_invites (room_id);
create index if not exists idx_room_invites_invited_by on public.room_invites (invited_by);
create index if not exists idx_room_invites_accepted_by on public.room_invites (accepted_by);
create index if not exists idx_room_invites_phone on public.room_invites (invitee_phone_digits) where invitee_phone_digits is not null and invitee_phone_digits <> '';
create index if not exists idx_room_invites_email on public.room_invites (lower(invitee_email)) where invitee_email is not null and invitee_email <> '';

alter table public.room_invites enable row level security;

drop policy if exists "room_invites_select_member" on public.room_invites;
create policy "room_invites_select_member"
  on public.room_invites for select
  to authenticated
  using (public.is_room_member(room_id));

drop policy if exists "room_invites_insert_member" on public.room_invites;
create policy "room_invites_insert_member"
  on public.room_invites for insert
  to authenticated
  with check (public.is_room_member(room_id) and invited_by = (select auth.uid()));

drop policy if exists "room_invites_delete_member" on public.room_invites;
create policy "room_invites_delete_member"
  on public.room_invites for delete
  to authenticated
  using (public.is_room_member(room_id));

create or replace function public.preview_room_by_code(p_code text)
returns table (name text, invite_code text, member_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    r.name,
    r.invite_code,
    (select count(*) from public.room_members rm where rm.room_id = r.id) as member_count
  from public.rooms r
  where upper(r.invite_code) = upper(trim(p_code))
  limit 1;
$$;

revoke all on function public.preview_room_by_code(text) from public;
grant execute on function public.preview_room_by_code(text) to anon, authenticated;

create or replace function public.get_my_rooms()
returns table (id uuid, invite_code text, name text, member_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    r.id,
    r.invite_code,
    r.name,
    (select count(*) from public.room_members rm2 where rm2.room_id = r.id) as member_count
  from public.room_members rm
  join public.rooms r on r.id = rm.room_id
  where rm.user_id = (select auth.uid())
  order by rm.joined_at desc;
$$;

revoke all on function public.get_my_rooms() from public, anon;
grant execute on function public.get_my_rooms() to authenticated;

create or replace function public.get_my_pending_invites()
returns table (
  invite_id uuid,
  room_id uuid,
  room_name text,
  invite_code text,
  inviter_name text,
  matched_by text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text := '';
begin
  if v_uid is null then
    return;
  end if;

  select coalesce(p.phone_digits, '') into v_phone
  from public.profiles p
  where p.user_id = v_uid;

  return query
  select distinct on (r.id)
    ri.id as invite_id,
    r.id as room_id,
    r.name as room_name,
    r.invite_code,
    coalesce(inv.display_name, 'Your friend') as inviter_name,
    case
      when v_email <> '' and ri.invitee_email is not null and lower(ri.invitee_email) = v_email then 'email'
      else 'phone'
    end as matched_by
  from public.room_invites ri
  join public.rooms r on r.id = ri.room_id
  left join public.profiles inv on inv.user_id = ri.invited_by
  where ri.status = 'pending'
    and not exists (
      select 1 from public.room_members rm
      where rm.room_id = r.id and rm.user_id = v_uid
    )
    and (
      (v_email <> '' and ri.invitee_email is not null and lower(ri.invitee_email) = v_email)
      or
      (char_length(v_phone) >= 7 and ri.invitee_phone_digits is not null and ri.invitee_phone_digits = v_phone)
    )
  order by r.id, ri.created_at desc;
end;
$$;

revoke all on function public.get_my_pending_invites() from public, anon;
grant execute on function public.get_my_pending_invites() to authenticated;

create or replace function public.accept_room_invite(p_invite_id uuid, p_display_name text)
returns table (id uuid, invite_code text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text := '';
  v_inv public.room_invites%rowtype;
  v_room public.rooms%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(p.phone_digits, '') into v_phone
  from public.profiles p
  where p.user_id = v_uid;

  select * into v_inv
  from public.room_invites ri
  where ri.id = p_invite_id
    and ri.status = 'pending'
    and (
      (v_email <> '' and ri.invitee_email is not null and lower(ri.invitee_email) = v_email)
      or
      (char_length(v_phone) >= 7 and ri.invitee_phone_digits is not null and ri.invitee_phone_digits = v_phone)
    )
  limit 1;

  if not found then
    raise exception 'Invite not found or no longer valid';
  end if;

  select * into v_room
  from public.rooms r
  where r.id = v_inv.room_id;

  insert into public.room_members (room_id, user_id, display_name, role)
  values (
    v_room.id,
    v_uid,
    left(coalesce(nullif(trim(p_display_name), ''), 'Member'), 60),
    'member'
  )
  on conflict (room_id, user_id) do update
    set display_name = excluded.display_name;

  update public.room_invites
    set status = 'accepted', accepted_by = v_uid
    where public.room_invites.id = v_inv.id;

  return query select v_room.id, v_room.invite_code, v_room.name;
end;
$$;

revoke all on function public.accept_room_invite(uuid, text) from public, anon;
grant execute on function public.accept_room_invite(uuid, text) to authenticated;
