-- Background work: who it runs for, and how it ends when a worker dies.
--   ARCH-2: journeys ran for companies without access and for disabled ones.
--   AI-2:   an owner's correction was read as a rejection by the next run.
--   SRE-4:  journey and social claims had no attempt limit.
--   SRE-2:  a step that crashed on its last attempt stayed 'running' forever.
--   SRE-7:  every evaluation stamped all missions, which destroyed their order.
--
-- Rollback: recreate claim_due_journeys (20261227130000),
-- decide_control_room_request (20261223100000), social_claim_post_for_publish
-- (20261212120000), claim_workflow_steps (20260912000003) and
-- evaluate_growth_missions (20261222140000).

create or replace function public.claim_due_journeys(
  _worker text, _limit integer default 20, _per_tenant integer default 5, _lease_seconds integer default 120
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; r record; v_run uuid; v_lost public.sales_journeys;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(trim(_worker), '') = '' then raise exception 'Worker id required' using errcode = '22023'; end if;
  -- A worker that dies never reports back, so complete_journey_run cannot count
  -- the failure. An expired lease that still has an owner is such a death.
  for v_lost in
    select * from public.sales_journeys
     where lease_owner is not null and lease_until < now() and attempts >= 5 and blocked_reason is null
     for update skip locked
  loop
    update public.sales_journey_runs set finished_at = now(), outcome = 'dead_letter',
           detail = coalesce(detail, '{}'::jsonb) || jsonb_build_object('error', 'The worker stopped without reporting')
     where journey_id = v_lost.id and finished_at is null;
    update public.sales_journeys set lease_owner = null, lease_until = null, blocked_reason = 'dead_letter', updated_at = now()
     where id = v_lost.id;
    insert into public.control_room_requests(company_id, journey_id, mission_id, kind, action_name, title, why, data_basis, dedupe_key)
    values (v_lost.company_id, v_lost.id, v_lost.mission_id, 'dead_letter', v_lost.next_action,
            left('Handlingen ' || coalesce(v_lost.next_action, '?') || ' fejlede gentagne gange', 200),
            'Arbejdet stoppede flere gange uden at blive færdigt', jsonb_build_object('attempts', v_lost.attempts),
            'dead:' || v_lost.id || ':' || coalesce(v_lost.next_action, '?'))
    on conflict do nothing;
  end loop;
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
         -- No subscription or trial, or a disabled company: nothing runs for it.
         and public.company_has_access(j.company_id)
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
      'owner', 'control_room:' || v_req.id, 1, nullif(_correction ->> 'valid_until', '')::timestamptz, v_company);
    perform public.confirm_business_facts(array[v_fact.id]);
    if v_req.autopilot_action_id is not null then
      -- The action was based on missing or wrong facts: it is replanned, not executed as proposed.
      -- A correction is not a rejection. The cancelled action gives up its keys,
      -- so the replanned step asks again even when its input is unchanged.
      update public.autopilot_actions set status = 'cancelled', updated_at = now(),
             idempotency_key = idempotency_key || ':corrected:' || v_req.id,
             action_id = action_id || ':corrected:' || v_req.id,
             execution_payload = (execution_payload - 'key') || jsonb_strip_nulls(jsonb_build_object('corrected_key', execution_payload -> 'key'))
       where id = v_req.autopilot_action_id and status = 'awaiting_approval';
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
revoke all on function public.decide_control_room_request(uuid,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.decide_control_room_request(uuid,text,jsonb,jsonb) to authenticated;

-- Actions already cancelled by a correction give up their keys the same way.
-- Nothing is sent by this; a journey asks again only when it next plans.
update public.autopilot_actions a set
       idempotency_key = a.idempotency_key || ':corrected:' || r.id,
       action_id = a.action_id || ':corrected:' || r.id,
       execution_payload = (a.execution_payload - 'key') || jsonb_strip_nulls(jsonb_build_object('corrected_key', a.execution_payload -> 'key'))
  from public.control_room_requests r
 where r.autopilot_action_id = a.id and r.company_id = a.company_id and r.status = 'corrected'
   and a.status = 'cancelled' and a.idempotency_key not like '%:corrected:%';

create or replace function public.social_claim_post_for_publish(p_company_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.social_posts;
  a public.social_accounts;
  pol public.social_automation_policies;
  stop boolean;
  tz text;
  at_ts timestamptz;
  same_day integer;
  too_close boolean;
begin
  select * into p from public.social_posts where id = p_post_id and company_id = p_company_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found', 'status', null); end if;

  if p.status in ('scheduled','published') then
    return jsonb_build_object('ok', false, 'code', 'already_done', 'status', p.status);
  end if;
  if p.status = 'scheduling' and p.updated_at > now() - interval '10 minutes' then
    return jsonb_build_object('ok', false, 'code', 'in_progress', 'status', p.status);
  end if;
  -- A claim that keeps dying is not taken again. The provider may have received
  -- it, so a person has to check before it is posted anew.
  if p.status = 'scheduling' and p.attempt_count >= 5 then
    update public.social_posts set status = 'failed', next_attempt_at = null, last_error_code = 'attempts_exhausted',
           last_error = 'Publishing stopped five times without an answer; check the platform before retrying'
     where id = p.id;
    return jsonb_build_object('ok', false, 'code', 'not_claimable', 'status', 'failed');
  end if;
  if not (
       p.status = 'approved'
    or (p.status = 'failed' and p.next_attempt_at is not null and p.next_attempt_at <= now() and p.attempt_count < 5)
    or p.status = 'scheduling'  -- stale claim (worker died), older than 10 minutes
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_claimable', 'status', p.status);
  end if;
  if p.approval_required and (p.approved_at is null or p.approved_payload_hash is distinct from p.payload_hash) then
    return jsonb_build_object('ok', false, 'code', 'first_publish_needs_approval', 'status', p.status);
  end if;

  select emergency_stop into stop from public.social_settings where company_id = p_company_id;
  if coalesce(stop, false) then return jsonb_build_object('ok', false, 'code', 'emergency_stop', 'status', p.status); end if;

  select * into a from public.social_accounts where id = p.social_account_id and company_id = p_company_id;
  if not found or a.status = 'disconnected' then return jsonb_build_object('ok', false, 'code', 'account_not_connected', 'status', p.status); end if;
  if a.status = 'needs_reauth' then return jsonb_build_object('ok', false, 'code', 'account_needs_reauth', 'status', p.status); end if;

  select * into pol from public.social_automation_policies where social_account_id = a.id and company_id = p_company_id;
  if found and pol.paused then return jsonb_build_object('ok', false, 'code', 'account_paused', 'status', p.status); end if;

  perform pg_advisory_xact_lock(hashtextextended('social_account:' || a.id::text, 0));

  tz := coalesce(pol.timezone, 'Europe/Copenhagen');
  at_ts := coalesce(p.scheduled_for, now());
  select count(*) into same_day from public.social_posts o
   where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
     and o.status in ('scheduling','scheduled','published')
     and (coalesce(o.scheduled_for, o.updated_at) at time zone tz)::date = (at_ts at time zone tz)::date;
  if same_day >= coalesce(pol.max_posts_per_day, 1) then
    return jsonb_build_object('ok', false, 'code', 'daily_limit', 'status', p.status);
  end if;
  select exists (
    select 1 from public.social_posts o
     where o.social_account_id = a.id and o.company_id = p_company_id and o.id <> p.id
       and o.status in ('scheduling','scheduled','published')
       and abs(extract(epoch from (coalesce(o.scheduled_for, o.updated_at) - at_ts))) < coalesce(pol.min_minutes_between_posts, 240) * 60
  ) into too_close;
  if too_close then return jsonb_build_object('ok', false, 'code', 'min_gap', 'status', p.status); end if;

  update public.social_posts
     set status = 'scheduling', attempt_count = attempt_count + 1, next_attempt_at = null
   where id = p.id
   returning * into p;
  return jsonb_build_object('ok', true, 'post', to_jsonb(p));
end $$;
revoke all on function public.social_claim_post_for_publish(uuid, uuid) from public, anon, authenticated;
grant execute on function public.social_claim_post_for_publish(uuid, uuid) to service_role;

create or replace function public.claim_workflow_steps(p_worker text,p_limit integer default 10,p_lease_seconds integer default 120)
returns setof public.workflow_step_runs language plpgsql security definer set search_path=public as $$
begin
  if auth.role()<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if nullif(trim(coalesce(p_worker,'')),'') is null then raise exception 'Worker id required' using errcode='22023'; end if;
  -- A worker that dies on the last attempt leaves the step 'running' with no one
  -- allowed to take it. Whether its side effect happened is unknown.
  with lost as (
    update public.workflow_step_runs set status='needs_attention',last_error='The worker stopped during the last attempt',
      completed_at=now(),locked_by=null,locked_at=null,lease_expires_at=null,updated_at=now()
    where status='running' and lease_expires_at<now() and attempt_count>=max_attempts
    returning id,workflow_run_id
  ), effects as (
    update public.workflow_side_effects e set status='uncertain',completed_at=now()
    from lost where e.step_run_id=lost.id and e.status='reserved'
  )
  update public.workflow_runs r set status='dead_letter',last_error='The worker stopped during the last attempt',updated_at=now()
    from lost where r.id=lost.workflow_run_id and r.status not in ('cancelled','completed');
  return query with candidates as (
    select s.id from public.workflow_step_runs s
    join public.workflow_runs r on r.id=s.workflow_run_id and r.company_id=s.company_id
    where ((s.status in ('pending','failed') and s.available_at<=now())
      or (s.status='running' and s.lease_expires_at<now()))
      and s.attempt_count<s.max_attempts
      and r.status not in ('cancelled','completed','dead_letter')
    order by s.available_at,s.created_at for update of s skip locked
    limit greatest(1,least(coalesce(p_limit,10),100))
  ) update public.workflow_step_runs s set status='running',locked_by=p_worker,locked_at=now(),
      lease_expires_at=now()+make_interval(secs=>greatest(30,least(coalesce(p_lease_seconds,120),900))),
      started_at=coalesce(s.started_at,now()),attempt_count=s.attempt_count+1,updated_at=now()
    from candidates c where s.id=c.id returning s.*;
end; $$;
revoke all on function public.claim_workflow_steps(text,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_workflow_steps(text,integer,integer) to service_role;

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
  return v_count;
end; $$;
revoke all on function public.evaluate_growth_missions(timestamptz) from public, anon, authenticated;
grant execute on function public.evaluate_growth_missions(timestamptz) to service_role;
