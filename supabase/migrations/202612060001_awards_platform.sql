create extension if not exists pgcrypto with schema extensions;

create type public.award_set_status as enum ('draft', 'published', 'archived');
create type public.election_status as enum ('draft', 'scheduled', 'open', 'closed');

create table public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.award_sets (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Awards setup',
  status public.award_set_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table public.award_categories (
  id uuid primary key default gen_random_uuid(),
  award_set_id uuid not null references public.award_sets(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  description text not null default '',
  sort_order integer not null default 0,
  unique (award_set_id, sort_order)
);

create table public.award_nominees (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.award_categories(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  description text not null default '',
  photo_url text,
  sort_order integer not null default 0,
  unique (category_id, sort_order)
);

create table public.election_settings (
  singleton boolean primary key default true check (singleton),
  status public.election_status not null default 'draft',
  starts_at timestamptz,
  ends_at timestamptz,
  anonymous_voting boolean not null default true,
  active_award_set_id uuid references public.award_sets(id),
  updated_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at),
  check (status <> 'scheduled' or (starts_at is not null and ends_at is not null))
);

insert into public.election_settings(singleton) values (true)
on conflict (singleton) do nothing;

-- The code hash and its used flag live apart from ballot data. There is no
-- voter identifier on ballots or ballot choices.
create table public.eligible_voters (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) between 1 and 160),
  code_hash bytea not null unique,
  redemption_key_hash bytea unique,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.ballot_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_day date not null default (now() at time zone 'Africa/Lagos')::date,
  eligible_voter_id uuid references public.eligible_voters(id)
);

create table public.ballot_choices (
  submission_id uuid not null references public.ballot_submissions(id) on delete cascade,
  category_id uuid not null references public.award_categories(id),
  nominee_id uuid not null references public.award_nominees(id),
  primary key (submission_id, category_id)
);

-- Used by the public Edge Functions for coarse, shared rate limits. The stored
-- key is a hash of an IP address, never the address itself.
create table public.rate_limit_buckets (
  bucket_key text primary key,
  window_started_at timestamptz not null,
  attempts integer not null default 0
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

create or replace function public.current_voting_status()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when e.status in ('draft', 'closed') then e.status::text
    when e.starts_at is not null and now() < e.starts_at then 'scheduled'
    when e.ends_at is not null and now() >= e.ends_at then 'closed'
    else 'open'
  end
  from public.election_settings e
  where e.singleton = true;
$$;

create or replace function public.get_public_ballot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'status', public.current_voting_status(),
    'starts_at', e.starts_at,
    'ends_at', e.ends_at,
    'anonymous_voting', e.anonymous_voting,
    'categories', case
      when e.active_award_set_id is null then '[]'::jsonb
      else coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'title', c.title,
            'line', c.description,
            'nominees', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', n.id,
                'name', n.name,
                'description', n.description,
                'photo', n.photo_url
              ) order by n.sort_order)
              from public.award_nominees n
              where n.category_id = c.id
            ), '[]'::jsonb)
          ) order by c.sort_order
        )
        from public.award_categories c
        where c.award_set_id = e.active_award_set_id
      ), '[]'::jsonb)
    end
  )
  from public.election_settings e
  where e.singleton = true;
$$;

create or replace function public.lookup_voters(p_query text)
returns table(voter_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.display_name
  from public.eligible_voters v
  where length(trim(coalesce(p_query, ''))) >= 2
    and position(lower(trim(p_query)) in lower(v.display_name)) > 0
  order by v.display_name
  limit 12;
$$;

create or replace function public.allow_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  delete from public.rate_limit_buckets
  where window_started_at < now() - interval '1 day';
  insert into public.rate_limit_buckets(bucket_key, window_started_at, attempts)
  values (p_bucket_key, now(), 1)
  on conflict (bucket_key) do update
  set attempts = case
        when public.rate_limit_buckets.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
        else public.rate_limit_buckets.attempts + 1
      end,
      window_started_at = case
        when public.rate_limit_buckets.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
        else public.rate_limit_buckets.window_started_at
      end
  returning attempts into v_attempts;
  return v_attempts <= p_limit;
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
begin
  perform 1 from public.election_settings where singleton = true for update;
  select e.active_award_set_id into v_award_set_id
  from public.election_settings e where e.singleton = true;
  if p_voter_id is null or length(trim(coalesce(p_code, ''))) < 8 then
    raise exception 'Invalid name or code';
  end if;

  select v.id into v_code_id
  from public.eligible_voters v
  where v.id = p_voter_id
    and v.code_hash = extensions.digest(
      convert_to(upper(trim(p_code)), 'UTF8'),
      'sha256'
    )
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
  ) then raise exception 'Only one selection is allowed per category'; end if;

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

create or replace function public.save_award_draft(
  p_set_id uuid,
  p_name text,
  p_categories jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set_id uuid;
  v_category jsonb;
  v_nominee jsonb;
  v_category_id uuid;
  v_order integer := 0;
  v_nominee_order integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if coalesce(jsonb_typeof(p_categories), '') <> 'array' or coalesce(jsonb_array_length(p_categories), 0) < 1 then
    raise exception 'Import at least one category';
  end if;
  if jsonb_array_length(p_categories) > 30 then raise exception 'Maximum 30 categories'; end if;

  if p_set_id is null then
    insert into public.award_sets(name, created_by)
    values (coalesce(nullif(trim(p_name), ''), 'Awards setup'), auth.uid())
    returning id into v_set_id;
  else
    select id into v_set_id from public.award_sets
    where id = p_set_id and status = 'draft' for update;
    if v_set_id is null then raise exception 'Draft awards setup not found'; end if;
    update public.award_sets
    set name = coalesce(nullif(trim(p_name), ''), 'Awards setup'), updated_at = now()
    where id = v_set_id;
    delete from public.award_categories where award_set_id = v_set_id;
  end if;

  for v_category in select value from jsonb_array_elements(p_categories)
  loop
    if length(trim(coalesce(v_category->>'title', ''))) = 0 then
      raise exception 'Every category needs a title';
    end if;
    v_order := v_order + 1;
    insert into public.award_categories(award_set_id, title, description, sort_order)
    values (v_set_id, left(trim(v_category->>'title'), 120),
      left(coalesce(v_category->>'description', ''), 500), v_order)
    returning id into v_category_id;

    if coalesce(jsonb_typeof(v_category->'nominees'), '') <> 'array'
      or coalesce(jsonb_array_length(v_category->'nominees'), 0) < 2 then
      raise exception 'Each category needs at least two nominees';
    end if;
    if jsonb_array_length(v_category->'nominees') > 100 then
      raise exception 'Maximum 100 nominees per category';
    end if;
    v_nominee_order := 0;
    for v_nominee in select value from jsonb_array_elements(v_category->'nominees')
    loop
      if length(trim(coalesce(v_nominee->>'name', ''))) = 0 then
        raise exception 'Every nominee needs a name';
      end if;
      v_nominee_order := v_nominee_order + 1;
      insert into public.award_nominees(category_id, name, description, photo_url, sort_order)
      values (v_category_id, left(trim(v_nominee->>'name'), 120),
        left(coalesce(v_nominee->>'description', ''), 500),
        nullif(trim(v_nominee->>'photo_url'), ''), v_nominee_order);
    end loop;
  end loop;
  return v_set_id;
end;
$$;

create table public.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id),
  action text not null,
  entity text not null,
  entity_id text,
  happened_at timestamptz not null default now()
);

create or replace function public.record_admin_action(p_actor_id uuid, p_action text, p_entity text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'Admin access required';
  end if;
  insert into public.admin_audit_log(actor_id, action, entity)
  values (p_actor_id, left(p_action, 60), left(p_entity, 60));
end;
$$;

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

create or replace function public.log_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  if tg_table_name = 'election_settings' then
    v_id := 'singleton';
  else
    v_id := coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id');
  end if;
  insert into public.admin_audit_log(actor_id, action, entity, entity_id)
  values ((select auth.uid()), lower(tg_op), tg_table_name, v_id);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger audit_award_sets after insert or update or delete on public.award_sets
  for each row execute function public.log_admin_change();
create trigger audit_award_categories after insert or update or delete on public.award_categories
  for each row execute function public.log_admin_change();
create trigger audit_award_nominees after insert or update or delete on public.award_nominees
  for each row execute function public.log_admin_change();
create trigger audit_election_settings after insert or update or delete on public.election_settings
  for each row execute function public.log_admin_change();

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

create trigger guard_category_edits before insert or update or delete on public.award_categories
  for each row execute function public.guard_award_edits();
create trigger guard_nominee_edits before insert or update or delete on public.award_nominees
  for each row execute function public.guard_award_edits();

create or replace function public.guard_election_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.active_award_set_id is distinct from old.active_award_set_id
    and coalesce(current_setting('app.award_publish', true), '') <> 'yes' then
    raise exception 'Publish an awards draft to change the active ballot';
  end if;
  if new.anonymous_voting is distinct from old.anonymous_voting
    and exists (select 1 from public.ballot_submissions) then
    raise exception 'Anonymity cannot change after the first ballot is submitted';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger guard_election_settings_update before update on public.election_settings
  for each row execute function public.guard_election_settings();

create or replace function public.publish_award_set(p_set_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  perform 1 from public.election_settings where singleton = true for update;
  v_state := public.current_voting_status();
  if v_state in ('scheduled', 'open') then raise exception 'Close voting before publishing a new awards setup'; end if;
  if exists (select 1 from public.ballot_submissions) then
    raise exception 'A new awards setup cannot replace a ballot after submissions exist';
  end if;
  if not exists (
    select 1 from public.award_sets s where s.id = p_set_id and s.status = 'draft'
  ) then raise exception 'Draft awards setup not found'; end if;
  if not exists (
    select 1 from public.award_categories c
    join public.award_nominees n on n.category_id = c.id
    where c.award_set_id = p_set_id
  ) then raise exception 'Add at least one category and nominee before publishing'; end if;

  perform set_config('app.award_publish', 'yes', true);
  update public.award_sets set status = 'archived', updated_at = now()
  where status = 'published' and id <> p_set_id;
  update public.award_sets set status = 'published', updated_at = now()
  where id = p_set_id;
  update public.election_settings
  set active_award_set_id = p_set_id, updated_at = now()
  where singleton = true;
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
    'eligible_voters', (select count(*) from public.eligible_voters),
    'used_codes', (select count(*) from public.eligible_voters where used),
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

alter table public.admin_users enable row level security;
alter table public.award_sets enable row level security;
alter table public.award_categories enable row level security;
alter table public.award_nominees enable row level security;
alter table public.election_settings enable row level security;
alter table public.eligible_voters enable row level security;
alter table public.ballot_submissions enable row level security;
alter table public.ballot_choices enable row level security;
alter table public.rate_limit_buckets enable row level security;
alter table public.admin_audit_log enable row level security;

grant usage on schema public to anon, authenticated, service_role;
grant select on public.admin_users to authenticated, service_role;
grant select, insert, update, delete on public.award_sets, public.award_categories,
  public.award_nominees, public.election_settings to authenticated;
grant select on public.ballot_submissions to service_role;

create policy "admins can view own admin record" on public.admin_users
  for select to authenticated using (user_id = (select auth.uid()));

create policy "admins manage award sets" on public.award_sets
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "admins manage categories" on public.award_categories
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "admins manage nominees" on public.award_nominees
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "admins manage election settings" on public.election_settings
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke all on public.eligible_voters, public.ballot_submissions, public.ballot_choices, public.rate_limit_buckets from anon, authenticated;
revoke all on public.admin_audit_log from anon, authenticated;
revoke all on function public.lookup_voters(text) from public, anon, authenticated;
revoke all on function public.allow_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.submit_ballot(uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.publish_award_set(uuid) from public, anon, authenticated;
revoke all on function public.save_award_draft(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.get_admin_statistics() from public, anon, authenticated;
revoke all on function public.record_admin_action(uuid, text, text) from public, anon, authenticated;
revoke all on function public.replace_eligible_voters(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.get_public_ballot() from public;

grant execute on function public.get_public_ballot() to anon, authenticated;
grant execute on function public.lookup_voters(text) to service_role;
grant execute on function public.allow_rate_limit(text, integer, integer) to service_role;
grant execute on function public.submit_ballot(uuid, text, jsonb, uuid) to service_role;
grant execute on function public.publish_award_set(uuid) to authenticated;
grant execute on function public.save_award_draft(uuid, text, jsonb) to authenticated;
grant execute on function public.get_admin_statistics() to authenticated;
grant execute on function public.record_admin_action(uuid, text, text) to service_role;
grant execute on function public.replace_eligible_voters(uuid, jsonb) to service_role;

insert into storage.buckets (id, name, public)
values ('awards-photos', 'awards-photos', true)
on conflict (id) do update set public = true;

create policy "admins upload award photos" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'awards-photos' and (select public.is_admin())
  );
create policy "admins update award photos" on storage.objects
  for update to authenticated using (
    bucket_id = 'awards-photos' and (select public.is_admin())
  ) with check (bucket_id = 'awards-photos' and (select public.is_admin()));
create policy "admins delete award photos" on storage.objects
  for delete to authenticated using (
    bucket_id = 'awards-photos' and (select public.is_admin())
  );
