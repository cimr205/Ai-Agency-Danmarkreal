-- Policy-based autonomy for registered AI actions.
--
-- Until now every action proposed by the Operating Manager waited for a human
-- click. This adds standing permissions ("policies") that an owner or company
-- admin grants per action, with scope, limits, validity and an append-only
-- revision history. The server evaluates a policy deterministically when an
-- action is proposed and again, under a row lock, when it is claimed for
-- execution, so a revoked or expired policy stops queued work.
--
-- The existing validator, audit log and human approval path are unchanged:
-- an action without an allowing policy still waits for approval.
--
-- Rollback: drop function claim_ai_action_by_policy, evaluate_ai_action_policy,
-- revoke_ai_action_policy, grant_ai_action_policy, ai_policy_resource_allowed,
-- ai_policy_revisions_immutable; drop table ai_action_policy_revisions,
-- ai_action_policies, ai_action_catalog; alter table autopilot_actions drop
-- column policy_id, policy_version, policy_decision, executed_by_policy.

-- 1. Catalog of registered actions and how far autonomy may go for each.
-- Mirrors ACTIONS in supabase/functions/ai-operating-manager/index.ts
-- (src/test/action-policy-catalog.test.ts keeps the two in sync).
create table if not exists public.ai_action_catalog (
  action_name text primary key check (action_name ~ '^[a-z]+(\.[a-z_]+)+$'),
  category text not null,
  risk text not null check (risk in ('low', 'medium', 'high', 'critical')),
  autonomy text not null check (autonomy in ('grantable', 'prohibited')),
  resource_field text,
  amount_field text,
  discount_field text,
  requires_frequency_cap boolean not null default false,
  sensitive_scope text,
  description_key text not null,
  updated_at timestamptz not null default now()
);

insert into public.ai_action_catalog
  (action_name, category, risk, autonomy, resource_field, amount_field, discount_field, requires_frequency_cap, sensitive_scope, description_key)
values
  ('tasks.create',               'tasks',       'low',    'grantable',  null,          null,     null, false, null, 'tasksCreate'),
  ('tasks.complete',             'tasks',       'medium', 'grantable',  'task_id',     null,     null, false, null, 'tasksComplete'),
  ('crm.customer.create',        'crm',         'medium', 'grantable',  null,          null,     null, true,  null, 'crmCustomerCreate'),
  ('crm.customer.update',        'crm',         'medium', 'grantable',  'customer_id', null,     null, false, null, 'crmCustomerUpdate'),
  ('crm.lead.create',            'crm',         'medium', 'grantable',  null,          null,     null, true,  null, 'crmLeadCreate'),
  ('crm.lead.update',            'crm',         'medium', 'grantable',  'lead_id',     null,     null, false, null, 'crmLeadUpdate'),
  ('crm.lead.move_stage',        'crm',         'medium', 'grantable',  'lead_id',     null,     null, false, null, 'crmLeadMoveStage'),
  ('crm.deal.move_stage',        'crm',         'high',   'grantable',  'deal_id',     null,     null, true,  null, 'crmDealMoveStage'),
  ('crm.deal.create',            'crm',         'medium', 'grantable',  null,          'value',  null, true,  null, 'crmDealCreate'),
  ('calendar.event.create',      'calendar',    'medium', 'grantable',  null,          null,     null, true,  null, 'calendarEventCreate'),
  ('calendar.event.update',      'calendar',    'medium', 'grantable',  'event_id',    null,     null, false, null, 'calendarEventUpdate'),
  ('invoice.create',             'finance',     'high',   'grantable',  'customer_id', 'amount', null, true,  'finance', 'invoiceCreate'),
  ('marketing.campaign.create',  'marketing',   'medium', 'grantable',  null,          null,     null, true,  null, 'marketingCampaignCreate'),
  ('recruitment.position.create','recruitment', 'medium', 'grantable',  null,          null,     null, true,  'hr', 'recruitmentPositionCreate'),
  ('email.send',                 'email',       'high',   'grantable',  'to',          null,     null, true,  null, 'emailSend'),
  ('hr.employee.create',         'hr',          'high',   'prohibited', null,          null,     null, true,  'hr', 'hrEmployeeCreate'),
  ('hr.leave.review',            'hr',          'high',   'prohibited', 'request_id',  null,     null, true,  'hr', 'hrLeaveReview'),
  ('integration.tool.execute',   'integration', 'high',   'prohibited', 'integration_id', null,  null, true,  null, 'integrationToolExecute')
on conflict (action_name) do update set
  category = excluded.category, risk = excluded.risk, autonomy = excluded.autonomy,
  resource_field = excluded.resource_field, amount_field = excluded.amount_field,
  discount_field = excluded.discount_field, requires_frequency_cap = excluded.requires_frequency_cap,
  sensitive_scope = excluded.sensitive_scope, description_key = excluded.description_key, updated_at = now();

alter table public.ai_action_catalog enable row level security;
drop policy if exists "Authenticated read action catalog" on public.ai_action_catalog;
create policy "Authenticated read action catalog" on public.ai_action_catalog
  for select to authenticated using (true);

-- 2. Standing permissions. At most one active policy per tenant and action;
-- changing it bumps the version and writes a revision.
create table if not exists public.ai_action_policies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  action_name text not null references public.ai_action_catalog(action_name),
  status text not null default 'active' check (status in ('active', 'revoked')),
  version integer not null default 1 check (version > 0),
  allowed_resources text[] not null default '{}',
  max_amount numeric(14,2) check (max_amount is null or max_amount >= 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  max_per_day integer check (max_per_day is null or max_per_day between 1 and 10000),
  max_discount_pct numeric(5,2) check (max_discount_pct is null or max_discount_pct between 0 and 100),
  channel text,
  purpose text not null check (length(trim(purpose)) between 3 and 500),
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  granted_by uuid not null references auth.users(id),
  revoked_by uuid references auth.users(id),
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until is null or valid_until > valid_from),
  check (max_amount is null or currency is not null),
  check ((status = 'revoked') = (revoked_at is not null))
);

create unique index if not exists ai_action_policies_one_active
  on public.ai_action_policies(company_id, action_name) where status = 'active';
create index if not exists ai_action_policies_company_idx
  on public.ai_action_policies(company_id, status, action_name);

create table if not exists public.ai_action_policy_revisions (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.ai_action_policies(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  version integer not null,
  change text not null check (change in ('granted', 'updated', 'revoked')),
  snapshot jsonb not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  reason text,
  created_at timestamptz not null default now(),
  unique (policy_id, version, change)
);
create index if not exists ai_action_policy_revisions_policy_idx
  on public.ai_action_policy_revisions(company_id, policy_id, created_at desc);

create or replace function public.ai_policy_revisions_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Policy revisions are append-only' using errcode = '42501';
end; $$;
drop trigger if exists trg_ai_policy_revisions_immutable on public.ai_action_policy_revisions;
create trigger trg_ai_policy_revisions_immutable
  before update or delete on public.ai_action_policy_revisions
  for each row when (pg_trigger_depth() = 0)
  execute function public.ai_policy_revisions_immutable();

alter table public.ai_action_policies enable row level security;
alter table public.ai_action_policy_revisions enable row level security;

-- Members can see what the AI may do; nobody writes directly (RPCs only).
drop policy if exists "Members view action policies" on public.ai_action_policies;
create policy "Members view action policies" on public.ai_action_policies
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Members view action policy revisions" on public.ai_action_policy_revisions;
create policy "Members view action policy revisions" on public.ai_action_policy_revisions
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));

revoke insert, update, delete on public.ai_action_policies from anon, authenticated;
revoke insert, update, delete on public.ai_action_policy_revisions from anon, authenticated;
revoke insert, update, delete on public.ai_action_catalog from anon, authenticated;

-- 3. Trace which policy executed an action.
alter table public.autopilot_actions
  add column if not exists policy_id uuid references public.ai_action_policies(id) on delete set null,
  add column if not exists policy_version integer,
  add column if not exists policy_decision jsonb,
  add column if not exists executed_by_policy boolean not null default false;
create index if not exists autopilot_actions_policy_usage_idx
  on public.autopilot_actions(company_id, policy_id, last_attempt_at)
  where executed_by_policy;

-- 4. Grant / update a policy. Only a human owner or company admin, never the
-- service role: the AI runtime runs as service role and must not be able to
-- widen its own permissions.
create or replace function public.grant_ai_action_policy(
  _action_name text,
  _purpose text,
  _allowed_resources text[] default '{}',
  _max_amount numeric default null,
  _currency text default null,
  _max_per_day integer default null,
  _max_discount_pct numeric default null,
  _channel text default null,
  _valid_until timestamptz default null
) returns public.ai_action_policies
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid;
  v_catalog public.ai_action_catalog;
  v_existing public.ai_action_policies;
  v_policy public.ai_action_policies;
  v_resources text[];
begin
  if auth.role() <> 'authenticated' or v_user is null then
    raise exception 'Only a signed-in owner or admin can grant AI permissions' using errcode = '42501';
  end if;
  v_company := public.get_user_company_id(v_user);
  if v_company is null then
    raise exception 'No workspace' using errcode = '42501';
  end if;
  if not (public.has_role(v_user, 'owner') or public.is_company_admin(v_user)) then
    raise exception 'Only an owner or company admin can grant AI permissions' using errcode = '42501';
  end if;

  select * into v_catalog from public.ai_action_catalog where action_name = _action_name;
  if not found then
    raise exception 'Unknown action %', _action_name using errcode = '22023';
  end if;
  if v_catalog.autonomy = 'prohibited' then
    raise exception 'Action % can never run without a human approval', _action_name using errcode = '42501';
  end if;
  if v_catalog.requires_frequency_cap and _max_per_day is null then
    raise exception 'Action % needs a maximum per day', _action_name using errcode = '22023';
  end if;
  if v_catalog.amount_field is not null and (_max_amount is null or _currency is null) then
    raise exception 'Action % needs a maximum amount and currency', _action_name using errcode = '22023';
  end if;
  if _valid_until is not null and _valid_until <= now() then
    raise exception 'Valid until must be in the future' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct lower(trim(r))) filter (where nullif(trim(r), '') is not null), '{}')
    into v_resources from unnest(coalesce(_allowed_resources, '{}')) r;

  select * into v_existing from public.ai_action_policies
    where company_id = v_company and action_name = _action_name and status = 'active'
    for update;

  if found then
    update public.ai_action_policies set
      version = version + 1, allowed_resources = v_resources, max_amount = _max_amount,
      currency = upper(_currency), max_per_day = _max_per_day, max_discount_pct = _max_discount_pct,
      channel = nullif(trim(_channel), ''), purpose = trim(_purpose), valid_until = _valid_until,
      granted_by = v_user, updated_at = now()
    where id = v_existing.id returning * into v_policy;
    insert into public.ai_action_policy_revisions(policy_id, company_id, version, change, snapshot, actor_user_id)
      values (v_policy.id, v_company, v_policy.version, 'updated', to_jsonb(v_policy), v_user);
  else
    insert into public.ai_action_policies(
      company_id, action_name, allowed_resources, max_amount, currency, max_per_day,
      max_discount_pct, channel, purpose, valid_until, granted_by
    ) values (
      v_company, _action_name, v_resources, _max_amount, upper(_currency), _max_per_day,
      _max_discount_pct, nullif(trim(_channel), ''), trim(_purpose), _valid_until, v_user
    ) returning * into v_policy;
    insert into public.ai_action_policy_revisions(policy_id, company_id, version, change, snapshot, actor_user_id)
      values (v_policy.id, v_company, v_policy.version, 'granted', to_jsonb(v_policy), v_user);
  end if;

  perform public.emit_workspace_event(v_company, 'ai.policy.granted', 'control-room', 'ai_action_policy',
    v_policy.id::text, jsonb_build_object('action', _action_name, 'version', v_policy.version), v_user, null::text);
  return v_policy;
end; $$;

revoke all on function public.grant_ai_action_policy(text,text,text[],numeric,text,integer,numeric,text,timestamptz) from public, anon;
grant execute on function public.grant_ai_action_policy(text,text,text[],numeric,text,integer,numeric,text,timestamptz) to authenticated;

-- 5. Revoke. Owners/admins only; takes effect for every queued action because
-- the claim re-evaluates.
create or replace function public.revoke_ai_action_policy(_policy_id uuid, _reason text default null)
returns public.ai_action_policies
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_policy public.ai_action_policies;
begin
  if auth.role() <> 'authenticated' or v_user is null then
    raise exception 'Only a signed-in owner or admin can revoke AI permissions' using errcode = '42501';
  end if;
  if not (public.has_role(v_user, 'owner') or public.is_company_admin(v_user)) then
    raise exception 'Only an owner or company admin can revoke AI permissions' using errcode = '42501';
  end if;
  update public.ai_action_policies set
    status = 'revoked', revoked_at = now(), revoked_by = v_user,
    revoke_reason = nullif(trim(_reason), ''), updated_at = now()
  where id = _policy_id and company_id = public.get_user_company_id(v_user) and status = 'active'
  returning * into v_policy;
  if not found then
    raise exception 'Active policy not found' using errcode = 'P0002';
  end if;
  insert into public.ai_action_policy_revisions(policy_id, company_id, version, change, snapshot, actor_user_id, reason)
    values (v_policy.id, v_policy.company_id, v_policy.version, 'revoked', to_jsonb(v_policy), v_user, v_policy.revoke_reason);
  perform public.emit_workspace_event(v_policy.company_id, 'ai.policy.revoked', 'control-room', 'ai_action_policy',
    v_policy.id::text, jsonb_build_object('action', v_policy.action_name, 'version', v_policy.version), v_user, null::text);
  return v_policy;
end; $$;

revoke all on function public.revoke_ai_action_policy(uuid,text) from public, anon;
grant execute on function public.revoke_ai_action_policy(uuid,text) to authenticated;

-- 6. Deterministic evaluation. Returns
--   {decision: allow | require_approval | deny, reason, policy_id, policy_version, evaluated_at}
-- "deny" is only for actions that do not exist; everything else that is not
-- clearly allowed falls back to a human approval.
create or replace function public.ai_policy_resource_allowed(_allowed text[], _value text)
returns boolean language sql immutable as $$
  select coalesce(array_length(_allowed, 1), 0) = 0
    or (nullif(trim(_value), '') is not null and exists (
      select 1 from unnest(_allowed) a
      where lower(trim(_value)) = a or lower(trim(_value)) like '%@' || a
    ));
$$;

create or replace function public.evaluate_ai_action_policy(
  _company_id uuid,
  _action_name text,
  _input jsonb,
  _at timestamptz default now()
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_catalog public.ai_action_catalog;
  v_policy public.ai_action_policies;
  v_amount numeric;
  v_discount numeric;
  v_used integer;
  v_result jsonb;
begin
  if auth.role() <> 'service_role' and _company_id is distinct from public.get_user_company_id(auth.uid()) then
    raise exception 'Cross-workspace policy evaluation denied' using errcode = '42501';
  end if;

  select * into v_catalog from public.ai_action_catalog where action_name = _action_name;
  if not found then
    return jsonb_build_object('decision', 'deny', 'reason', 'unknown_action', 'evaluated_at', _at);
  end if;
  if v_catalog.autonomy = 'prohibited' then
    return jsonb_build_object('decision', 'require_approval', 'reason', 'prohibited_for_autonomy', 'evaluated_at', _at);
  end if;

  select * into v_policy from public.ai_action_policies
    where company_id = _company_id and action_name = _action_name and status = 'active';
  if not found then
    return jsonb_build_object('decision', 'require_approval', 'reason', 'no_policy', 'evaluated_at', _at);
  end if;

  v_result := jsonb_build_object('policy_id', v_policy.id, 'policy_version', v_policy.version, 'evaluated_at', _at);

  if _at < v_policy.valid_from or (v_policy.valid_until is not null and _at >= v_policy.valid_until) then
    return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'policy_not_valid_now');
  end if;

  if v_catalog.resource_field is not null
     and not public.ai_policy_resource_allowed(v_policy.allowed_resources, _input ->> v_catalog.resource_field) then
    return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'resource_not_allowed');
  end if;

  if v_catalog.amount_field is not null then
    if v_policy.max_amount is null then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'amount_cap_missing');
    end if;
    begin
      v_amount := (_input ->> v_catalog.amount_field)::numeric;
    exception when others then
      v_amount := null;
    end;
    if v_amount is null then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'amount_unknown');
    end if;
    if v_amount < 0 or v_amount > v_policy.max_amount then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'amount_over_limit');
    end if;
    if coalesce(upper(_input ->> 'currency'), v_policy.currency) <> v_policy.currency then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'currency_mismatch');
    end if;
  end if;

  if v_catalog.discount_field is not null and v_policy.max_discount_pct is not null then
    begin
      v_discount := (_input ->> v_catalog.discount_field)::numeric;
    exception when others then
      v_discount := null;
    end;
    if v_discount is not null and v_discount > v_policy.max_discount_pct then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'discount_over_limit');
    end if;
  end if;

  if v_catalog.requires_frequency_cap and v_policy.max_per_day is null then
    return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'frequency_cap_missing');
  end if;
  if v_policy.max_per_day is not null then
    select count(*) into v_used from public.autopilot_actions
      where company_id = _company_id and policy_id = v_policy.id and executed_by_policy
        and status in ('executing', 'completed', 'executed', 'failed')
        and last_attempt_at > _at - interval '24 hours';
    if v_used >= v_policy.max_per_day then
      return v_result || jsonb_build_object('decision', 'require_approval', 'reason', 'frequency_limit_reached', 'used_last_24h', v_used);
    end if;
  end if;

  return v_result || jsonb_build_object('decision', 'allow', 'reason', 'policy_allows');
end; $$;

revoke all on function public.evaluate_ai_action_policy(uuid,text,jsonb,timestamptz) from public, anon;
grant execute on function public.evaluate_ai_action_policy(uuid,text,jsonb,timestamptz) to authenticated, service_role;

-- 7. Claim for policy execution. Re-evaluates under a lock on the action and
-- the policy, so two workers cannot both use the last slot of a daily cap and
-- a policy revoked after proposal is honoured.
create or replace function public.claim_ai_action_by_policy(_action_id uuid, _company_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_action public.autopilot_actions;
  v_name text;
  v_decision jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  select * into v_action from public.autopilot_actions
    where id = _action_id and company_id = _company_id for update;
  if not found then
    raise exception 'Action not found' using errcode = 'P0002';
  end if;
  if v_action.status not in ('proposed', 'awaiting_approval') then
    return jsonb_build_object('claimed', false, 'decision', 'require_approval', 'reason', 'status_' || v_action.status);
  end if;

  v_name := coalesce(v_action.execution_function, v_action.action_type);
  -- Serialise all claims that could count against the same policy.
  perform pg_advisory_xact_lock(hashtextextended('ai_policy:' || _company_id::text || ':' || v_name, 0));
  v_decision := public.evaluate_ai_action_policy(_company_id, v_name, coalesce(v_action.execution_payload, v_action.payload, '{}'::jsonb), now());

  if v_decision ->> 'decision' <> 'allow' then
    update public.autopilot_actions set policy_decision = v_decision, updated_at = now() where id = v_action.id;
    return v_decision || jsonb_build_object('claimed', false);
  end if;

  update public.autopilot_actions set
    status = 'executing', executed_by_policy = true,
    policy_id = (v_decision ->> 'policy_id')::uuid,
    policy_version = (v_decision ->> 'policy_version')::integer,
    policy_decision = v_decision,
    approved_at = now(), attempt_count = attempt_count + 1, last_attempt_at = now(),
    failure_reason = null, updated_at = now()
  where id = v_action.id;

  return v_decision || jsonb_build_object('claimed', true);
end; $$;

revoke all on function public.claim_ai_action_by_policy(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_ai_action_by_policy(uuid,uuid) to service_role;
