-- Security hardening: eliminate unverified phone-number invite claiming & block anon probing.
-- Only verified (non-anonymous) email accounts can join rooms or claim invites.

revoke execute on function public.preview_room_by_code(text) from public, anon;
grant execute on function public.preview_room_by_code(text) to authenticated;

create or replace function public.join_room_by_code(p_code text, p_display_name text)
returns table (id uuid, invite_code text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_room public.rooms%rowtype;
begin
  if v_uid is null or v_is_anon then
    raise exception 'Verified email sign-in required';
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
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_uid is null or v_is_anon or v_email = '' then
    return;
  end if;

  return query
  select distinct on (r.id)
    ri.id as invite_id,
    r.id as room_id,
    r.name as room_name,
    r.invite_code,
    coalesce(inv.display_name, 'Your friend') as inviter_name,
    'email'::text as matched_by
  from public.room_invites ri
  join public.rooms r on r.id = ri.room_id
  left join public.profiles inv on inv.user_id = ri.invited_by
  where ri.status = 'pending'
    and not exists (
      select 1 from public.room_members rm
      where rm.room_id = r.id and rm.user_id = v_uid
    )
    and ri.invitee_email is not null
    and lower(ri.invitee_email) = v_email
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
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_inv public.room_invites%rowtype;
  v_room public.rooms%rowtype;
begin
  if v_uid is null or v_is_anon or v_email = '' then
    raise exception 'Verified email sign-in required';
  end if;

  select * into v_inv
  from public.room_invites ri
  where ri.id = p_invite_id
    and ri.status = 'pending'
    and ri.invitee_email is not null
    and lower(ri.invitee_email) = v_email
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

update public.room_invites set invitee_phone_digits = null where status = 'pending' and invitee_phone_digits is not null;
