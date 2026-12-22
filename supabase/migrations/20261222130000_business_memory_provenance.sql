-- Business memory with provenance and owner approval.
--
-- Extends the existing ai_company_memory (one row per tenant + type + key)
-- instead of adding a parallel store. Every important fact now carries its
-- source, confidence, validity, version and approval status. A fact only
-- becomes authoritative when an owner or admin confirms it; a correction
-- updates the fact in place (new version) instead of appending a contradiction.
-- An append-only version log keeps the history; facts can be exported (RLS
-- read) and deleted (forget_business_fact).
--
-- Memory classes (separate concerns from the brief):
--   business_fact  confirmed company information (services, prices, area …)
--   hard_policy    rules the AI must follow (min margin, max discount, contact rules)
--   observation    observations and hypotheses (never authoritative)
--   strategy       evaluated strategies / skills
-- Private conversation history and lead context stay in their own tables.
--
-- Rollback: drop functions import_business_analysis_facts, forget_business_fact,
-- correct_business_fact, confirm_business_facts, propose_business_fact,
-- ai_memory_versions_immutable; drop table ai_company_memory_versions; drop the
-- added columns from ai_company_memory.

alter table public.ai_company_memory
  add column if not exists memory_class text not null default 'observation',
  add column if not exists source_type text not null default 'system',
  add column if not exists source_ref text,
  add column if not exists valid_until timestamptz,
  add column if not exists version integer not null default 1,
  add column if not exists approval_status text not null default 'pending',
  add column if not exists pending_value jsonb,
  add column if not exists pending_source_type text,
  add column if not exists pending_source_ref text,
  add column if not exists approved_at timestamptz;

do $$ begin
  alter table public.ai_company_memory add constraint ai_company_memory_class_valid
    check (memory_class in ('business_fact', 'hard_policy', 'observation', 'strategy'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.ai_company_memory add constraint ai_company_memory_source_valid
    check (source_type in ('website', 'cvr', 'interview', 'owner', 'system', 'integration'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.ai_company_memory add constraint ai_company_memory_approval_valid
    check (approval_status in ('pending', 'confirmed', 'rejected'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.ai_company_memory add constraint ai_company_memory_version_positive check (version > 0);
exception when duplicate_object then null; end $$;

-- Existing confirmed rules keep their authority.
update public.ai_company_memory set approval_status = 'confirmed', approved_at = coalesce(approved_at, updated_at)
  where state = 'confirmed_rule' and approval_status = 'pending';

create index if not exists ai_company_memory_class_idx
  on public.ai_company_memory(company_id, memory_class, approval_status);

create table if not exists public.ai_company_memory_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  memory_type text not null,
  memory_key text not null,
  version integer not null,
  change text not null check (change in ('proposed', 'confirmed', 'corrected', 'rejected', 'forgotten')),
  value jsonb,
  source_type text,
  source_ref text,
  actor_user_id uuid references auth.users(id) on delete set null,
  -- clock_timestamp keeps the order of several steps inside one transaction.
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ai_company_memory_versions_idx
  on public.ai_company_memory_versions(company_id, memory_type, memory_key, created_at desc);

create or replace function public.ai_memory_versions_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Memory history is append-only' using errcode = '42501';
end; $$;
drop trigger if exists trg_ai_memory_versions_immutable on public.ai_company_memory_versions;
create trigger trg_ai_memory_versions_immutable
  before update or delete on public.ai_company_memory_versions
  for each row when (pg_trigger_depth() = 0)
  execute function public.ai_memory_versions_immutable();

alter table public.ai_company_memory_versions enable row level security;
drop policy if exists "Members view memory history" on public.ai_company_memory_versions;
create policy "Members view memory history" on public.ai_company_memory_versions
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.ai_company_memory_versions from anon, authenticated;
revoke insert, update, delete on public.ai_company_memory from anon, authenticated;

create or replace function public.ai_memory_caller_company(_company_id uuid, _require_admin boolean)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_company uuid;
begin
  if auth.role() = 'service_role' then
    if _require_admin then
      raise exception 'Only a signed-in owner or admin can confirm business facts' using errcode = '42501';
    end if;
    if _company_id is null then raise exception 'company_id required' using errcode = '22023'; end if;
    return _company_id;
  end if;
  v_company := public.get_user_company_id(auth.uid());
  if v_company is null or (_company_id is not null and _company_id <> v_company) then
    raise exception 'Cross-workspace memory access denied' using errcode = '42501';
  end if;
  if _require_admin and not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or company admin can confirm business facts' using errcode = '42501';
  end if;
  return v_company;
end; $$;
revoke all on function public.ai_memory_caller_company(uuid, boolean) from public, anon, authenticated;

-- Propose a fact. New facts start pending. A proposal never overwrites a
-- confirmed value: it is parked in pending_value until the owner decides.
create or replace function public.propose_business_fact(
  _key text,
  _value jsonb,
  _memory_class text default 'business_fact',
  _source_type text default 'interview',
  _source_ref text default null,
  _confidence numeric default 1,
  _valid_until timestamptz default null,
  _company_id uuid default null
) returns public.ai_company_memory
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(_company_id, false);
  v_type text;
  v_row public.ai_company_memory;
begin
  if _key !~ '^[a-z][a-z0-9_.]{1,80}$' then
    raise exception 'Invalid fact key' using errcode = '22023';
  end if;
  if _value is null or _value = 'null'::jsonb or octet_length(_value::text) > 20000 then
    raise exception 'A fact needs a value of at most 20 kB' using errcode = '22023';
  end if;
  v_type := case _memory_class
    when 'hard_policy' then 'operating_rule'
    when 'strategy' then 'workflow_knowledge'
    when 'observation' then 'learned_pattern'
    else 'company_profile' end;

  select * into v_row from public.ai_company_memory
    where company_id = v_company and memory_type = v_type and memory_key = _key for update;

  if not found then
    insert into public.ai_company_memory(
      company_id, memory_type, memory_key, value, source, confidence, state, created_by,
      memory_class, source_type, source_ref, valid_until, approval_status
    ) values (
      v_company, v_type, _key, _value, _source_type, least(greatest(coalesce(_confidence, 1), 0), 1), 'observation', auth.uid(),
      _memory_class, _source_type, left(_source_ref, 500), _valid_until, 'pending'
    ) returning * into v_row;
  elsif v_row.approval_status = 'confirmed' then
    if v_row.value = _value then return v_row; end if;
    update public.ai_company_memory set pending_value = _value, pending_source_type = _source_type,
      pending_source_ref = left(_source_ref, 500), updated_at = now()
      where id = v_row.id returning * into v_row;
  else
    update public.ai_company_memory set value = _value, source = _source_type, source_type = _source_type,
      source_ref = left(_source_ref, 500), confidence = least(greatest(coalesce(_confidence, 1), 0), 1),
      valid_until = _valid_until, memory_class = _memory_class, approval_status = 'pending', updated_at = now()
      where id = v_row.id returning * into v_row;
  end if;

  insert into public.ai_company_memory_versions(company_id, memory_type, memory_key, version, change, value, source_type, source_ref, actor_user_id)
    values (v_company, v_type, _key, v_row.version, 'proposed', _value, _source_type, left(_source_ref, 500), auth.uid());
  return v_row;
end; $$;
revoke all on function public.propose_business_fact(text,jsonb,text,text,text,numeric,timestamptz,uuid) from public, anon;
grant execute on function public.propose_business_fact(text,jsonb,text,text,text,numeric,timestamptz,uuid) to authenticated, service_role;

-- Owner confirms facts (after reading the summary). Pending changes to a
-- confirmed fact replace it with a new version.
create or replace function public.confirm_business_facts(_ids uuid[])
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(null, true);
  v_row public.ai_company_memory;
  v_count integer := 0;
begin
  for v_row in select * from public.ai_company_memory
      where company_id = v_company and id = any(_ids)
        and (approval_status <> 'confirmed' or pending_value is not null)
      for update
  loop
    update public.ai_company_memory set
      value = coalesce(pending_value, value),
      source_type = coalesce(pending_source_type, source_type),
      source = coalesce(pending_source_type, source),
      source_ref = case when pending_value is not null then pending_source_ref else source_ref end,
      pending_value = null, pending_source_type = null, pending_source_ref = null,
      version = case when approval_status = 'confirmed' then version + 1 else version end,
      approval_status = 'confirmed', state = 'confirmed_rule',
      confirmed_by = auth.uid(), approved_at = now(), updated_at = now()
    where id = v_row.id returning * into v_row;
    insert into public.ai_company_memory_versions(company_id, memory_type, memory_key, version, change, value, source_type, source_ref, actor_user_id)
      values (v_company, v_row.memory_type, v_row.memory_key, v_row.version, 'confirmed', v_row.value, v_row.source_type, v_row.source_ref, auth.uid());
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.confirm_business_facts(uuid[]) from public, anon;
grant execute on function public.confirm_business_facts(uuid[]) to authenticated;

-- Owner corrects a fact: the value is replaced (new version) and confirmed,
-- with the owner as source. E.g. a corrected price becomes a confirmed fact.
create or replace function public.correct_business_fact(_id uuid, _value jsonb, _valid_until timestamptz default null)
returns public.ai_company_memory
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(null, true);
  v_row public.ai_company_memory;
begin
  if _value is null or _value = 'null'::jsonb or octet_length(_value::text) > 20000 then
    raise exception 'A fact needs a value of at most 20 kB' using errcode = '22023';
  end if;
  update public.ai_company_memory set
    value = _value, source = 'owner', source_type = 'owner', source_ref = null, confidence = 1,
    valid_until = _valid_until, pending_value = null, pending_source_type = null, pending_source_ref = null,
    version = version + 1, approval_status = 'confirmed', state = 'confirmed_rule',
    confirmed_by = auth.uid(), approved_at = now(), updated_at = now()
  where id = _id and company_id = v_company returning * into v_row;
  if not found then raise exception 'Fact not found' using errcode = 'P0002'; end if;
  insert into public.ai_company_memory_versions(company_id, memory_type, memory_key, version, change, value, source_type, actor_user_id)
    values (v_company, v_row.memory_type, v_row.memory_key, v_row.version, 'corrected', _value, 'owner', auth.uid());
  return v_row;
end; $$;
revoke all on function public.correct_business_fact(uuid,jsonb,timestamptz) from public, anon;
grant execute on function public.correct_business_fact(uuid,jsonb,timestamptz) to authenticated;

-- Reject a pending fact or a pending change.
create or replace function public.reject_business_fact(_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(null, true);
  v_row public.ai_company_memory;
begin
  select * into v_row from public.ai_company_memory where id = _id and company_id = v_company for update;
  if not found then raise exception 'Fact not found' using errcode = 'P0002'; end if;
  if v_row.approval_status = 'confirmed' then
    update public.ai_company_memory set pending_value = null, pending_source_type = null, pending_source_ref = null, updated_at = now()
      where id = _id;
  else
    update public.ai_company_memory set approval_status = 'rejected', updated_at = now() where id = _id;
  end if;
  insert into public.ai_company_memory_versions(company_id, memory_type, memory_key, version, change, value, actor_user_id)
    values (v_company, v_row.memory_type, v_row.memory_key, v_row.version, 'rejected', coalesce(v_row.pending_value, v_row.value), auth.uid());
end; $$;
revoke all on function public.reject_business_fact(uuid) from public, anon;
grant execute on function public.reject_business_fact(uuid) to authenticated;

-- Right to erasure for a single fact.
create or replace function public.forget_business_fact(_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(null, true);
  v_row public.ai_company_memory;
begin
  delete from public.ai_company_memory where id = _id and company_id = v_company returning * into v_row;
  if not found then raise exception 'Fact not found' using errcode = 'P0002'; end if;
  insert into public.ai_company_memory_versions(company_id, memory_type, memory_key, version, change, actor_user_id)
    values (v_company, v_row.memory_type, v_row.memory_key, v_row.version, 'forgotten', auth.uid());
end; $$;
revoke all on function public.forget_business_fact(uuid) from public, anon;
grant execute on function public.forget_business_fact(uuid) to authenticated;

-- Turn a finished website analysis of this tenant into pending website facts,
-- each with the pages it came from. Nothing becomes authoritative here.
create or replace function public.import_business_analysis_facts(_analysis_id uuid)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.ai_memory_caller_company(null, false);
  v_analysis public.business_analyses;
  v_field text;
  v_value jsonb;
  v_sources jsonb;
  v_count integer := 0;
begin
  select * into v_analysis from public.business_analyses
    where id = _analysis_id and (company_id = v_company or (company_id is null and user_id = auth.uid()));
  if not found or v_analysis.status <> 'done' or v_analysis.profile is null then
    raise exception 'Finished analysis not found' using errcode = 'P0002';
  end if;
  for v_field, v_value in select key, value from jsonb_each(v_analysis.profile)
    where key in ('one_liner','description','industry','services','target_industries','target_company_size',
                  'target_regions','target_roles','pain_points','usp','value_proposition','tone','language',
                  'competitors','reference_customers')
  loop
    continue when v_value is null or v_value = 'null'::jsonb or v_value = '[]'::jsonb or v_value = '""'::jsonb;
    v_sources := v_analysis.profile -> 'sources' -> v_field;
    perform public.propose_business_fact(
      'profile.' || v_field, v_value, 'business_fact', 'website',
      left(coalesce((select string_agg(s, ' ') from jsonb_array_elements_text(coalesce(v_sources, '[]'::jsonb)) s), v_analysis.website), 500),
      0.7, null, null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.import_business_analysis_facts(uuid) from public, anon;
grant execute on function public.import_business_analysis_facts(uuid) to authenticated;
