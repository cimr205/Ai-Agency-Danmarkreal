-- Autonomous learning that changes behaviour. A sales playbook is a versioned
-- strategy (opener, call to action, follow-up timing). A learning step can
-- propose a candidate version; new journeys are split between the active
-- version (control) and the candidate by a stable hash. With enough journeys
-- in both arms the experiment is decided by a two-proportion test: a better
-- candidate is promoted, a worse one rolled back, otherwise inconclusive.
-- After promotion the new version is watched against the old baseline and
-- rolled back automatically if it performs worse. Strategy parameters can
-- never touch prices, discounts, budgets or permissions.
--
-- Rollback: drop trigger journey_strategy_assign; drop functions in this
-- file; drop tables strategy_experiments, growth_strategies.

create table if not exists public.growth_strategies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null check (key ~ '^[a-z]+(\.[a-z_]+)+$'),
  version integer not null check (version >= 1),
  params jsonb not null,
  status text not null check (status in ('active', 'candidate', 'retired', 'rolled_back')),
  reason text,
  source_learning_id uuid references public.growth_learning_records(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, key, version)
);
create unique index if not exists growth_strategies_one_active_uidx on public.growth_strategies(company_id, key) where status = 'active';

create table if not exists public.strategy_experiments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null,
  control_version integer not null,
  candidate_version integer not null,
  metric text not null check (metric in ('reply_rate', 'booking_rate', 'win_rate', 'paid_rate')),
  holdout_pct integer not null default 50 check (holdout_pct between 10 and 90),
  min_sample integer not null default 30 check (min_sample between 5 and 100000),
  min_lift numeric not null default 0 check (min_lift >= 0 and min_lift < 1),
  max_days integer not null default 30 check (max_days between 1 and 365),
  status text not null default 'running' check (status in ('running', 'promoted', 'rolled_back', 'inconclusive', 'stopped', 'rolled_back_after_promotion', 'confirmed')),
  started_at timestamptz not null default now(),
  decided_at timestamptz,
  baseline_rate numeric,
  result jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists strategy_experiments_one_running_uidx on public.strategy_experiments(company_id, key) where status = 'running';

alter table public.growth_strategies enable row level security;
alter table public.strategy_experiments enable row level security;
do $$
declare t text;
begin
  foreach t in array array['growth_strategies', 'strategy_experiments'] loop
    execute format('drop policy if exists "members read own company" on public.%I', t);
    execute format('create policy "members read own company" on public.%I for select to authenticated using (company_id = public.get_user_company_id(auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function public.strategy_params_valid(_key text, _params jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(_params) = 'object'
     and not exists (select 1 from jsonb_object_keys(_params) k
                     where k not in ('opener', 'cta', 'follow_up_days', 'tone', 'max_follow_ups'))
     and coalesce(_params ->> 'opener', 'question') in ('question', 'value', 'local')
     and coalesce(_params ->> 'cta', 'meeting') in ('meeting', 'quote', 'call')
     and coalesce(_params ->> 'tone', 'warm') in ('warm', 'direct', 'formal')
     and coalesce((_params ->> 'follow_up_days')::numeric, 3) between 1 and 14
     and coalesce((_params ->> 'max_follow_ups')::numeric, 2) between 0 and 3;
$$;

create or replace function public.active_strategy(_company_id uuid, _key text default 'sales.playbook')
returns public.growth_strategies
language plpgsql security definer set search_path = public as $$
declare v_row public.growth_strategies;
begin
  select * into v_row from public.growth_strategies where company_id = _company_id and key = _key and status = 'active';
  if not found then
    insert into public.growth_strategies(company_id, key, version, params, status, reason)
    values (_company_id, _key, 1, '{"opener":"question","cta":"meeting","follow_up_days":3,"tone":"warm"}'::jsonb, 'active', 'default')
    on conflict do nothing;
    select * into v_row from public.growth_strategies where company_id = _company_id and key = _key and status = 'active';
  end if;
  return v_row;
end; $$;
revoke all on function public.active_strategy(uuid,text) from public, anon, authenticated;
grant execute on function public.active_strategy(uuid,text) to service_role;

-- Each new journey gets a strategy version; during an experiment the arm is
-- fixed by a hash of the journey id so the split is stable and unbiased.
create or replace function public.trg_journey_strategy_assign() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_exp public.strategy_experiments; v_active public.growth_strategies;
begin
  new.strategy_key := coalesce(new.strategy_key, 'sales.playbook');
  select * into v_exp from public.strategy_experiments where company_id = new.company_id and key = new.strategy_key and status = 'running';
  if found then
    if abs(hashtextextended(new.id::text, 0)) % 100 < v_exp.holdout_pct then
      new.strategy_arm := 'control'; new.strategy_version := v_exp.control_version;
    else
      new.strategy_arm := 'candidate'; new.strategy_version := v_exp.candidate_version;
    end if;
  else
    v_active := public.active_strategy(new.company_id, new.strategy_key);
    new.strategy_version := v_active.version; new.strategy_arm := null;
  end if;
  return new;
end; $$;
drop trigger if exists journey_strategy_assign on public.sales_journeys;
create trigger journey_strategy_assign before insert on public.sales_journeys
  for each row execute function public.trg_journey_strategy_assign();

create or replace function public.propose_strategy_change(
  _company_id uuid, _key text, _params jsonb, _reason text, _metric text default 'reply_rate',
  _learning_id uuid default null, _min_sample integer default 30, _max_days integer default 30
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_active public.growth_strategies; v_version integer; v_exp uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if not public.strategy_params_valid(_key, _params) then
    raise exception 'Strategy parameters outside the allowed set' using errcode = '22023';
  end if;
  if exists (select 1 from public.strategy_experiments where company_id = _company_id and key = _key and status = 'running') then
    return jsonb_build_object('proposed', false, 'reason', 'experiment_running');
  end if;
  v_active := public.active_strategy(_company_id, _key);
  if (v_active.params || _params) = v_active.params then
    return jsonb_build_object('proposed', false, 'reason', 'same_as_active');
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.growth_strategies where company_id = _company_id and key = _key;
  insert into public.growth_strategies(company_id, key, version, params, status, reason, source_learning_id)
  values (_company_id, _key, v_version, v_active.params || _params, 'candidate', left(_reason, 500), _learning_id);
  insert into public.strategy_experiments(company_id, key, control_version, candidate_version, metric, min_sample, max_days)
  values (_company_id, _key, v_active.version, v_version, _metric, greatest(5, _min_sample), _max_days)
  returning id into v_exp;
  perform public.emit_workspace_event(_company_id, 'strategy.experiment_started', 'learning', 'strategy_experiment', v_exp::text,
    jsonb_build_object('key', _key, 'control', v_active.version, 'candidate', v_version, 'metric', _metric), null::uuid, 'experiment:' || v_exp);
  return jsonb_build_object('proposed', true, 'experiment_id', v_exp, 'candidate_version', v_version);
end; $$;
revoke all on function public.propose_strategy_change(uuid,text,jsonb,text,text,uuid,integer,integer) from public, anon, authenticated;
grant execute on function public.propose_strategy_change(uuid,text,jsonb,text,text,uuid,integer,integer) to service_role;

-- Outcomes from journey history, never from model claims.
-- _scope: 'experiment' counts journeys assigned to an arm, 'post' only
-- journeys after the experiment (no arm), 'any' both.
create or replace function public.strategy_arm_stats(_company_id uuid, _key text, _version integer, _metric text, _since timestamptz,
  _scope text default 'any')
returns table(n integer, successes integer, opted_out integer)
language sql stable security definer set search_path = public as $$
  with base as (
    select j.id,
      exists (select 1 from public.sales_journey_steps s where s.journey_id = j.id and s.to_stage = case _metric
        when 'reply_rate' then 'attempted' when 'booking_rate' then 'responded' when 'win_rate' then 'quote_sent' else 'accepted' end) as eligible,
      exists (select 1 from public.sales_journey_steps s where s.journey_id = j.id and s.to_stage = case _metric
        when 'reply_rate' then 'responded' when 'booking_rate' then 'meeting_booked' when 'win_rate' then 'accepted' else 'paid' end) as success,
      exists (select 1 from public.sales_journey_steps s where s.journey_id = j.id and s.to_stage = 'opted_out') as opted
    from public.sales_journeys j
    where j.company_id = _company_id and j.strategy_key = _key and j.strategy_version = _version and j.created_at >= _since
      and (_scope = 'any' or (_scope = 'experiment' and j.strategy_arm is not null) or (_scope = 'post' and j.strategy_arm is null))
  )
  select count(*) filter (where eligible)::integer, count(*) filter (where eligible and success)::integer,
         count(*) filter (where eligible and opted)::integer
    from base;
$$;
revoke all on function public.strategy_arm_stats(uuid,text,integer,text,timestamptz,text) from public, anon;
grant execute on function public.strategy_arm_stats(uuid,text,integer,text,timestamptz,text) to authenticated, service_role;

create or replace function public.two_proportion_z(_s1 integer, _n1 integer, _s2 integer, _n2 integer)
returns numeric language plpgsql immutable as $$
declare p1 numeric; p2 numeric; p numeric; se numeric;
begin
  if _n1 = 0 or _n2 = 0 then return 0; end if;
  p1 := _s1::numeric / _n1; p2 := _s2::numeric / _n2; p := (_s1 + _s2)::numeric / (_n1 + _n2);
  se := sqrt(p * (1 - p) * (1::numeric / _n1 + 1::numeric / _n2));
  if se = 0 then return case when p2 > p1 then 99 when p2 < p1 then -99 else 0 end; end if;
  return round((p2 - p1) / se, 3);
end; $$;

create or replace function public.evaluate_strategy_experiment(_experiment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_e public.strategy_experiments;
  c record; k record;
  v_z numeric; v_zo numeric; v_lift numeric; v_decision text := 'running'; v_result jsonb;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_e from public.strategy_experiments where id = _experiment_id for update;
  if not found then raise exception 'Experiment not found' using errcode = 'P0002'; end if;
  if v_e.status <> 'running' then return jsonb_build_object('status', v_e.status, 'replay', true); end if;
  select * into c from public.strategy_arm_stats(v_e.company_id, v_e.key, v_e.control_version, v_e.metric, v_e.started_at, 'experiment');
  select * into k from public.strategy_arm_stats(v_e.company_id, v_e.key, v_e.candidate_version, v_e.metric, v_e.started_at, 'experiment');
  v_z := public.two_proportion_z(c.successes, c.n, k.successes, k.n);
  -- Guardrail: more opt-outs in the candidate arm is a regression whatever the metric says.
  v_zo := public.two_proportion_z(c.opted_out, c.n, k.opted_out, k.n);
  v_lift := case when c.n > 0 and k.n > 0 then round(k.successes::numeric / k.n - c.successes::numeric / c.n, 4) end;
  v_result := jsonb_build_object('control', jsonb_build_object('n', c.n, 'successes', c.successes, 'opted_out', c.opted_out),
    'candidate', jsonb_build_object('n', k.n, 'successes', k.successes, 'opted_out', k.opted_out), 'z', v_z, 'z_opt_out', v_zo, 'lift', v_lift);

  if c.n >= v_e.min_sample and k.n >= v_e.min_sample then
    if v_zo >= 1.96 or v_z <= -1.96 then v_decision := 'rolled_back';
    elsif v_z >= 1.96 and v_lift >= v_e.min_lift then v_decision := 'promoted';
    end if;
  end if;
  if v_decision = 'running' and now() >= v_e.started_at + make_interval(days => v_e.max_days) then v_decision := 'inconclusive'; end if;
  if v_decision = 'running' then return jsonb_build_object('status', 'running') || v_result; end if;

  if v_decision = 'promoted' then
    update public.growth_strategies set status = 'retired' where company_id = v_e.company_id and key = v_e.key and version = v_e.control_version and status = 'active';
    update public.growth_strategies set status = 'active' where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
  else
    update public.growth_strategies set status = case when v_decision = 'rolled_back' then 'rolled_back' else 'retired' end
     where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
  end if;
  update public.strategy_experiments set status = v_decision, decided_at = now(), result = v_result,
    baseline_rate = case when c.n > 0 then round(c.successes::numeric / c.n, 4) end
   where id = v_e.id;
  insert into public.growth_learning_records(company_id, agent_id, skill_version, prompt_version, outcome, observation, evidence, probable_cause, evaluation_status)
  values (v_e.company_id, 'learning-engine', 'strategy-v' || v_e.candidate_version, 'n/a',
    case when v_decision = 'promoted' then 'method_confirmed' when v_decision = 'rolled_back' then 'problem_documented' else 'new_learning' end,
    format('Experiment on %s (%s): v%s vs v%s → %s', v_e.key, v_e.metric, v_e.candidate_version, v_e.control_version, v_decision),
    v_result || jsonb_build_object('experiment_id', v_e.id),
    case when v_zo >= 1.96 then 'more_opt_outs' when v_z <= -1.96 then 'worse_metric' end,
    case when v_decision = 'promoted' then 'passed' when v_decision = 'rolled_back' then 'failed' else 'inconclusive' end);
  perform public.emit_workspace_event(v_e.company_id, 'strategy.experiment_decided', 'learning', 'strategy_experiment', v_e.id::text,
    v_result || jsonb_build_object('decision', v_decision), null::uuid, 'experiment-decided:' || v_e.id);
  return jsonb_build_object('status', v_decision) || v_result;
end; $$;
revoke all on function public.evaluate_strategy_experiment(uuid) from public, anon, authenticated;
grant execute on function public.evaluate_strategy_experiment(uuid) to service_role;

-- After promotion: the new version must hold up against the experiment's
-- control rate on fresh journeys; if it is significantly worse it goes back.
create or replace function public.monitor_promoted_strategy(_experiment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_e public.strategy_experiments; k record; v_base_n integer; v_base_s integer; v_z numeric;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_e from public.strategy_experiments where id = _experiment_id for update;
  if not found or v_e.status <> 'promoted' then return jsonb_build_object('status', coalesce(v_e.status, 'not_found')); end if;
  select * into k from public.strategy_arm_stats(v_e.company_id, v_e.key, v_e.candidate_version, v_e.metric, v_e.decided_at, 'post');
  v_base_n := (v_e.result -> 'control' ->> 'n')::integer;
  v_base_s := (v_e.result -> 'control' ->> 'successes')::integer;
  if k.n < v_e.min_sample then
    if now() > v_e.decided_at + make_interval(days => v_e.max_days * 2) then
      update public.strategy_experiments set status = 'confirmed' where id = v_e.id;
      return jsonb_build_object('status', 'confirmed', 'reason', 'monitoring_window_passed');
    end if;
    return jsonb_build_object('status', 'promoted', 'monitoring_n', k.n);
  end if;
  v_z := public.two_proportion_z(v_base_s, v_base_n, k.successes, k.n);
  if v_z <= -1.96 then
    update public.growth_strategies set status = 'rolled_back' where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
    update public.growth_strategies set status = 'active' where company_id = v_e.company_id and key = v_e.key and version = v_e.control_version;
    update public.strategy_experiments set status = 'rolled_back_after_promotion',
      result = result || jsonb_build_object('after_promotion', jsonb_build_object('n', k.n, 'successes', k.successes, 'z', v_z))
     where id = v_e.id;
    insert into public.growth_learning_records(company_id, agent_id, skill_version, prompt_version, outcome, observation, evidence, probable_cause, evaluation_status)
    values (v_e.company_id, 'learning-engine', 'strategy-v' || v_e.candidate_version, 'n/a', 'problem_documented',
      format('Promoted %s v%s did worse after promotion; rolled back to v%s', v_e.key, v_e.candidate_version, v_e.control_version),
      jsonb_build_object('experiment_id', v_e.id, 'n', k.n, 'successes', k.successes, 'z', v_z), 'regression_after_promotion', 'failed');
    perform public.emit_workspace_event(v_e.company_id, 'strategy.rolled_back', 'learning', 'strategy_experiment', v_e.id::text,
      jsonb_build_object('key', v_e.key, 'to_version', v_e.control_version, 'z', v_z), null::uuid, 'strategy-rollback:' || v_e.id);
    return jsonb_build_object('status', 'rolled_back_after_promotion', 'z', v_z);
  end if;
  return jsonb_build_object('status', 'promoted', 'monitoring_n', k.n, 'z', v_z);
end; $$;
revoke all on function public.monitor_promoted_strategy(uuid) from public, anon, authenticated;
grant execute on function public.monitor_promoted_strategy(uuid) to service_role;

-- The learning step: from the funnel of the active playbook, propose one
-- concrete, bounded change to test. Nothing changes without an experiment.
create or replace function public.derive_strategy_proposal(_company_id uuid, _min_sample integer default 20)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_active public.growth_strategies; r record; b record; v_params jsonb; v_metric text; v_reason text; v_learning uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if exists (select 1 from public.strategy_experiments where company_id = _company_id and key = 'sales.playbook' and status = 'running') then
    return jsonb_build_object('proposed', false, 'reason', 'experiment_running');
  end if;
  v_active := public.active_strategy(_company_id, 'sales.playbook');
  select * into r from public.strategy_arm_stats(_company_id, 'sales.playbook', v_active.version, 'reply_rate', now() - interval '60 days');
  select * into b from public.strategy_arm_stats(_company_id, 'sales.playbook', v_active.version, 'booking_rate', now() - interval '60 days');
  if r.n >= _min_sample and r.successes::numeric / r.n < 0.15 then
    v_metric := 'reply_rate';
    v_params := jsonb_build_object('opener', case v_active.params ->> 'opener' when 'question' then 'value' when 'value' then 'local' else 'question' end);
    v_reason := format('Reply rate %s/%s is below 15%%; test a different opener', r.successes, r.n);
  elsif b.n >= _min_sample and b.successes::numeric / b.n < 0.20 then
    v_metric := 'booking_rate';
    v_params := jsonb_build_object('cta', case v_active.params ->> 'cta' when 'meeting' then 'call' when 'call' then 'quote' else 'meeting' end);
    v_reason := format('Booking rate %s/%s is below 20%%; test a different call to action', b.successes, b.n);
  else
    return jsonb_build_object('proposed', false, 'reason', 'no_signal', 'reply', to_jsonb(r), 'booking', to_jsonb(b));
  end if;
  insert into public.growth_learning_records(company_id, agent_id, skill_version, prompt_version, outcome, observation, evidence, proposed_change, expected_benefit, risk)
  values (_company_id, 'learning-engine', 'strategy-v' || v_active.version, 'n/a', 'improvement_proposed', v_reason,
    jsonb_build_object('reply', to_jsonb(r), 'booking', to_jsonb(b)), v_params::text, 'Higher ' || v_metric, 'Tested on part of new leads only; rolled back if worse')
  returning id into v_learning;
  return public.propose_strategy_change(_company_id, 'sales.playbook', v_params, v_reason, v_metric, v_learning, greatest(_min_sample, 5), 30);
end; $$;
revoke all on function public.derive_strategy_proposal(uuid,integer) from public, anon, authenticated;
grant execute on function public.derive_strategy_proposal(uuid,integer) to service_role;

-- Owner: stop an experiment or go back to the previous version by hand.
create or replace function public.rollback_strategy(_key text default 'sales.playbook')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_active public.growth_strategies; v_prev public.growth_strategies;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can roll back' using errcode = '42501';
  end if;
  update public.strategy_experiments set status = 'stopped', decided_at = now() where company_id = v_company and key = _key and status = 'running';
  update public.growth_strategies set status = 'retired' where company_id = v_company and key = _key and status = 'candidate';
  select * into v_active from public.growth_strategies where company_id = v_company and key = _key and status = 'active';
  select * into v_prev from public.growth_strategies where company_id = v_company and key = _key and status in ('retired', 'rolled_back')
     and version < coalesce(v_active.version, 0) order by version desc limit 1;
  if v_prev.id is null then return jsonb_build_object('rolled_back', false, 'reason', 'no_previous_version'); end if;
  update public.growth_strategies set status = 'rolled_back' where id = v_active.id;
  update public.growth_strategies set status = 'active' where id = v_prev.id;
  return jsonb_build_object('rolled_back', true, 'active_version', v_prev.version);
end; $$;
revoke all on function public.rollback_strategy(text) from public, anon;
grant execute on function public.rollback_strategy(text) to authenticated;
