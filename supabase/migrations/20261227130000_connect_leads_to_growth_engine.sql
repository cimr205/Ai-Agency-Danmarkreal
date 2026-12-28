-- Connects the CRM and the manual lead search with the growth engine.
--  1. A member approves leads as qualified, optionally for a mission. Until now
--     such a journey waited forever on "needs_qualification".
--  2. A member records a marketing consent the person has given, with evidence.
--     Approving a lead never creates a right to contact it; only this does.
--  3. A mission that reached its target no longer freezes its customers.
--
-- Rollback: drop functions qualify_leads, record_customer_consent; restore
-- record_mission_progress (20261222140000) and claim_due_journeys
-- (20261223100000) and drop mission_progress_apply; restore the source check.

alter table public.mission_lead_candidates drop constraint if exists mission_lead_candidates_source_check;
alter table public.mission_lead_candidates add constraint mission_lead_candidates_source_check
  check (source in ('brave', 'ted', 'cvr', 'firecrawl', 'crm', 'lead_search'));

-- The body of record_mission_progress without the caller check, so other
-- definer functions can count progress by the same rules.
create or replace function public.mission_progress_apply(
  _mission_id uuid, _company_id uuid, _delta numeric, _idempotency_key text, _detail jsonb default '{}'::jsonb
) returns public.growth_missions
language plpgsql security definer set search_path = public as $$
declare
  v_row public.growth_missions;
begin
  if _delta is null or _delta <= 0 or nullif(trim(_idempotency_key), '') is null then
    raise exception 'A positive delta and an idempotency key are required' using errcode = '22023';
  end if;
  select * into v_row from public.growth_missions where id = _mission_id and company_id = _company_id for update;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.growth_mission_updates where mission_id = _mission_id and idempotency_key = _idempotency_key) then
    return v_row;
  end if;
  if v_row.status <> 'active' then
    raise exception 'Mission is %', v_row.status using errcode = '55000';
  end if;
  update public.growth_missions set progress_value = progress_value + _delta, updated_at = now(),
    status = case when progress_value + _delta >= target_value then 'completed' else status end,
    status_reason = case when progress_value + _delta >= target_value then 'target_reached' else status_reason end,
    completed_at = case when progress_value + _delta >= target_value then now() else completed_at end
  where id = v_row.id returning * into v_row;
  insert into public.growth_mission_updates(company_id, mission_id, kind, delta, detail, idempotency_key)
    values (_company_id, _mission_id, 'progress', _delta, coalesce(_detail, '{}'::jsonb), _idempotency_key);
  if v_row.status = 'completed' then
    insert into public.growth_mission_updates(company_id, mission_id, kind, detail)
      values (_company_id, _mission_id, 'completed', jsonb_build_object('progress', v_row.progress_value));
    perform public.emit_workspace_event(_company_id, 'mission.completed', 'growth-missions', 'growth_mission', v_row.id::text,
      jsonb_build_object('progress', v_row.progress_value, 'target', v_row.target_value), null::uuid, null::text);
  end if;
  return v_row;
end; $$;
revoke all on function public.mission_progress_apply(uuid,uuid,numeric,text,jsonb) from public, anon, authenticated, service_role;

create or replace function public.record_mission_progress(
  _mission_id uuid, _company_id uuid, _delta numeric, _idempotency_key text, _detail jsonb default '{}'::jsonb
) returns public.growth_missions
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  return public.mission_progress_apply(_mission_id, _company_id, _delta, _idempotency_key, _detail);
end; $$;

-- A member's own selection is the qualification. Idempotent: running it again
-- changes nothing and counts nothing twice. A lead stays with the mission it
-- already belongs to. Returns counts the page can show.
create or replace function public.qualify_leads(_customer_ids uuid[], _mission_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_mission public.growth_missions;
  v_c public.customers;
  v_j public.sales_journeys;
  v_journey uuid;
  v_domain text;
  v_key text;
  v_cand uuid;
  v_name text;
  v_qualified integer := 0; v_added integer := 0; v_other integer := 0; v_skipped integer := 0; v_found integer := 0;
begin
  if auth.role() is distinct from 'authenticated' or v_company is null then
    raise exception 'Only a signed-in member can qualify leads' using errcode = '42501';
  end if;
  if coalesce(cardinality(_customer_ids), 0) not between 1 and 500 then
    raise exception 'Choose between 1 and 500 leads' using errcode = '22023';
  end if;
  if _mission_id is not null then
    -- Locked first, so two simultaneous calls count progress one after the other.
    select * into v_mission from public.growth_missions where id = _mission_id and company_id = v_company for update;
    if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
    if v_mission.status <> 'active' then raise exception 'Mission is %', v_mission.status using errcode = '55000'; end if;
  end if;

  for v_c in
    select * from public.customers
     where company_id = v_company and record_type = 'lead' and id = any(_customer_ids)
     order by id for update
  loop
    v_found := v_found + 1;
    v_journey := public.journey_for_customer(v_company, v_c.id, coalesce(nullif(v_c.acquisition_source, ''), 'crm'), 'discovered');
    select * into v_j from public.sales_journeys where id = v_journey for update;
    -- Opted out, lost and disqualified people are not brought back by a list action.
    if v_j.stage in ('opted_out', 'disqualified', 'lost', 'refunded') then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if public.journey_apply(v_journey, 'qualified', 'lead.qualified', 'owner',
         jsonb_build_object('ref', 'member:' || v_user, 'mission_id', _mission_id)) is not null then
      v_qualified := v_qualified + 1;
    end if;
    if _mission_id is null then continue; end if;

    if v_j.mission_id is not null and v_j.mission_id <> _mission_id then
      v_other := v_other + 1;
      continue;
    end if;
    if exists (select 1 from public.mission_lead_candidates where company_id = v_company and mission_id = _mission_id and customer_id = v_c.id) then
      continue;
    end if;

    v_name := left(coalesce(nullif(trim(v_c.company_name), ''), v_c.name), 200);
    -- An imported lead has the same id as its search result, which knows the website.
    select nullif(lower(regexp_replace(coalesce(r.website, ''), '^(https?://)?(www\.)?([^/?#]+).*$', '\3')), '') into v_domain
      from public.lead_gen_results r where r.id = v_c.id and r.company_id = v_company;
    v_domain := coalesce(v_domain, nullif(v_c.attribution ->> 'website_domain', ''));
    -- Same key as mission research, so research does not find the company again.
    v_key := left(coalesce('domain:' || v_domain, 'customer:' || v_c.id), 300);
    if exists (select 1 from public.mission_lead_candidates where company_id = v_company and dedupe_key = v_key) then
      v_key := 'customer:' || v_c.id;
    end if;
    insert into public.mission_lead_candidates(company_id, mission_id, dedupe_key, source, source_ref, name, website, country,
                                               evidence, score, reasons, qualified, outcome, customer_id)
    values (v_company, _mission_id, v_key, case when 'lead-gen' = any(coalesce(v_c.tags, '{}')) then 'lead_search' else 'crm' end,
            'customer:' || v_c.id, v_name, 'https://' || v_domain, v_c.country,
            jsonb_build_array(jsonb_build_object('kind', 'member_selected', 'by', v_user, 'at', now())),
            coalesce(v_c.score, 0), array['member_selected'], true, 'lead_created', v_c.id)
    on conflict (company_id, dedupe_key) do nothing
    returning id into v_cand;
    if v_cand is null then continue; end if;
    v_added := v_added + 1;
    -- The target can be reached halfway through a list; the rest still belongs to the mission.
    if v_mission.goal_type = 'qualified_leads' and v_mission.status = 'active' then
      v_mission := public.mission_progress_apply(_mission_id, v_company, 1, 'candidate:' || v_cand,
        jsonb_build_object('candidate_id', v_cand, 'customer_id', v_c.id));
    end if;
  end loop;

  return jsonb_build_object('found', v_found, 'qualified', v_qualified, 'added_to_mission', v_added,
    'in_other_mission', v_other, 'skipped', v_skipped);
end; $$;
revoke all on function public.qualify_leads(uuid[],uuid) from public, anon;
grant execute on function public.qualify_leads(uuid[],uuid) to authenticated;

-- Marketing consent for e-mail that the person gave outside the system. It
-- needs who, when, how and what was said; someone who opted out can not be
-- signed up again by staff.
create or replace function public.record_customer_consent(
  _customer_id uuid, _how text, _obtained_at timestamptz, _statement text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_c public.customers;
  v_email text;
  v_id uuid;
begin
  if auth.role() is distinct from 'authenticated' or v_company is null then
    raise exception 'Only a signed-in member can record consent' using errcode = '42501';
  end if;
  if _how is null or _how not in ('in_person', 'phone', 'written', 'form') then
    raise exception 'Say how the consent was given' using errcode = '22023';
  end if;
  if length(trim(coalesce(_statement, ''))) not between 10 and 1000 then
    raise exception 'Describe what the person agreed to (10 to 1000 characters)' using errcode = '22023';
  end if;
  if _obtained_at is null or _obtained_at > now() + interval '5 minutes' then
    raise exception 'The consent date can not be in the future' using errcode = '22023';
  end if;
  select * into v_c from public.customers where id = _customer_id and company_id = v_company for update;
  if not found then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  v_email := nullif(lower(trim(coalesce(v_c.email, ''))), '');
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'The lead has no valid email address' using errcode = '22023';
  end if;
  if exists (select 1 from public.email_suppression_list where company_id = v_company and normalized_email = v_email)
     or exists (select 1 from public.sales_journeys where company_id = v_company and customer_id = v_c.id and stage = 'opted_out') then
    raise exception 'This person has opted out or can not receive mail' using errcode = '55000';
  end if;

  select id into v_id from public.contact_bases
   where company_id = v_company and normalized_email = v_email and channel = 'email' and basis = 'marketing_consent'
     and withdrawn_at is null and (expires_at is null or expires_at > now()) limit 1;
  if v_id is null then
    insert into public.contact_bases(company_id, customer_id, normalized_email, channel, basis, evidence, granted_at)
    values (v_company, v_c.id, v_email, 'email', 'marketing_consent',
            jsonb_build_object('source', 'staff_recorded', 'how', _how, 'statement', trim(_statement),
                               'obtained_at', _obtained_at, 'recorded_by', v_user), _obtained_at)
    returning id into v_id;
  end if;
  -- The insert trigger moves the journey; this covers a consent that already existed.
  if exists (select 1 from public.sales_journeys where company_id = v_company and customer_id = v_c.id) then
    perform public.journey_event(v_company, v_c.id, 'contact_eligible', 'contact.basis_recorded', 'owner',
      jsonb_build_object('ref', 'basis:' || v_id));
  end if;
  return v_id;
end; $$;
revoke all on function public.record_customer_consent(uuid,text,timestamptz,text) from public, anon;
grant execute on function public.record_customer_consent(uuid,text,timestamptz,text) to authenticated;

-- Same claim as before except for the mission rule: reaching the target does
-- not stop the customers it found, and a missed deadline stops new outreach
-- but not answers, meetings, quotes or payments already under way. Paused and
-- stopped missions still stop everything.
create or replace function public.claim_due_journeys(
  _worker text, _limit integer default 20, _per_tenant integer default 5, _lease_seconds integer default 120
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; r record; v_run uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(trim(_worker), '') = '' then raise exception 'Worker id required' using errcode = '22023'; end if;
  for r in
    with due as (
      select j.id, j.next_action_at,
             row_number() over (partition by j.company_id order by j.next_action_at) as rn
        from public.sales_journeys j
        left join public.growth_missions m on m.id = j.mission_id
        left join public.sales_autopilot_settings s on s.company_id = j.company_id
       where j.next_action is not null and j.blocked_reason is null and j.next_action_at <= now()
         and (j.lease_until is null or j.lease_until < now())
         and (m.id is null or m.status in ('active', 'completed')
              or (m.status = 'failed' and j.next_action not like 'outreach.%' and j.next_action not like 'research.%'))
         and not coalesce(s.paused, false)
         and not (j.channel = any(coalesce(s.disabled_channels, '{}')))
    ), picked as (
      select id from due where rn <= greatest(1, _per_tenant) order by rn, next_action_at limit greatest(1, least(_limit, 200))
    ), locked as (
      select j.id from public.sales_journeys j join picked p on p.id = j.id
       where (j.lease_until is null or j.lease_until < now())
       for update of j skip locked
    )
    update public.sales_journeys j set lease_owner = _worker, lease_until = now() + make_interval(secs => greatest(10, _lease_seconds)),
           attempts = j.attempts + 1, updated_at = now()
      from locked where j.id = locked.id
    returning j.*
  loop
    insert into public.sales_journey_runs(journey_id, company_id, action, worker, attempt, due_at)
    values (r.id, r.company_id, r.next_action, _worker, r.attempts, r.next_action_at) returning id into v_run;
    v_out := v_out || jsonb_build_object('run_id', v_run, 'journey', to_jsonb(r));
  end loop;
  return v_out;
end; $$;
