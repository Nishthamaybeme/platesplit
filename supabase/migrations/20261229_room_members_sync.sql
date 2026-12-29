-- Enable Realtime on room_members so every member sees joins/leaves live immediately
do $$
begin
  alter publication supabase_realtime add table public.room_members;
exception when duplicate_object then
  null;
end $$;

-- Secure RPC returning verified connected members of a room (strictly room-member scoped)
create or replace function public.get_room_members(p_room_id uuid)
returns table (
  user_id uuid,
  display_name text,
  email text,
  role text,
  dietary_tag text,
  upi_id text,
  joined_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
begin
  if v_uid is null or v_is_anon then
    raise exception 'Verified sign-in required';
  end if;

  if not public.is_room_member(p_room_id) then
    raise exception 'Not a member of this room';
  end if;

  return query
  select
    rm.user_id,
    coalesce(nullif(trim(p.display_name), ''), rm.display_name) as display_name,
    coalesce(p.email, u.email) as email,
    rm.role,
    coalesce(p.dietary_tag, 'veg') as dietary_tag,
    p.upi_id,
    rm.joined_at
  from public.room_members rm
  left join public.profiles p on p.user_id = rm.user_id
  left join auth.users u on u.id = rm.user_id
  where rm.room_id = p_room_id
  order by rm.joined_at asc;
end;
$$;

revoke all on function public.get_room_members(uuid) from public, anon;
grant execute on function public.get_room_members(uuid) to authenticated;
