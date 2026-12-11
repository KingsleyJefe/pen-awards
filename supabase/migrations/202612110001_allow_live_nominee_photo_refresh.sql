-- Let admins refresh nominee image URLs during a live ballot without changing ballot choices.
create or replace function public.guard_award_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active uuid;
  v_new_set uuid;
  v_old_set uuid;
begin
  if tg_table_name = 'award_nominees' and tg_op = 'UPDATE'
    and (to_jsonb(new) - 'photo_url') = (to_jsonb(old) - 'photo_url') then
    return new;
  end if;

  select active_award_set_id into v_active
  from public.election_settings where singleton = true;

  if tg_table_name = 'award_categories' then
    v_new_set := (to_jsonb(new)->>'award_set_id')::uuid;
    v_old_set := (to_jsonb(old)->>'award_set_id')::uuid;
  else
    select award_set_id into v_new_set
    from public.award_categories
    where id = (to_jsonb(new)->>'category_id')::uuid;
    select award_set_id into v_old_set
    from public.award_categories
    where id = (to_jsonb(old)->>'category_id')::uuid;
  end if;

  if v_active is not null and v_active in (v_new_set, v_old_set) and (
    public.current_voting_status() in ('scheduled', 'open')
    or exists (select 1 from public.ballot_submissions)
  ) then
    raise exception 'The published awards setup is locked after voting is scheduled or a ballot is submitted';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
