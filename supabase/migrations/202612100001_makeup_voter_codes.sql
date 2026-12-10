alter table public.eligible_voters
  add column is_makeup boolean not null default false,
  add column parent_voter_id uuid references public.eligible_voters(id),
  add column excluded_category_ids uuid[] not null default '{}'::uuid[];

alter table public.eligible_voters
  add constraint eligible_voters_makeup_details_check check (
    (is_makeup and parent_voter_id is not null and cardinality(excluded_category_ids) > 0)
    or (not is_makeup and parent_voter_id is null and cardinality(excluded_category_ids) = 0)
  );

create unique index eligible_voters_one_makeup_code_per_parent
  on public.eligible_voters(parent_voter_id)
  where is_makeup;

drop function public.lookup_voters(text);

create function public.lookup_voters(p_query text)
returns table(voter_id uuid, display_name text, is_makeup boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.display_name, v.is_makeup
  from public.eligible_voters v
  where length(trim(coalesce(p_query, ''))) >= 2
    and not v.used
    and position(lower(trim(p_query)) in lower(v.display_name)) > 0
  order by v.display_name, v.is_makeup desc
  limit 12;
$$;

create or replace function public.lookup_makeup_voters(p_actor_id uuid, p_query text)
returns table(voter_id uuid, display_name text, has_makeup_code boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'Admin access required';
  end if;
  if public.current_voting_status() <> 'open' then
    raise exception 'Make-up codes can only be issued while voting is open';
  end if;
  return query
  select v.id, v.display_name, exists (
    select 1 from public.eligible_voters m
    where m.is_makeup and m.parent_voter_id = v.id
  )
  from public.eligible_voters v
  where length(trim(coalesce(p_query, ''))) >= 2
    and v.used
    and not v.is_makeup
    and position(lower(trim(p_query)) in lower(v.display_name)) > 0
    and not exists (
      select 1 from public.eligible_voters m
      where m.is_makeup and m.parent_voter_id = v.id and m.used
    )
  order by v.display_name
  limit 12;
end;
$$;

create or replace function public.create_makeup_voter_codes(p_actor_id uuid, p_voters jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_parent_id uuid;
  v_makeup_id uuid;
  v_existing_makeup_id uuid;
  v_parent_name text;
  v_code_hash text;
  v_excluded uuid[];
  v_active_set_id uuid;
  v_count integer := 0;
begin
  perform 1 from public.election_settings where singleton = true for update;
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'Admin access required';
  end if;
  if public.current_voting_status() <> 'open' then
    raise exception 'Make-up codes can only be issued while voting is open';
  end if;
  select active_award_set_id into v_active_set_id
  from public.election_settings where singleton = true;
  if v_active_set_id is null then raise exception 'No published awards setup'; end if;
  if coalesce(jsonb_typeof(p_voters), '') <> 'array'
    or coalesce(jsonb_array_length(p_voters), 0) < 1
    or jsonb_array_length(p_voters) > 100 then
    raise exception 'Create make-up codes for between 1 and 100 voters';
  end if;

  for v_row in select value from jsonb_array_elements(p_voters)
  loop
    v_existing_makeup_id := null;
    if coalesce(v_row->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(v_row->>'parent_voter_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(v_row->>'code_hash', '') !~* '^[0-9a-f]{64}$'
      or length(trim(coalesce(v_row->>'display_name', ''))) = 0
      or coalesce(jsonb_typeof(v_row->'excluded_category_ids'), '') <> 'array'
      or jsonb_array_length(v_row->'excluded_category_ids') < 1 then
      raise exception 'Make-up voter entry is incomplete';
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(v_row->'excluded_category_ids') e(value)
      where e.value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ) then
      raise exception 'Choose valid categories already submitted';
    end if;

    v_makeup_id := (v_row->>'id')::uuid;
    v_parent_id := (v_row->>'parent_voter_id')::uuid;
    v_code_hash := v_row->>'code_hash';
    v_excluded := array(
      select value::uuid from jsonb_array_elements_text(v_row->'excluded_category_ids') e(value)
    );
    if cardinality(v_excluded) <> (
      select count(distinct category_id) from unnest(v_excluded) x(category_id)
    ) then
      raise exception 'A category was selected more than once';
    end if;

    select display_name into v_parent_name
    from public.eligible_voters
    where id = v_parent_id and used and not is_makeup
    for update;
    if v_parent_name is null then
      raise exception 'Select a voter who has already submitted a ballot';
    end if;
    if trim(v_row->>'display_name') <> v_parent_name then
      raise exception 'Selected voter details do not match';
    end if;
    select m.id into v_existing_makeup_id
    from public.eligible_voters m
    where m.is_makeup and m.parent_voter_id = v_parent_id
    for update;
    if v_existing_makeup_id is not null and exists (
      select 1 from public.eligible_voters m
      where m.id = v_existing_makeup_id and m.used
    ) then
      raise exception 'A make-up ballot has already been submitted for this voter';
    end if;
    if exists (
      select 1
      from unnest(v_excluded) x(category_id)
      where not exists (
        select 1 from public.award_categories c
        where c.id = x.category_id and c.award_set_id = v_active_set_id
      )
    ) then
      raise exception 'A selected category is not on the current ballot';
    end if;
    if not exists (
      select 1 from public.award_categories c
      where c.award_set_id = v_active_set_id
        and not (c.id = any(v_excluded))
    ) then
      raise exception 'This voter has no remaining categories to vote in';
    end if;

    if v_existing_makeup_id is null then
      insert into public.eligible_voters(
        id, display_name, code_hash, is_makeup, parent_voter_id, excluded_category_ids
      ) values (
        v_makeup_id, v_parent_name, decode(v_code_hash, 'hex'), true, v_parent_id, v_excluded
      );
    else
      update public.eligible_voters
      set code_hash = decode(v_code_hash, 'hex'), excluded_category_ids = v_excluded
      where id = v_existing_makeup_id and not used;
    end if;
    v_count := v_count + 1;
  end loop;

  insert into public.admin_audit_log(actor_id, action, entity)
  values (p_actor_id, 'generated', 'make-up voter codes (' || v_count || ')');
  return v_count;
end;
$$;

create or replace function public.submit_ballot(
  p_voter_id uuid,
  p_code text,
  p_picks jsonb,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code_id uuid;
  v_submission_id uuid;
  v_award_set_id uuid;
  v_count integer;
  v_category_count integer;
  v_is_makeup boolean;
  v_excluded_category_ids uuid[];
begin
  perform 1 from public.election_settings where singleton = true for update;
  select e.active_award_set_id into v_award_set_id
  from public.election_settings e where e.singleton = true;
  if p_voter_id is null or length(trim(coalesce(p_code, ''))) < 8 then
    raise exception 'Invalid name or code';
  end if;

  select v.id, v.is_makeup, v.excluded_category_ids
    into v_code_id, v_is_makeup, v_excluded_category_ids
  from public.eligible_voters v
  where v.id = p_voter_id
    and v.code_hash = extensions.digest(convert_to(upper(trim(p_code)), 'UTF8'), 'sha256')
  for update;
  if v_code_id is null then
    raise exception 'Name or code could not be verified, or this code has already been used';
  end if;
  if (select used from public.eligible_voters where id = v_code_id) then
    if (select redemption_key_hash from public.eligible_voters where id = v_code_id)
      = extensions.digest(convert_to(p_request_id::text, 'UTF8'), 'sha256') then
      return jsonb_build_object('accepted', true, 'replayed', true);
    end if;
    raise exception 'Name or code could not be verified, or this code has already been used';
  end if;
  if p_request_id is null then raise exception 'Missing request identifier'; end if;
  if public.current_voting_status() <> 'open' then
    raise exception 'Voting is not open';
  end if;
  if coalesce(jsonb_typeof(p_picks), '') <> 'array' or coalesce(jsonb_array_length(p_picks), 0) < 1 then
    raise exception 'Choose at least one category';
  end if;
  if v_award_set_id is null then raise exception 'No published awards setup'; end if;

  select count(*) into v_count from jsonb_array_elements(p_picks);
  if v_count > 30 then raise exception 'Too many category selections'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_picks) p
    group by p->>'category_id' having count(*) > 1
  ) then
    raise exception 'Only one selection is allowed per category';
  end if;

  select count(*) into v_category_count
  from jsonb_array_elements(p_picks) p
  join public.award_categories c
    on c.id = (p->>'category_id')::uuid
   and c.award_set_id = v_award_set_id
  join public.award_nominees n
    on n.id = (p->>'nominee_id')::uuid
   and n.category_id = c.id;
  if v_category_count <> v_count then
    raise exception 'A selection is not part of the published ballot';
  end if;
  if coalesce(v_is_makeup, false) and exists (
    select 1 from jsonb_array_elements(p_picks) p
    where (p->>'category_id')::uuid = any(v_excluded_category_ids)
  ) then
    raise exception 'Make-up code cannot be used for a category selected on the earlier ballot';
  end if;

  update public.eligible_voters
  set used = true,
      redemption_key_hash = extensions.digest(convert_to(p_request_id::text, 'UTF8'), 'sha256')
  where id = v_code_id;
  insert into public.ballot_submissions(eligible_voter_id)
  select case when e.anonymous_voting then null else v_code_id end
  from public.election_settings e where e.singleton = true
  returning id into v_submission_id;
  insert into public.ballot_choices(submission_id, category_id, nominee_id)
  select v_submission_id, (p->>'category_id')::uuid, (p->>'nominee_id')::uuid
  from jsonb_array_elements(p_picks) p;

  return jsonb_build_object('accepted', true, 'selected_categories', v_count);
end;
$$;

create or replace function public.get_admin_statistics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_config public.election_settings%rowtype;
  v_result jsonb;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  select * into v_config from public.election_settings where singleton = true;

  select jsonb_build_object(
    'status', public.current_voting_status(),
    'scheduled_status', v_config.status,
    'starts_at', v_config.starts_at,
    'ends_at', v_config.ends_at,
    'anonymous_voting', v_config.anonymous_voting,
    'ballots', (select count(*) from public.ballot_submissions),
    'eligible_voters', (select count(*) from public.eligible_voters where not is_makeup),
    'used_codes', (select count(*) from public.eligible_voters where used and not is_makeup),
    'makeup_codes_issued', (select count(*) from public.eligible_voters where is_makeup),
    'makeup_codes_used', (select count(*) from public.eligible_voters where used and is_makeup),
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.submitted_day, 'count', d.n) order by d.submitted_day)
      from (select submitted_day, count(*) n from public.ballot_submissions group by submitted_day) d
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', c.title,
        'total', coalesce(t.total, 0),
        'nominees', coalesce(t.nominees, '[]'::jsonb)
      ) order by c.sort_order)
      from public.award_categories c
      left join lateral (
        select
          coalesce(sum(s.votes), 0)::integer as total,
          jsonb_agg(jsonb_build_object(
            'name', s.name,
            'votes', s.votes,
            'percentage', case when s.category_total = 0 then 0
              else round(s.votes::numeric * 100 / s.category_total, 1) end
          ) order by s.votes desc, s.sort_order) as nominees
        from (
          select n.name, n.sort_order, coalesce(v.count, 0)::integer as votes,
            sum(coalesce(v.count, 0)) over () as category_total
          from public.award_nominees n
          left join (
            select bc.nominee_id, count(*)::integer as count
            from public.ballot_choices bc group by bc.nominee_id
          ) v on v.nominee_id = n.id
          where n.category_id = c.id
        ) s
      ) t on true
      where c.award_set_id = v_config.active_award_set_id
    ), '[]'::jsonb),
    'identified_ballots', case when v_config.anonymous_voting then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', v.display_name,
        'makeup', v.is_makeup,
        'submitted_day', b.submitted_day,
        'selections', (
          select jsonb_agg(jsonb_build_object('category', c.title, 'nominee', n.name))
          from public.ballot_choices bc
          join public.award_categories c on c.id = bc.category_id
          join public.award_nominees n on n.id = bc.nominee_id
          where bc.submission_id = b.id
        )
      ) order by b.submitted_day desc)
      from public.ballot_submissions b
      join public.eligible_voters v on v.id = b.eligible_voter_id
    ), '[]'::jsonb) end,
    'audit', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', a.action, 'entity', a.entity, 'happened_at', a.happened_at
      ) order by a.happened_at desc)
      from (
        select action, entity, happened_at
        from public.admin_audit_log order by happened_at desc limit 30
      ) a
    ), '[]'::jsonb)
  ) into v_result;
  return coalesce(v_result, '{}'::jsonb);
end;
$$;

revoke all on function public.lookup_voters(text) from public, anon, authenticated;
revoke all on function public.lookup_makeup_voters(uuid, text) from public, anon, authenticated;
revoke all on function public.create_makeup_voter_codes(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.submit_ballot(uuid, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.lookup_voters(text) to service_role;
grant execute on function public.lookup_makeup_voters(uuid, text) to service_role;
grant execute on function public.create_makeup_voter_codes(uuid, jsonb) to service_role;
grant execute on function public.submit_ballot(uuid, text, jsonb, uuid) to service_role;
grant execute on function public.get_admin_statistics() to authenticated;

notify pgrst, 'reload schema';
