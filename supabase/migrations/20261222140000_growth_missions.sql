-- Missions: a business goal turned into a bounded piece of work with a
-- target, deadline, budget, success and stop criteria and a parent/child
-- structure. The planner (Growth OS worker, Operating Manager) records
-- progress; the owner can pause, resume or stop. Partial results are reported
-- honestly: a mission that reaches 350 of 500 ends as "failed" with 350.
--
-- Rollback: drop functions evaluate_growth_missions, reserve_mission_budget,
-- record_mission_progress, set_growth_mission_status, create_growth_mission,
-- growth_mission_updates_immutable; drop table growth_mission_updates,
-- growth_missions.

create table if not exists public.growth_missions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  parent_id uuid references public.growth_missions(id) on delete cascade,
  title text not null check (length(trim(title)) between 3 and 200),
  goal_type text not null check (goal_type in ('qualified_leads', 'meetings', 'paid_revenue', 'replies', 'custom')),
  target_value numeric(14,2) not null check (target_value > 0),
  target_unit text not null default 'count' check (target_unit in ('count', 'DKK', 'EUR', 'SEK', 'NOK', 'USD')),
  progress_value numeric(14,2) not null default 0 check (progress_value >= 0),
  deadline timestamptz not null,
  budget_amount numeric(14,2) not null default 0 check (budget_amount >= 0),
  budget_currency text not null default 'DKK' check (budget_currency ~ '^[A-Z]{3}$'),
  spent_amount numeric(14,2) not null default 0 check (spent_amount >= 0),
  strategy text,
  success_criteria jsonb not null default '{}'::jsonb,
  stop_criteria jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'completed', 'failed', 'stopped')),
  status_reason text,
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  completed_at timestamptz,
  last_evaluated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (spent_amount <= budget_amount),
  check (parent_id is null or parent_id <> id)
);
create index if not exists growth_missions_company_idx on public.growth_missions(company_id, status, deadline);
create index if not exists growth_missions_parent_idx on public.growth_missions(parent_id) where parent_id is not null;

create table if not exists public.growth_mission_updates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  mission_id uuid not null references public.growth_missions(id) on delete cascade,
  kind text not null check (kind in ('created', 'activated', 'progress', 'spend', 'paused', 'resumed', 'stopped', 'completed', 'failed', 'blocked', 'note')),
  delta numeric(14,2),
  detail jsonb not null default '{}'::jsonb,
  idempotency_key text,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  unique (mission_id, idempotency_key)
);
create index if not exists growth_mission_updates_idx on public.growth_mission_updates(company_id, mission_id, created_at desc);

create or replace function public.growth_mission_updates_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Mission history is append-only' using errcode = '42501';
end; $$;
drop trigger if exists trg_growth_mission_updates_immutable on public.growth_mission_updates;
create trigger trg_growth_mission_updates_immutable
  before update or delete on public.growth_mission_updates
  for each row when (pg_trigger_depth() = 0)
  execute function public.growth_mission_updates_immutable();

alter table public.growth_missions enable row level security;
alter table public.growth_mission_updates enable row level security;
drop policy if exists "Members view missions" on public.growth_missions;
create policy "Members view missions" on public.growth_missions
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
drop policy if exists "Members view mission updates" on public.growth_mission_updates;
create policy "Members view mission updates" on public.growth_mission_updates
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.growth_missions from anon, authenticated;
revoke insert, update, delete on public.growth_mission_updates from anon, authenticated;

create or replace function public.mission_is_admin(_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select _user is not null and (public.has_role(_user, 'owner') or public.is_company_admin(_user));
$$;
revoke all on function public.mission_is_admin(uuid) from public, anon, authenticated;

-- A member proposes a mission (draft); an owner/admin creates it active.
create or replace function public.create_growth_mission(
  _title text,
  _goal_type text,
  _target_value numeric,
  _deadline timestamptz,
  _target_unit text default 'count',
  _budget_amount numeric default 0,
  _budget_currency text default 'DKK',
  _strategy text default null,
  _success_criteria jsonb default '{}'::jsonb,
  _stop_criteria jsonb default '{}'::jsonb,
  _parent_id uuid default null
) returns public.growth_missions
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_company uuid := public.get_user_company_id(v_user);
  v_admin boolean := public.mission_is_admin(v_user);
  v_row public.growth_missions;
begin
  if auth.role() <> 'authenticated' or v_company is null then
    raise exception 'Only a signed-in member can create missions' using errcode = '42501';
  end if;
  if _deadline <= now() then
    raise exception 'The deadline must be in the future' using errcode = '22023';
  end if;
  if _parent_id is not null and not exists (select 1 from public.growth_missions where id = _parent_id and company_id = v_company) then
    raise exception 'Parent mission not found' using errcode = '42501';
  end if;
  insert into public.growth_missions(
    company_id, parent_id, title, goal_type, target_value, target_unit, deadline, budget_amount, budget_currency,
    strategy, success_criteria, stop_criteria, status, created_by, approved_by, approved_at
  ) values (
    v_company, _parent_id, trim(_title), _goal_type, _target_value, coalesce(_target_unit, 'count'), _deadline,
    coalesce(_budget_amount, 0), upper(coalesce(_budget_currency, 'DKK')), nullif(trim(_strategy), ''),
    coalesce(_success_criteria, '{}'::jsonb), coalesce(_stop_criteria, '{}'::jsonb),
    case when v_admin then 'active' else 'draft' end, v_user,
    case when v_admin then v_user end, case when v_admin then now() end
  ) returning * into v_row;
  insert into public.growth_mission_updates(company_id, mission_id, kind, detail, actor_user_id)
    values (v_company, v_row.id, case when v_admin then 'activated' else 'created' end,
            jsonb_build_object('target', _target_value, 'deadline', _deadline, 'budget', v_row.budget_amount), v_user);
  perform public.emit_workspace_event(v_company, 'mission.created', 'growth-missions', 'growth_mission', v_row.id::text,
    jsonb_build_object('goal_type', _goal_type, 'status', v_row.status), v_user, null::text);
  return v_row;
end; $$;
revoke all on function public.create_growth_mission(text,text,numeric,timestamptz,text,numeric,text,text,jsonb,jsonb,uuid) from public, anon;
grant execute on function public.create_growth_mission(text,text,numeric,timestamptz,text,numeric,text,text,jsonb,jsonb,uuid) to authenticated;

-- Owner/admin activates, pauses, resumes or stops. Stopping is final.
create or replace function public.set_growth_mission_status(_mission_id uuid, _status text, _reason text default null)
returns public.growth_missions
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_row public.growth_missions;
  v_kind text;
begin
  if auth.role() <> 'authenticated' or not public.mission_is_admin(v_user) then
    raise exception 'Only an owner or admin can change a mission' using errcode = '42501';
  end if;
  select * into v_row from public.growth_missions
    where id = _mission_id and company_id = public.get_user_company_id(v_user) for update;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  if not ((v_row.status = 'draft' and _status in ('active', 'stopped'))
       or (v_row.status = 'active' and _status in ('paused', 'stopped'))
       or (v_row.status = 'paused' and _status in ('active', 'stopped'))) then
    raise exception 'A % mission cannot become %', v_row.status, _status using errcode = '55000';
  end if;
  v_kind := case _status when 'active' then case when v_row.status = 'paused' then 'resumed' else 'activated' end
                         when 'paused' then 'paused' else 'stopped' end;
  update public.growth_missions set status = _status, status_reason = nullif(trim(_reason), ''),
    approved_by = case when _status = 'active' then coalesce(approved_by, v_user) else approved_by end,
    approved_at = case when _status = 'active' then coalesce(approved_at, now()) else approved_at end,
    completed_at = case when _status = 'stopped' then now() else completed_at end, updated_at = now()
  where id = v_row.id returning * into v_row;
  -- Child missions follow a stop or pause of their parent.
  if _status in ('paused', 'stopped') then
    update public.growth_missions set status = _status, status_reason = 'parent_' || _status, updated_at = now(),
      completed_at = case when _status = 'stopped' then now() else completed_at end
    where parent_id = v_row.id and status in ('draft', 'active', 'paused') and status <> _status;
  end if;
  insert into public.growth_mission_updates(company_id, mission_id, kind, detail, actor_user_id)
    values (v_row.company_id, v_row.id, v_kind, jsonb_build_object('reason', _reason), v_user);
  return v_row;
end; $$;
revoke all on function public.set_growth_mission_status(uuid,text,text) from public, anon;
grant execute on function public.set_growth_mission_status(uuid,text,text) to authenticated;

-- Workers report verified progress. Idempotent per key; only active missions
-- move; reaching the target completes the mission.
create or replace function public.record_mission_progress(
  _mission_id uuid, _company_id uuid, _delta numeric, _idempotency_key text, _detail jsonb default '{}'::jsonb
) returns public.growth_missions
language plpgsql security definer set search_path = public as $$
declare
  v_row public.growth_missions;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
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
revoke all on function public.record_mission_progress(uuid,uuid,numeric,text,jsonb) from public, anon, authenticated;
grant execute on function public.record_mission_progress(uuid,uuid,numeric,text,jsonb) to service_role;

-- Budget guard: reserve spend before a paid step. Never exceeds the budget.
create or replace function public.reserve_mission_budget(
  _mission_id uuid, _company_id uuid, _amount numeric, _idempotency_key text, _detail jsonb default '{}'::jsonb
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_row public.growth_missions;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if _amount is null or _amount < 0 or nullif(trim(_idempotency_key), '') is null then
    raise exception 'A non-negative amount and an idempotency key are required' using errcode = '22023';
  end if;
  select * into v_row from public.growth_missions where id = _mission_id and company_id = _company_id for update;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.growth_mission_updates where mission_id = _mission_id and idempotency_key = _idempotency_key) then
    return true;
  end if;
  if v_row.status <> 'active' or v_row.spent_amount + _amount > v_row.budget_amount then
    insert into public.growth_mission_updates(company_id, mission_id, kind, delta, detail)
      values (_company_id, _mission_id, 'blocked', _amount,
              jsonb_build_object('reason', case when v_row.status <> 'active' then 'mission_' || v_row.status else 'budget_exceeded' end) || coalesce(_detail, '{}'::jsonb));
    return false;
  end if;
  update public.growth_missions set spent_amount = spent_amount + _amount, updated_at = now() where id = v_row.id;
  insert into public.growth_mission_updates(company_id, mission_id, kind, delta, detail, idempotency_key)
    values (_company_id, _mission_id, 'spend', _amount, coalesce(_detail, '{}'::jsonb), _idempotency_key);
  return true;
end; $$;
revoke all on function public.reserve_mission_budget(uuid,uuid,numeric,text,jsonb) from public, anon, authenticated;
grant execute on function public.reserve_mission_budget(uuid,uuid,numeric,text,jsonb) to service_role;

-- Periodic evaluation: active missions past their deadline end as failed and
-- keep their partial result. Returns the number of missions closed.
create or replace function public.evaluate_growth_missions(_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_row public.growth_missions;
  v_count integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  for v_row in select * from public.growth_missions where status = 'active' and deadline <= _now for update skip locked loop
    update public.growth_missions set status = 'failed', status_reason = 'deadline_passed', completed_at = _now,
      last_evaluated_at = _now, updated_at = now() where id = v_row.id;
    insert into public.growth_mission_updates(company_id, mission_id, kind, detail)
      values (v_row.company_id, v_row.id, 'failed',
              jsonb_build_object('reason', 'deadline_passed', 'progress', v_row.progress_value, 'target', v_row.target_value));
    perform public.emit_workspace_event(v_row.company_id, 'mission.failed', 'growth-missions', 'growth_mission', v_row.id::text,
      jsonb_build_object('progress', v_row.progress_value, 'target', v_row.target_value), null::uuid, null::text);
    v_count := v_count + 1;
  end loop;
  update public.growth_missions set last_evaluated_at = _now where status = 'active';
  return v_count;
end; $$;
revoke all on function public.evaluate_growth_missions(timestamptz) from public, anon, authenticated;
grant execute on function public.evaluate_growth_missions(timestamptz) to service_role;
