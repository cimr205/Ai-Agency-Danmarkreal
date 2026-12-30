-- AI-4: the playbook experiment was re-tested every hour at |z| >= 1.96 until
-- something crossed the line, so chance alone promoted versions. Now there is
-- one decision, when both arms first reach the planned sample. Before that,
-- only a clear harm signal (|z| >= 2.58) stops the candidate early. A version
-- that is not (or no longer) in use also stops steering journeys that are
-- still running; strategy_origin_version keeps their results attributed to
-- the version that started them.
--
-- Rollback: restore strategy_arm_stats, evaluate_strategy_experiment,
-- monitor_promoted_strategy and rollback_strategy from
-- 20261223120000_strategy_learning.sql; drop strategy_release_journeys and
-- sales_journeys.strategy_origin_version.

alter table public.sales_journeys add column if not exists strategy_origin_version integer;

-- Internal: running journeys on a withdrawn version continue on the active one.
create or replace function public.strategy_release_journeys(_company_id uuid, _key text, _version integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_active integer; v_n integer;
begin
  select version into v_active from public.growth_strategies where company_id = _company_id and key = _key and status = 'active';
  if v_active is null or v_active = _version then return 0; end if;
  update public.sales_journeys set
    strategy_origin_version = coalesce(strategy_origin_version, strategy_version),
    strategy_version = v_active, updated_at = now()
   where company_id = _company_id and strategy_key = _key and strategy_version = _version
     and stage not in ('paid', 'refunded', 'lost', 'disqualified', 'opted_out');
  get diagnostics v_n = row_count;
  return v_n;
end; $$;
revoke all on function public.strategy_release_journeys(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.strategy_release_journeys(uuid,text,integer) to service_role;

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
    where j.company_id = _company_id and j.strategy_key = _key and coalesce(j.strategy_origin_version, j.strategy_version) = _version and j.created_at >= _since
      and (_scope = 'any' or (_scope = 'experiment' and j.strategy_arm is not null) or (_scope = 'post' and j.strategy_arm is null))
  )
  select count(*) filter (where eligible)::integer, count(*) filter (where eligible and success)::integer,
         count(*) filter (where eligible and opted)::integer
    from base;
$$;
revoke all on function public.strategy_arm_stats(uuid,text,integer,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.strategy_arm_stats(uuid,text,integer,text,timestamptz,text) to service_role;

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
    -- The one planned look: whatever it shows is the answer.
    v_decision := case when v_zo >= 1.96 or v_z <= -1.96 then 'rolled_back'
                       when v_z >= 1.96 and v_lift >= v_e.min_lift then 'promoted'
                       else 'inconclusive' end;
  elsif c.n >= 5 and k.n >= 5 and (v_zo >= 2.58 or v_z <= -2.58) then
    v_decision := 'rolled_back';
  elsif now() >= v_e.started_at + make_interval(days => v_e.max_days) then
    v_decision := 'inconclusive';
  end if;
  if v_decision = 'running' then return jsonb_build_object('status', 'running') || v_result; end if;

  if v_decision = 'promoted' then
    update public.growth_strategies set status = 'retired' where company_id = v_e.company_id and key = v_e.key and version = v_e.control_version and status = 'active';
    update public.growth_strategies set status = 'active' where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
  else
    update public.growth_strategies set status = case when v_decision = 'rolled_back' then 'rolled_back' else 'retired' end
     where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
    perform public.strategy_release_journeys(v_e.company_id, v_e.key, v_e.candidate_version);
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

create or replace function public.monitor_promoted_strategy(_experiment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_e public.strategy_experiments; k record; v_base_n integer; v_base_s integer; v_z numeric; v_over boolean;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_e from public.strategy_experiments where id = _experiment_id for update;
  if not found or v_e.status <> 'promoted' then return jsonb_build_object('status', coalesce(v_e.status, 'not_found')); end if;
  select * into k from public.strategy_arm_stats(v_e.company_id, v_e.key, v_e.candidate_version, v_e.metric, v_e.decided_at, 'post');
  v_base_n := (v_e.result -> 'control' ->> 'n')::integer;
  v_base_s := (v_e.result -> 'control' ->> 'successes')::integer;
  v_over := now() > v_e.decided_at + make_interval(days => v_e.max_days * 2);
  if k.n < v_e.min_sample then
    if v_over then
      update public.strategy_experiments set status = 'confirmed' where id = v_e.id;
      return jsonb_build_object('status', 'confirmed', 'reason', 'monitoring_window_passed');
    end if;
    return jsonb_build_object('status', 'promoted', 'monitoring_n', k.n);
  end if;
  v_z := public.two_proportion_z(v_base_s, v_base_n, k.successes, k.n);
  if v_z <= -1.96 then
    update public.growth_strategies set status = 'rolled_back' where company_id = v_e.company_id and key = v_e.key and version = v_e.candidate_version;
    update public.growth_strategies set status = 'active' where company_id = v_e.company_id and key = v_e.key and version = v_e.control_version;
    perform public.strategy_release_journeys(v_e.company_id, v_e.key, v_e.candidate_version);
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
  -- The watch ends with its window; testing for ever would roll back by chance.
  if v_over then
    update public.strategy_experiments set status = 'confirmed' where id = v_e.id;
    return jsonb_build_object('status', 'confirmed', 'z', v_z);
  end if;
  return jsonb_build_object('status', 'promoted', 'monitoring_n', k.n, 'z', v_z);
end; $$;
revoke all on function public.monitor_promoted_strategy(uuid) from public, anon, authenticated;
grant execute on function public.monitor_promoted_strategy(uuid) to service_role;

create or replace function public.rollback_strategy(_key text default 'sales.playbook')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid()); v_active public.growth_strategies; v_prev public.growth_strategies; v_candidate integer;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only an owner or admin can roll back' using errcode = '42501';
  end if;
  update public.strategy_experiments set status = 'stopped', decided_at = now() where company_id = v_company and key = _key and status = 'running';
  update public.growth_strategies set status = 'retired' where company_id = v_company and key = _key and status = 'candidate'
    returning version into v_candidate;
  if v_candidate is not null then perform public.strategy_release_journeys(v_company, _key, v_candidate); end if;
  select * into v_active from public.growth_strategies where company_id = v_company and key = _key and status = 'active';
  select * into v_prev from public.growth_strategies where company_id = v_company and key = _key and status in ('retired', 'rolled_back')
     and version < coalesce(v_active.version, 0) order by version desc limit 1;
  if v_prev.id is null then return jsonb_build_object('rolled_back', false, 'reason', 'no_previous_version'); end if;
  update public.growth_strategies set status = 'rolled_back' where id = v_active.id;
  update public.growth_strategies set status = 'active' where id = v_prev.id;
  perform public.strategy_release_journeys(v_company, _key, v_active.version);
  return jsonb_build_object('rolled_back', true, 'active_version', v_prev.version);
end; $$;
revoke all on function public.rollback_strategy(text) from public, anon;
grant execute on function public.rollback_strategy(text) to authenticated;
