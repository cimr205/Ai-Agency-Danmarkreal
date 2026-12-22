-- Sales journeys: the connective tissue between research, inbound, outreach,
-- booking, closing and payment. One journey per lead (company + customer),
-- whatever channel it came from. Stages move forward deterministically from
-- records that already exist (CRM, contact bases, emails, meetings, quotes,
-- acceptances, invoices, payments); the AI never sets a stage by claiming it.
-- Each stage has a planned next action. Workers claim due journeys fairly
-- across tenants under a lease, and every side effect passes the owner's
-- policy through autopilot_actions; anything not allowed becomes a concrete
-- Control Room request and the journey waits for that decision only.
--
-- Rollback: drop the triggers journey_* on customers, mission_lead_candidates,
-- contact_bases, emails, quotes, quote_acceptances, invoices; drop functions
-- in this file; drop tables control_room_requests, sales_journey_runs,
-- sales_journey_steps, sales_journeys, sales_autopilot_settings.

-- What the closer needs to know before quoting, and whether a meeting or an
-- inspection comes first. Approved objection answers are owner text, not AI text.
alter table public.tenant_offers
  add column if not exists requires_meeting boolean not null default false,
  add column if not exists required_needs text[] not null default '{}',
  add column if not exists objection_answers jsonb not null default '{}'::jsonb;

create table if not exists public.sales_autopilot_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  paused boolean not null default false,
  disabled_channels text[] not null default '{}',
  follow_up_days integer not null default 3 check (follow_up_days between 1 and 30),
  max_follow_ups integer not null default 2 check (max_follow_ups between 0 and 5),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.sales_journeys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  mission_id uuid references public.growth_missions(id) on delete set null,
  channel text not null,
  stage text not null check (stage in (
    'discovered', 'researched', 'qualified', 'contact_eligible', 'outreach_planned', 'attempted', 'responded',
    'needs_known', 'meeting_booked', 'opportunity', 'quote_draft', 'quote_sent', 'negotiating', 'accepted',
    'invoiced', 'payment_pending', 'paid',
    'disqualified', 'opted_out', 'rejected', 'expired', 'payment_failed', 'refunded', 'lost')),
  offer_id uuid references public.tenant_offers(id) on delete set null,
  needs jsonb not null default '{}'::jsonb,
  quote_id uuid references public.quotes(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,
  meeting_id uuid,
  strategy_key text,
  strategy_version integer,
  strategy_arm text check (strategy_arm is null or strategy_arm in ('control', 'candidate')),
  follow_ups_sent integer not null default 0,
  next_action text,
  next_action_at timestamptz,
  blocked_reason text,
  lease_owner text,
  lease_until timestamptz,
  attempts integer not null default 0,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  stage_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, customer_id)
);
create index if not exists sales_journeys_due_idx on public.sales_journeys(next_action_at)
  where next_action is not null and blocked_reason is null;
create index if not exists sales_journeys_company_stage_idx on public.sales_journeys(company_id, stage);

create table if not exists public.sales_journey_steps (
  id bigint generated always as identity primary key,
  journey_id uuid not null references public.sales_journeys(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  from_stage text,
  to_stage text not null,
  action text not null,
  actor text not null check (actor in ('ai', 'owner', 'customer', 'system', 'provider')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sales_journey_steps_journey_idx on public.sales_journey_steps(journey_id, id);

-- One row per claimed action: due time, claim time and outcome make the
-- latency and retry behaviour measurable.
create table if not exists public.sales_journey_runs (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.sales_journeys(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  action text not null,
  worker text not null,
  attempt integer not null,
  due_at timestamptz not null,
  claimed_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text check (outcome is null or outcome in ('done', 'waiting', 'retry', 'blocked', 'skipped', 'dead_letter')),
  error_class text check (error_class is null or error_class in ('validation', 'auth', 'provider', 'timeout', 'model', 'data', 'policy', 'regression', 'unknown')),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists sales_journey_runs_journey_idx on public.sales_journey_runs(journey_id, claimed_at desc);

create table if not exists public.control_room_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  journey_id uuid references public.sales_journeys(id) on delete cascade,
  mission_id uuid references public.growth_missions(id) on delete set null,
  autopilot_action_id uuid references public.autopilot_actions(id) on delete set null,
  kind text not null check (kind in ('permission', 'missing_fact', 'escalation', 'dead_letter')),
  action_name text,
  title text not null check (char_length(title) between 3 and 200),
  why text not null,
  data_basis jsonb not null default '{}'::jsonb,
  uncertainty text,
  recipient text,
  amount numeric(14,2),
  currency text,
  consequence_accept text,
  consequence_reject text,
  safe_alternative text,
  fact_key text check (fact_key is null or fact_key ~ '^[a-z][a-z0-9_.]{1,80}$'),
  dedupe_key text not null,
  status text not null default 'open' check (status in ('open', 'approved_once', 'rule_granted', 'corrected', 'rejected', 'expired')),
  decision jsonb,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists control_room_requests_open_uidx on public.control_room_requests(company_id, dedupe_key) where status = 'open';
create index if not exists control_room_requests_company_idx on public.control_room_requests(company_id, status, created_at desc);

alter table public.sales_autopilot_settings enable row level security;
alter table public.sales_journeys enable row level security;
alter table public.sales_journey_steps enable row level security;
alter table public.sales_journey_runs enable row level security;
alter table public.control_room_requests enable row level security;
do $$
declare t text;
begin
  foreach t in array array['sales_autopilot_settings', 'sales_journeys', 'sales_journey_steps', 'sales_journey_runs', 'control_room_requests'] loop
    execute format('drop policy if exists "members read own company" on public.%I', t);
    execute format('create policy "members read own company" on public.%I for select to authenticated using (company_id = public.get_user_company_id(auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ── stage model ──────────────────────────────────────────────────────────
create or replace function public.journey_stage_rank(_stage text)
returns integer language sql immutable as $$
  select case _stage
    when 'discovered' then 0 when 'researched' then 1 when 'qualified' then 2 when 'contact_eligible' then 3
    when 'outreach_planned' then 4 when 'attempted' then 5 when 'responded' then 6 when 'needs_known' then 7
    when 'meeting_booked' then 8 when 'opportunity' then 9 when 'quote_draft' then 10 when 'quote_sent' then 11
    when 'negotiating' then 12 when 'accepted' then 13 when 'invoiced' then 14 when 'payment_pending' then 15
    when 'paid' then 16 else null end;
$$;

create or replace function public.journey_transition_allowed(_from text, _to text, _actor text)
returns boolean language sql immutable as $$
  select case
    when _from = _to then false
    -- Terminal for the AI. A new inquiry from the person reopens the dialogue.
    when _from in ('opted_out', 'disqualified', 'lost') then _to = 'responded' and _actor = 'customer'
    when _from = 'refunded' then false
    when _from = 'paid' then _to = 'refunded'
    when _from in ('rejected', 'expired') then _to in ('negotiating', 'quote_draft', 'quote_sent', 'accepted', 'lost')
                                              or (_to = 'responded' and _actor = 'customer')
    when _from = 'payment_failed' then _to in ('payment_pending', 'paid', 'lost')
    when _to in ('disqualified', 'opted_out', 'lost') then true
    when _to in ('rejected', 'expired') then _from in ('quote_sent', 'negotiating')
    when _to = 'payment_failed' then _from in ('invoiced', 'payment_pending')
    when _to = 'refunded' then false
    -- A revised quote during negotiation is part of negotiating, not a step back.
    else public.journey_stage_rank(_to) > public.journey_stage_rank(_from)
  end;
$$;

-- The next action follows from the stage alone (plus settings); it is data,
-- so the worker, the UI and the tests read the same plan.
create or replace function public.journey_plan(_j public.sales_journeys)
returns table(action text, due_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_settings public.sales_autopilot_settings;
  v_requires_meeting boolean := false;
  v_meeting_end timestamptz;
begin
  select * into v_settings from public.sales_autopilot_settings where company_id = _j.company_id;
  if _j.offer_id is not null then
    select coalesce(requires_meeting, false) into v_requires_meeting from public.tenant_offers where id = _j.offer_id;
  end if;
  action := null; due_at := now();
  case _j.stage
    when 'discovered', 'researched' then action := 'research.qualify';
    when 'qualified' then action := 'outreach.plan';
    when 'contact_eligible', 'outreach_planned' then action := 'outreach.send';
    when 'attempted' then
      if _j.follow_ups_sent < coalesce(v_settings.max_follow_ups, 2) then
        action := 'outreach.follow_up';
        -- The tested playbook decides the follow-up timing when it sets one.
        due_at := coalesce(_j.last_outbound_at, now()) + make_interval(days => coalesce(
          (select (g.params ->> 'follow_up_days')::integer from public.growth_strategies g
            where g.company_id = _j.company_id and g.key = coalesce(_j.strategy_key, 'sales.playbook') and g.version = _j.strategy_version),
          v_settings.follow_up_days, 3));
      end if;
    when 'responded', 'negotiating' then action := 'closer.reply';
    when 'needs_known' then action := case when v_requires_meeting then 'booking.propose' else 'quote.create' end;
    when 'meeting_booked' then
      action := 'booking.follow_up';
      if _j.meeting_id is not null then
        execute 'select ends_at from public.meetings where id = $1' into v_meeting_end using _j.meeting_id;
      end if;
      due_at := coalesce(v_meeting_end, now());
    when 'opportunity' then action := 'quote.create';
    when 'quote_draft' then action := 'quote.send';
    when 'quote_sent' then action := 'closer.quote_follow_up'; due_at := now() + interval '3 days';
    when 'accepted' then action := 'invoice.create';
    when 'invoiced' then action := 'payment.request';
    when 'payment_pending', 'payment_failed' then action := 'payment.reconcile'; due_at := now() + interval '1 day';
    when 'paid' then action := 'learning.record';
    else action := null;
  end case;
  return next;
end; $$;
revoke all on function public.journey_plan(public.sales_journeys) from public, anon, authenticated;

-- Internal: move a journey and log why. Returns the new stage or null when
-- the event does not move it (already past it, or not allowed).
create or replace function public.journey_apply(
  _journey_id uuid, _to text, _action text, _actor text, _evidence jsonb default '{}'::jsonb
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_j public.sales_journeys;
  v_from text;
  v_plan record;
begin
  select * into v_j from public.sales_journeys where id = _journey_id for update;
  if not found then return null; end if;
  if not public.journey_transition_allowed(v_j.stage, _to, _actor) then return null; end if;
  v_from := v_j.stage;
  v_j.stage := _to;
  select * into v_plan from public.journey_plan(v_j);
  update public.sales_journeys set
    stage = _to, stage_changed_at = now(), updated_at = now(), attempts = 0,
    next_action = v_plan.action, next_action_at = v_plan.due_at,
    -- A new stage is a new situation: an older wait no longer applies.
    blocked_reason = null
  where id = _journey_id;
  insert into public.sales_journey_steps(journey_id, company_id, from_stage, to_stage, action, actor, evidence)
  values (_journey_id, v_j.company_id, v_from, _to, _action, _actor, coalesce(_evidence, '{}'::jsonb));
  perform public.emit_workspace_event(v_j.company_id, 'journey.stage_changed', 'sales-journey', 'sales_journey', _journey_id::text,
    jsonb_build_object('to', _to, 'action', _action, 'actor', _actor, 'customer_id', v_j.customer_id, 'mission_id', v_j.mission_id),
    null::uuid, 'journey:' || _journey_id || ':' || _to || ':' || coalesce(_evidence ->> 'ref', _action));
  return _to;
end; $$;
revoke all on function public.journey_apply(uuid,text,text,text,jsonb) from public, anon, authenticated;

create or replace function public.journey_for_customer(
  _company_id uuid, _customer_id uuid, _channel text, _stage text, _mission_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_j public.sales_journeys; v_plan record;
begin
  select id into v_id from public.sales_journeys where company_id = _company_id and customer_id = _customer_id;
  if v_id is not null then return v_id; end if;
  v_j.company_id := _company_id; v_j.stage := _stage; v_j.follow_ups_sent := 0;
  select * into v_plan from public.journey_plan(v_j);
  insert into public.sales_journeys(company_id, customer_id, mission_id, channel, stage, next_action, next_action_at)
  values (_company_id, _customer_id, _mission_id, _channel, _stage, v_plan.action, v_plan.due_at)
  on conflict (company_id, customer_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.sales_journeys where company_id = _company_id and customer_id = _customer_id;
  else
    insert into public.sales_journey_steps(journey_id, company_id, from_stage, to_stage, action, actor, evidence)
    values (v_id, _company_id, null, _stage, 'journey.opened', 'system', jsonb_build_object('channel', _channel));
    perform public.emit_workspace_event(_company_id, 'journey.opened', 'sales-journey', 'sales_journey', v_id::text,
      jsonb_build_object('channel', _channel, 'stage', _stage, 'customer_id', _customer_id, 'mission_id', _mission_id),
      null::uuid, 'journey-open:' || v_id);
  end if;
  return v_id;
end; $$;
revoke all on function public.journey_for_customer(uuid,uuid,text,text,uuid) from public, anon, authenticated;

create or replace function public.journey_event(
  _company_id uuid, _customer_id uuid, _to text, _action text, _actor text, _evidence jsonb default '{}'::jsonb, _channel text default 'crm'
) returns text
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if _customer_id is null then return null; end if;
  v_id := public.journey_for_customer(_company_id, _customer_id, _channel, _to);
  return public.journey_apply(v_id, _to, _action, _actor, _evidence);
end; $$;
revoke all on function public.journey_event(uuid,uuid,text,text,text,jsonb,text) from public, anon, authenticated;

-- ── bridges from existing records ────────────────────────────────────────
create or replace function public.trg_journey_on_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_stage text; v_channel text;
begin
  if new.record_type is distinct from 'lead' then return new; end if;
  v_channel := coalesce(nullif(new.acquisition_source, ''), 'crm');
  v_stage := case
    when v_channel = 'research' then 'qualified'
    when v_channel in ('website_form', 'meta', 'meta_lead_ads', 'social_comment', 'gmail', 'inbound') then 'responded'
    else 'discovered' end;
  perform public.journey_for_customer(new.company_id, new.id, v_channel, v_stage,
    case when (new.attribution ->> 'mission_id') ~ '^[0-9a-f-]{36}$' then (new.attribution ->> 'mission_id')::uuid end);
  return new;
end; $$;
drop trigger if exists journey_on_customer on public.customers;
create trigger journey_on_customer after insert on public.customers
  for each row execute function public.trg_journey_on_customer();

create or replace function public.trg_journey_on_candidate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.customer_id is not null then
    update public.sales_journeys set mission_id = coalesce(mission_id, new.mission_id), updated_at = now()
     where company_id = new.company_id and customer_id = new.customer_id;
  end if;
  return new;
end; $$;
drop trigger if exists journey_on_candidate on public.mission_lead_candidates;
create trigger journey_on_candidate after insert or update of customer_id on public.mission_lead_candidates
  for each row execute function public.trg_journey_on_candidate();

create or replace function public.trg_journey_on_contact_basis() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid := new.customer_id;
begin
  if v_customer is null and new.normalized_email is not null then
    select id into v_customer from public.customers
     where company_id = new.company_id and normalized_email = new.normalized_email
     order by created_at limit 1;
  end if;
  if v_customer is null then return new; end if;
  if not exists (select 1 from public.sales_journeys where company_id = new.company_id and customer_id = v_customer) then
    return new;
  end if;
  if new.withdrawn_at is not null then
    perform public.journey_event(new.company_id, v_customer, 'opted_out', 'contact.withdrawn', 'customer',
      jsonb_build_object('ref', 'basis:' || new.id, 'reason', new.withdrawn_reason));
  elsif tg_op = 'INSERT' then
    -- Only an existing journey moves; a basis alone does not open one.
    perform public.journey_event(new.company_id, v_customer, 'contact_eligible', 'contact.basis_recorded', 'system',
      jsonb_build_object('ref', 'basis:' || new.id, 'basis', new.basis, 'channel', new.channel));
  end if;
  return new;
end; $$;
drop trigger if exists journey_on_contact_basis on public.contact_bases;
create trigger journey_on_contact_basis after insert or update of withdrawn_at on public.contact_bases
  for each row execute function public.trg_journey_on_contact_basis();

-- Runs after the compliance trigger on emails (trigger names fire in order),
-- so a STOP reply has already withdrawn the basis and is not reopened here.
create or replace function public.trg_journey_on_email() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := new.customer_id;
  v_journey public.sales_journeys;
begin
  if v_customer is null and new.direction = 'inbound' and new.from_address is not null then
    select id into v_customer from public.customers
     where company_id = new.company_id and normalized_email = lower(trim(new.from_address))
     order by created_at limit 1;
  end if;
  if v_customer is null then return new; end if;
  select * into v_journey from public.sales_journeys where company_id = new.company_id and customer_id = v_customer;
  if not found then return new; end if;

  if new.direction = 'outbound' then
    update public.sales_journeys set last_outbound_at = now(), updated_at = now() where id = v_journey.id;
    perform public.journey_apply(v_journey.id, 'attempted', 'outreach.sent', 'ai', jsonb_build_object('ref', 'email:' || new.id));
  elsif new.direction = 'inbound' then
    if v_journey.stage = 'opted_out' then return new; end if;
    update public.sales_journeys set last_inbound_at = now(), updated_at = now() where id = v_journey.id;
    if public.journey_apply(v_journey.id, 'responded', 'customer.replied', 'customer', jsonb_build_object('ref', 'email:' || new.id)) is null then
      -- Already in dialogue: the closer answers this message now.
      update public.sales_journeys set next_action = 'closer.reply', next_action_at = now(), blocked_reason = null, attempts = 0, updated_at = now()
       where id = v_journey.id and stage not in ('paid', 'refunded', 'lost', 'disqualified', 'opted_out');
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists zz_journey_on_email on public.emails;
create trigger zz_journey_on_email after insert on public.emails
  for each row execute function public.trg_journey_on_email();

create or replace function public.trg_journey_on_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid := coalesce(new.customer_id, new.lead_id); v_id uuid;
begin
  if v_customer is null then return new; end if;
  select id into v_id from public.sales_journeys where company_id = new.company_id and customer_id = v_customer;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id;
    if public.journey_apply(v_id, 'quote_draft', 'quote.created', 'ai', jsonb_build_object('ref', 'quote:' || new.id)) is null then
      -- A revised quote during negotiation: it still has to be sent.
      update public.sales_journeys set next_action = 'quote.send', next_action_at = now(), updated_at = now()
       where id = v_id and stage in ('negotiating', 'rejected', 'expired');
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'sent' then
      if public.journey_apply(v_id, 'quote_sent', 'quote.sent', 'ai', jsonb_build_object('ref', 'quote:' || new.id)) is null then
        update public.sales_journeys set next_action = 'closer.quote_follow_up', next_action_at = now() + interval '3 days', updated_at = now()
         where id = v_id and stage = 'negotiating';
      end if;
    elsif new.status in ('rejected', 'expired') then
      perform public.journey_apply(v_id, new.status, 'quote.' || new.status, 'customer', jsonb_build_object('ref', 'quote:' || new.id));
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists journey_on_quote on public.quotes;
create trigger journey_on_quote after insert or update of status on public.quotes
  for each row execute function public.trg_journey_on_quote();

create or replace function public.trg_journey_on_acceptance() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes;
begin
  select * into v_q from public.quotes where id = new.quote_id;
  perform public.journey_event(v_q.company_id, coalesce(v_q.customer_id, v_q.lead_id), 'accepted', 'quote.accepted', 'customer',
    jsonb_build_object('ref', 'acceptance:' || new.id, 'quote_id', new.quote_id));
  return new;
end; $$;
drop trigger if exists journey_on_acceptance on public.quote_acceptances;
create trigger journey_on_acceptance after insert on public.quote_acceptances
  for each row execute function public.trg_journey_on_acceptance();

create or replace function public.trg_journey_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_mission uuid;
begin
  select id, mission_id into v_id, v_mission from public.sales_journeys
   where company_id = new.company_id and customer_id = new.customer_id;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    update public.sales_journeys set invoice_id = new.id, updated_at = now() where id = v_id;
    perform public.journey_apply(v_id, 'invoiced', 'invoice.created', 'ai', jsonb_build_object('ref', 'invoice:' || new.id));
  elsif new.status::text is distinct from old.status::text then
    if new.status::text = 'paid' then
      -- Paid means a completed payment row made the invoice paid; nothing else sets it.
      perform public.journey_apply(v_id, 'paid', 'payment.completed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id, 'amount', new.amount));
    elsif old.status::text = 'paid' then
      perform public.journey_apply(v_id, 'refunded', 'payment.reversed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id));
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists journey_on_invoice on public.invoices;
create trigger journey_on_invoice after insert or update of status on public.invoices
  for each row execute function public.trg_journey_on_invoice();

-- ── worker contract ──────────────────────────────────────────────────────
-- Fair claim: at most _per_tenant due journeys per company per call, oldest
-- first across companies, skipping paused companies, inactive missions and
-- disabled channels. Returns the claimed journeys with their run id.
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
         and (m.id is null or m.status = 'active')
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
revoke all on function public.claim_due_journeys(text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_due_journeys(text,integer,integer,integer) to service_role;

-- Finish a claimed run. 'done': the action happened; the stage triggers have
-- already planned the next action unless _next_action overrides it, and an
-- unchanged action is cleared so nothing loops. 'waiting': nothing to do
-- until an event arrives. 'retry': backoff; after 5 attempts the journey is
-- parked as a dead letter with a Control Room request. 'blocked': parked with
-- a reason (a Control Room request should already exist).
create or replace function public.complete_journey_run(
  _run_id uuid, _worker text, _outcome text, _detail jsonb default '{}'::jsonb,
  _error_class text default null, _retry_seconds integer default null, _next_action text default null,
  _next_at timestamptz default null, _blocked_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run public.sales_journey_runs; v_j public.sales_journeys; v_dead boolean := false; v_newer boolean;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_run from public.sales_journey_runs where id = _run_id for update;
  if not found then raise exception 'Run not found' using errcode = 'P0002'; end if;
  if v_run.worker <> _worker then raise exception 'Run belongs to another worker' using errcode = '42501'; end if;
  if v_run.finished_at is not null then return jsonb_build_object('replay', true, 'outcome', v_run.outcome); end if;
  select * into v_j from public.sales_journeys where id = v_run.journey_id for update;
  -- Something newer (a customer message, an owner decision, a new contact basis)
  -- replanned the journey while this run worked: its failure or block is stale
  -- and must not overwrite the newer plan.
  v_newer := v_j.next_action_at > v_run.claimed_at;
  if v_newer and _outcome in ('retry', 'blocked') then
    update public.sales_journey_runs set finished_at = now(), outcome = 'skipped', error_class = _error_class,
           detail = coalesce(_detail, '{}'::jsonb) || jsonb_build_object('superseded', true, 'reported', _outcome, 'blocked_reason', _blocked_reason)
     where id = _run_id;
    update public.sales_journeys set lease_owner = null, lease_until = null, updated_at = now() where id = v_j.id;
    return jsonb_build_object('outcome', 'skipped', 'superseded', true);
  end if;
  if _outcome = 'retry' and v_j.attempts >= 5 then v_dead := true; end if;

  update public.sales_journey_runs set finished_at = now(), outcome = case when v_dead then 'dead_letter' else _outcome end,
         error_class = _error_class, detail = coalesce(_detail, '{}'::jsonb)
   where id = _run_id;

  if _outcome = 'done' then
    update public.sales_journeys set lease_owner = null, lease_until = null, attempts = 0, updated_at = now(),
      next_action = case when _next_action is not null then _next_action
                         when next_action = v_run.action and next_action_at <= v_run.claimed_at then null
                         else next_action end,
      next_action_at = coalesce(_next_at, case when _next_action is not null then now() else next_action_at end)
     where id = v_j.id;
  elsif _outcome = 'waiting' then
    update public.sales_journeys set lease_owner = null, lease_until = null, attempts = 0, updated_at = now(),
      next_action = case when next_action = v_run.action and next_action_at <= v_run.claimed_at then _next_action else next_action end,
      next_action_at = case when next_action = v_run.action and next_action_at <= v_run.claimed_at then coalesce(_next_at, now()) else next_action_at end
     where id = v_j.id;
  elsif _outcome = 'retry' and not v_dead then
    update public.sales_journeys set lease_owner = null, lease_until = null, updated_at = now(),
      next_action_at = now() + make_interval(secs => greatest(1, least(coalesce(_retry_seconds, 30), 86400)))
     where id = v_j.id;
  elsif _outcome = 'skipped' then
    update public.sales_journeys set lease_owner = null, lease_until = null, attempts = 0, updated_at = now() where id = v_j.id;
  else
    update public.sales_journeys set lease_owner = null, lease_until = null, updated_at = now(),
      blocked_reason = coalesce(_blocked_reason, case when v_dead then 'dead_letter' else 'blocked' end)
     where id = v_j.id;
    if v_dead then
      insert into public.control_room_requests(company_id, journey_id, mission_id, kind, action_name, title, why, data_basis, dedupe_key)
      values (v_j.company_id, v_j.id, v_j.mission_id, 'dead_letter', v_run.action,
              left('Handlingen ' || v_run.action || ' fejlede gentagne gange', 200),
              coalesce(_detail ->> 'error', 'Gentagne fejl'), jsonb_build_object('run_id', _run_id, 'error_class', _error_class),
              'dead:' || v_j.id || ':' || v_run.action)
      on conflict do nothing;
    end if;
  end if;
  return jsonb_build_object('outcome', case when v_dead then 'dead_letter' else _outcome end);
end; $$;
revoke all on function public.complete_journey_run(uuid,text,text,jsonb,text,integer,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.complete_journey_run(uuid,text,text,jsonb,text,integer,text,timestamptz,text) to service_role;

-- ── policy gate for a journey side effect ────────────────────────────────
-- Uses autopilot_actions so the owner's policies, frequency caps, audit and
-- the existing approval screen all apply. Stable idempotency key per journey,
-- action and payload: the same action is never asked for twice.
create or replace function public.journey_gate_action(
  _journey_id uuid, _action_name text, _input jsonb, _reason text, _request jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_j public.sales_journeys;
  v_key text;
  v_action public.autopilot_actions;
  v_owner uuid;
  v_claim jsonb;
  v_req uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_j from public.sales_journeys where id = _journey_id;
  if not found then raise exception 'Journey not found' using errcode = 'P0002'; end if;
  v_key := 'journey:' || _journey_id || ':' || _action_name || ':' || encode(extensions.digest(coalesce(_input, '{}'::jsonb)::text, 'sha256'), 'hex');

  select * into v_action from public.autopilot_actions where company_id = v_j.company_id and idempotency_key = v_key;
  if not found then
    select ur.user_id into v_owner from public.user_roles ur
     where ur.company_id = v_j.company_id and ur.role in ('owner', 'company_admin') order by (ur.role = 'owner') desc limit 1;
    if v_owner is null then
      select user_id into v_owner from public.profiles where company_id = v_j.company_id order by created_at limit 1;
    end if;
    if v_owner is null then raise exception 'Workspace has no owner to act for' using errcode = '55000'; end if;
    insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
      execution_function, execution_payload, payload, rationale, risk_level, confirmation_required, connector, preview, suggested_by,
      entity_type, entity_id)
    values (v_j.company_id, v_owner, v_key, v_key, _action_name, split_part(_action_name, '.', 1), coalesce(_request ->> 'title', _action_name),
      'awaiting_approval', _action_name, coalesce(_input, '{}'::jsonb), coalesce(_input, '{}'::jsonb), _reason,
      coalesce((select risk from public.ai_action_catalog where action_name = _action_name), 'medium'), true, 'journey',
      coalesce(_request -> 'preview', '{}'::jsonb), 'journey-conductor', 'sales_journey', _journey_id::text)
    returning * into v_action;
  end if;

  if v_action.status in ('completed', 'executed') then
    return jsonb_build_object('go', false, 'replay', true, 'action_id', v_action.id, 'result', v_action.result);
  elsif v_action.status in ('rejected', 'cancelled', 'dismissed') then
    return jsonb_build_object('go', false, 'rejected', true, 'action_id', v_action.id);
  elsif v_action.status = 'approved' then
    update public.autopilot_actions set status = 'executing', attempt_count = attempt_count + 1, last_attempt_at = now(), updated_at = now()
     where id = v_action.id;
    return jsonb_build_object('go', true, 'by', 'owner', 'action_id', v_action.id);
  elsif v_action.status = 'executing' then
    -- An earlier attempt did not finish: the caller must reconcile before retrying.
    return jsonb_build_object('go', true, 'by', 'resume', 'action_id', v_action.id, 'reconcile', true);
  elsif v_action.status = 'failed' and v_action.approved_by is not null and not coalesce(v_action.executed_by_policy, false) then
    -- The owner already approved exactly this action; a provider failure does not make us ask again.
    update public.autopilot_actions set status = 'executing', attempt_count = attempt_count + 1, last_attempt_at = now(), updated_at = now()
     where id = v_action.id;
    return jsonb_build_object('go', true, 'by', 'owner', 'action_id', v_action.id);
  elsif v_action.status = 'failed' then
    update public.autopilot_actions set status = 'awaiting_approval', updated_at = now() where id = v_action.id;
  end if;

  v_claim := public.claim_ai_action_by_policy(v_action.id, v_j.company_id);
  if coalesce((v_claim ->> 'claimed')::boolean, false) then
    return jsonb_build_object('go', true, 'by', 'policy', 'action_id', v_action.id, 'policy_id', v_claim ->> 'policy_id');
  end if;

  insert into public.control_room_requests(company_id, journey_id, mission_id, autopilot_action_id, kind, action_name, title, why,
    data_basis, uncertainty, recipient, amount, currency, consequence_accept, consequence_reject, safe_alternative, dedupe_key)
  values (v_j.company_id, _journey_id, v_j.mission_id, v_action.id, 'permission', _action_name,
    left(coalesce(_request ->> 'title', _action_name), 200), coalesce(_request ->> 'why', _reason),
    coalesce(_request -> 'data_basis', '{}'::jsonb) || jsonb_build_object('policy', v_claim), _request ->> 'uncertainty',
    _request ->> 'recipient', nullif(_request ->> 'amount', '')::numeric, _request ->> 'currency',
    _request ->> 'consequence_accept', _request ->> 'consequence_reject', _request ->> 'safe_alternative', 'action:' || v_action.id)
  on conflict do nothing
  returning id into v_req;
  if v_req is null then
    select id into v_req from public.control_room_requests where company_id = v_j.company_id and dedupe_key = 'action:' || v_action.id and status = 'open';
  end if;
  return jsonb_build_object('go', false, 'awaiting_owner', true, 'action_id', v_action.id, 'request_id', v_req, 'reason', v_claim ->> 'reason');
end; $$;
revoke all on function public.journey_gate_action(uuid,text,jsonb,text,jsonb) from public, anon, authenticated;
grant execute on function public.journey_gate_action(uuid,text,jsonb,text,jsonb) to service_role;

create or replace function public.journey_finish_action(_action_id uuid, _ok boolean, _result jsonb, _error text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.autopilot_actions set
    status = case when _ok then 'completed' else 'failed' end,
    executed_at = case when _ok then now() else executed_at end,
    result = _result, failure_reason = _error, updated_at = now(),
    verification = jsonb_build_object('verified', _ok, 'by', 'journey-conductor', 'at', now())
  where id = _action_id and status = 'executing';
end; $$;
revoke all on function public.journey_finish_action(uuid,boolean,jsonb,text) from public, anon, authenticated;
grant execute on function public.journey_finish_action(uuid,boolean,jsonb,text) to service_role;

-- Missing facts and escalations that are not a single action.
create or replace function public.open_control_room_request(_company_id uuid, _request jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_journey uuid := nullif(_request ->> 'journey_id', '')::uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if v_journey is not null and not exists (select 1 from public.sales_journeys where id = v_journey and company_id = _company_id) then
    raise exception 'Journey does not belong to workspace' using errcode = '42501';
  end if;
  insert into public.control_room_requests(company_id, journey_id, mission_id, kind, action_name, title, why, data_basis, uncertainty,
    recipient, amount, currency, consequence_accept, consequence_reject, safe_alternative, fact_key, dedupe_key)
  values (_company_id, v_journey, nullif(_request ->> 'mission_id', '')::uuid, coalesce(_request ->> 'kind', 'escalation'),
    _request ->> 'action_name', left(_request ->> 'title', 200), coalesce(_request ->> 'why', ''), coalesce(_request -> 'data_basis', '{}'::jsonb),
    _request ->> 'uncertainty', _request ->> 'recipient', nullif(_request ->> 'amount', '')::numeric, _request ->> 'currency',
    _request ->> 'consequence_accept', _request ->> 'consequence_reject', _request ->> 'safe_alternative', _request ->> 'fact_key',
    coalesce(_request ->> 'dedupe_key', gen_random_uuid()::text))
  on conflict do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.control_room_requests where company_id = _company_id and dedupe_key = _request ->> 'dedupe_key' and status = 'open';
  end if;
  if v_journey is not null then
    update public.sales_journeys set blocked_reason = 'awaiting_owner', updated_at = now() where id = v_journey;
  end if;
  return v_id;
end; $$;
revoke all on function public.open_control_room_request(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.open_control_room_request(uuid,jsonb) to service_role;

-- The owner's answer. Approve once runs exactly that action; a rule grants a
-- bounded policy for the future; a correction becomes a confirmed business
-- fact; a rejection parks the action. The journey resumes in every case.
create or replace function public.decide_control_room_request(
  _request_id uuid, _decision text, _correction jsonb default null, _rule jsonb default null
) returns public.control_room_requests
language plpgsql security definer set search_path = public as $$
declare
  v_req public.control_room_requests;
  v_company uuid := public.get_user_company_id(auth.uid());
  v_fact public.ai_company_memory;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can decide' using errcode = '42501';
  end if;
  select * into v_req from public.control_room_requests where id = _request_id and company_id = v_company for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if v_req.status <> 'open' then raise exception 'Request already decided' using errcode = '55000'; end if;
  if _decision not in ('approved_once', 'rule_granted', 'corrected', 'rejected') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;

  if _decision = 'approved_once' then
    if v_req.autopilot_action_id is null then raise exception 'Nothing to approve' using errcode = '55000'; end if;
    update public.autopilot_actions set status = 'approved', approved_by = auth.uid(), approved_at = now(), reviewed_by = auth.uid(), updated_at = now()
     where id = v_req.autopilot_action_id and status = 'awaiting_approval';
  elsif _decision = 'rule_granted' then
    if v_req.action_name is null or _rule is null then raise exception 'A rule needs an action and limits' using errcode = '22023'; end if;
    perform public.grant_ai_action_policy(v_req.action_name, coalesce(_rule ->> 'purpose', v_req.title),
      coalesce(array(select jsonb_array_elements_text(_rule -> 'allowed_resources')), '{}'),
      nullif(_rule ->> 'max_amount', '')::numeric, nullif(_rule ->> 'currency', ''), nullif(_rule ->> 'max_per_day', '')::integer,
      nullif(_rule ->> 'max_discount_pct', '')::numeric, nullif(_rule ->> 'channel', ''), nullif(_rule ->> 'valid_until', '')::timestamptz);
    if v_req.autopilot_action_id is not null then
      update public.autopilot_actions set status = 'awaiting_approval', updated_at = now()
       where id = v_req.autopilot_action_id and status in ('awaiting_approval', 'failed');
    end if;
  elsif _decision = 'corrected' then
    if _correction is null or coalesce(_correction ->> 'key', v_req.fact_key) is null or not (_correction ? 'value') then
      raise exception 'A correction needs a key and a value' using errcode = '22023';
    end if;
    v_fact := public.propose_business_fact(coalesce(_correction ->> 'key', v_req.fact_key), _correction -> 'value', 'business_fact',
      'owner_correction', 'control_room:' || v_req.id, 1, nullif(_correction ->> 'valid_until', '')::timestamptz, v_company);
    perform public.confirm_business_facts(array[v_fact.id]);
    if v_req.autopilot_action_id is not null then
      -- The action was based on missing or wrong facts: it is replanned, not executed as proposed.
      update public.autopilot_actions set status = 'cancelled', updated_at = now() where id = v_req.autopilot_action_id and status = 'awaiting_approval';
    end if;
  else
    if v_req.autopilot_action_id is not null then
      update public.autopilot_actions set status = 'rejected', rejected_at = now(), reviewed_by = auth.uid(), updated_at = now()
       where id = v_req.autopilot_action_id and status in ('awaiting_approval', 'failed');
    end if;
  end if;

  update public.control_room_requests set status = _decision, decided_by = auth.uid(), decided_at = now(),
    decision = jsonb_build_object('correction', _correction, 'rule', _rule)
   where id = v_req.id returning * into v_req;

  if v_req.journey_id is not null then
    update public.sales_journeys set
      blocked_reason = case when _decision = 'rejected' and v_req.safe_alternative is null then 'owner_rejected' else null end,
      next_action = case when _decision = 'rejected' and v_req.safe_alternative is not null then v_req.safe_alternative else next_action end,
      next_action_at = now(), attempts = 0, updated_at = now()
     where id = v_req.journey_id;
  end if;
  perform public.emit_workspace_event(v_company, 'control_room.decided', 'control-room', 'control_room_request', v_req.id::text,
    jsonb_build_object('decision', _decision, 'action', v_req.action_name, 'journey_id', v_req.journey_id), auth.uid(),
    'control-room:' || v_req.id);
  return v_req;
end; $$;
revoke all on function public.decide_control_room_request(uuid,text,jsonb,jsonb) from public, anon;
grant execute on function public.decide_control_room_request(uuid,text,jsonb,jsonb) to authenticated;

create or replace function public.journey_mark_follow_up(_journey_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_j public.sales_journeys; v_plan record;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.sales_journeys set follow_ups_sent = follow_ups_sent + 1, last_outbound_at = now(), updated_at = now()
   where id = _journey_id returning * into v_j;
  select * into v_plan from public.journey_plan(v_j);
  update public.sales_journeys set next_action = v_plan.action, next_action_at = v_plan.due_at where id = _journey_id;
end; $$;
revoke all on function public.journey_mark_follow_up(uuid) from public, anon, authenticated;
grant execute on function public.journey_mark_follow_up(uuid) to service_role;

create or replace function public.set_sales_autopilot(_paused boolean, _disabled_channels text[] default null,
  _follow_up_days integer default null, _max_follow_ups integer default null)
returns public.sales_autopilot_settings
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_row public.sales_autopilot_settings;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can change the autopilot' using errcode = '42501';
  end if;
  insert into public.sales_autopilot_settings(company_id, paused, disabled_channels, follow_up_days, max_follow_ups, updated_by)
  values (v_company, coalesce(_paused, false), coalesce(_disabled_channels, '{}'), coalesce(_follow_up_days, 3), coalesce(_max_follow_ups, 2), auth.uid())
  on conflict (company_id) do update set paused = coalesce(_paused, sales_autopilot_settings.paused),
    disabled_channels = coalesce(_disabled_channels, sales_autopilot_settings.disabled_channels),
    follow_up_days = coalesce(_follow_up_days, sales_autopilot_settings.follow_up_days),
    max_follow_ups = coalesce(_max_follow_ups, sales_autopilot_settings.max_follow_ups),
    updated_by = auth.uid(), updated_at = now()
  returning * into v_row;
  return v_row;
end; $$;
revoke all on function public.set_sales_autopilot(boolean,text[],integer,integer) from public, anon;
grant execute on function public.set_sales_autopilot(boolean,text[],integer,integer) to authenticated;
