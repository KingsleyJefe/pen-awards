create or replace function public.replace_eligible_voters(p_actor_id uuid, p_voters jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_count integer := 0;
begin
  perform 1 from public.election_settings where singleton = true for update;
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'Admin access required';
  end if;
  if coalesce(jsonb_typeof(p_voters), '') <> 'array'
    or coalesce(jsonb_array_length(p_voters), 0) < 1
    or jsonb_array_length(p_voters) > 1000 then
    raise exception 'Voter list must contain between 1 and 1,000 entries';
  end if;
  if public.current_voting_status() in ('open', 'closed')
    or exists (select 1 from public.ballot_submissions)
    or exists (select 1 from public.eligible_voters where used) then
    raise exception 'Voter codes cannot be replaced after voting begins';
  end if;
  delete from public.eligible_voters where true;
  for v_row in select value from jsonb_array_elements(p_voters)
  loop
    if length(trim(coalesce(v_row->>'display_name', ''))) = 0
      or length(coalesce(v_row->>'code_hash', '')) <> 64 then
      raise exception 'Voter entry is incomplete';
    end if;
    insert into public.eligible_voters(id, display_name, code_hash)
    values (
      (v_row->>'id')::uuid,
      left(trim(v_row->>'display_name'), 160),
      decode(v_row->>'code_hash', 'hex')
    );
    v_count := v_count + 1;
  end loop;
  insert into public.admin_audit_log(actor_id, action, entity)
  values (p_actor_id, 'generated', 'voter codes (' || v_count || ')');
  return v_count;
end;
$$;

grant execute on function public.replace_eligible_voters(uuid, jsonb) to service_role;
