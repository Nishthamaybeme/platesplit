-- Allow room owners to delete their own private groups (cascades to room_members,
-- room_state, room_invites, push_subscriptions) and allow members to delete
-- receipt photos scoped to their own room.
-- Also expose is_owner in get_my_rooms() so the UI shows Delete Group vs Leave Group.

drop policy if exists rooms_delete_owner on public.rooms;
create policy rooms_delete_owner
on public.rooms
for delete
to authenticated
using (created_by = (select auth.uid()));

drop policy if exists receipt_photos_delete_member on storage.objects;
create policy receipt_photos_delete_member
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'receipt-photos'::text
  and public.is_room_member(((storage.foldername(name))[1])::uuid)
);

drop function if exists public.get_my_rooms();
create function public.get_my_rooms()
returns table(id uuid, invite_code text, name text, member_count bigint, is_owner boolean)
language sql
stable
security definer
set search_path to ''
as $function$
  select
    r.id,
    r.invite_code,
    r.name,
    (select count(*) from public.room_members rm2 where rm2.room_id = r.id) as member_count,
    (r.created_by = (select auth.uid())) as is_owner
  from public.room_members rm
  join public.rooms r on r.id = rm.room_id
  where rm.user_id = (select auth.uid())
  order by rm.joined_at desc;
$function$;

revoke execute on function public.get_my_rooms() from public, anon;
grant execute on function public.get_my_rooms() to authenticated;
