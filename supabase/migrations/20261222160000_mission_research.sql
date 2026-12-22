-- Research for lead missions. Every candidate a source returns is stored
-- with its evidence, whether it qualified or not, so a mission can be
-- audited and resumed after a restart. Only qualified, new companies become
-- CRM leads and count towards the mission, once each (idempotent).
--
-- Rollback: drop function store_research_candidate, save_mission_research_state;
-- drop table mission_lead_candidates; alter table growth_missions drop column research_state.

alter table public.growth_missions
  add column if not exists research_state jsonb not null default '{}'::jsonb;

create table if not exists public.mission_lead_candidates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  mission_id uuid not null references public.growth_missions(id) on delete cascade,
  dedupe_key text not null check (length(dedupe_key) between 3 and 300),
  source text not null check (source in ('brave', 'ted', 'cvr', 'firecrawl', 'crm')),
  source_ref text not null,
  name text not null,
  website text,
  country text,
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) > 0),
  score integer not null default 0,
  reasons text[] not null default '{}',
  qualified boolean not null default false,
  outcome text not null check (outcome in ('lead_created', 'already_in_crm', 'not_qualified', 'duplicate')),
  customer_id uuid references public.customers(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, dedupe_key)
);
create index if not exists mission_lead_candidates_mission_idx on public.mission_lead_candidates(mission_id, created_at desc);

alter table public.mission_lead_candidates enable row level security;
drop policy if exists "Members view mission candidates" on public.mission_lead_candidates;
create policy "Members view mission candidates" on public.mission_lead_candidates
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.mission_lead_candidates from anon, authenticated;
revoke all on public.mission_lead_candidates from anon;

-- Stores one candidate. Returns {outcome, candidate_id, customer_id, progress}.
create or replace function public.store_research_candidate(
  _mission_id uuid, _company_id uuid, _candidate jsonb, _score integer, _reasons text[], _qualified boolean
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_mission public.growth_missions;
  v_key text;
  v_domain text := nullif(lower(regexp_replace(coalesce(_candidate ->> 'website', ''), '^https?://(www\.)?([^/]+).*$', '\2')), '');
  v_name text := left(trim(coalesce(_candidate ->> 'name', '')), 200);
  v_evidence jsonb := coalesce(_candidate -> 'signals', '[]'::jsonb);
  v_cand_id uuid;
  v_customer uuid;
  v_outcome text;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_mission from public.growth_missions where id = _mission_id and company_id = _company_id for update;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  if v_mission.status <> 'active' then
    return jsonb_build_object('outcome', 'mission_not_active', 'status', v_mission.status);
  end if;
  if length(v_name) < 2 or jsonb_typeof(v_evidence) <> 'array' or jsonb_array_length(v_evidence) = 0
     or exists (select 1 from jsonb_array_elements(v_evidence) e where coalesce(e #>> '{evidence,url}', '') !~ '^https://') then
    raise exception 'A candidate needs a name and https evidence' using errcode = '22023';
  end if;

  v_key := coalesce('domain:' || v_domain,
    'name:' || regexp_replace(regexp_replace(lower(v_name), '\m(a/s|aps|i/s|ivs|k/s)\M', '', 'g'), '[^a-z0-9æøå]', '', 'g'));

  if exists (select 1 from public.mission_lead_candidates where company_id = _company_id and dedupe_key = v_key) then
    return jsonb_build_object('outcome', 'duplicate', 'progress', v_mission.progress_value);
  end if;

  -- Already in the CRM: by website domain or by the same company name.
  select id into v_customer from public.customers c
   where c.company_id = _company_id
     and ((v_domain is not null and lower(c.attribution ->> 'website_domain') = v_domain)
          or lower(coalesce(c.company_name, c.name)) = lower(v_name))
   limit 1;

  v_outcome := case when not _qualified then 'not_qualified' when v_customer is not null then 'already_in_crm' else 'lead_created' end;

  if v_outcome = 'lead_created' then
    insert into public.customers(company_id, name, company_name, email, record_type, status, acquisition_source,
                                 acquisition_detail, lead_source, country, score, tags, attribution, notes, created_by)
    values (_company_id, v_name, v_name, '', 'lead', 'new', 'research', v_mission.title, _candidate ->> 'source',
            nullif(_candidate ->> 'country', ''), greatest(0, least(100, coalesce(_score, 0))), array['mission-research'],
            jsonb_build_object('mission_id', _mission_id, 'website_domain', v_domain, 'source_ref', _candidate ->> 'sourceRef',
                               'evidence', v_evidence, 'reasons', to_jsonb(coalesce(_reasons, '{}'))),
            null, v_mission.created_by)
    returning id into v_customer;
  end if;

  insert into public.mission_lead_candidates(company_id, mission_id, dedupe_key, source, source_ref, name, website, country,
                                             evidence, score, reasons, qualified, outcome, customer_id)
  values (_company_id, _mission_id, v_key, _candidate ->> 'source', coalesce(_candidate ->> 'sourceRef', ''), v_name,
          case when v_domain is null then null else 'https://' || v_domain end, nullif(_candidate ->> 'country', ''),
          v_evidence, coalesce(_score, 0), coalesce(_reasons, '{}'), _qualified, v_outcome, v_customer)
  returning id into v_cand_id;

  if v_outcome = 'lead_created' and v_mission.goal_type = 'qualified_leads' then
    select * into v_mission from public.record_mission_progress(_mission_id, _company_id, 1, 'candidate:' || v_cand_id,
      jsonb_build_object('candidate_id', v_cand_id, 'customer_id', v_customer));
  end if;

  return jsonb_build_object('outcome', v_outcome, 'candidate_id', v_cand_id, 'customer_id', v_customer,
                            'progress', v_mission.progress_value, 'status', v_mission.status);
end; $$;
revoke all on function public.store_research_candidate(uuid,uuid,jsonb,integer,text[],boolean) from public, anon, authenticated;
grant execute on function public.store_research_candidate(uuid,uuid,jsonb,integer,text[],boolean) to service_role;

-- The worker's cursor (which queries and pages are done), so a restart resumes.
create or replace function public.save_mission_research_state(_mission_id uuid, _company_id uuid, _state jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  update public.growth_missions set research_state = coalesce(_state, '{}'::jsonb), last_evaluated_at = now(), updated_at = now()
   where id = _mission_id and company_id = _company_id;
end; $$;
revoke all on function public.save_mission_research_state(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.save_mission_research_state(uuid,uuid,jsonb) to service_role;
