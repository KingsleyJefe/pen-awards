create or replace function public.get_registration_roster()
returns table(voter_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.admin_users where user_id = auth.uid()
  ) then
    raise exception 'Admin access required';
  end if;

  return query
  select v.id, v.display_name
  from public.eligible_voters v
  where not v.is_makeup
  order by v.display_name, v.id;
end;
$$;

revoke all on function public.get_registration_roster() from public, anon, authenticated;
grant execute on function public.get_registration_roster() to authenticated;
