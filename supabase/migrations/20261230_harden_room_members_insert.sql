-- Tighten room_members INSERT so clients can only directly insert themselves
-- into a room they created. Joining someone else's room must go through the
-- SECURITY DEFINER RPCs (join_room_by_code or accept_room_invite), guaranteeing
-- no cross-group peeking or unauthorized joins even if a room UUID were known.

drop policy if exists room_members_insert_self on public.room_members;
drop policy if exists room_members_insert_owner on public.room_members;

create policy room_members_insert_owner
on public.room_members
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.rooms r
    where r.id = room_id
      and r.created_by = (select auth.uid())
  )
);
