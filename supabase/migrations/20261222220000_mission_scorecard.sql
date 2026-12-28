-- Mission scorecards and learning. Results are counted from records, not
-- from activity: leads the mission created, quotes sent and accepted for
-- those leads, paid invoices, and what the mission spent. When a mission
-- ends, one learning record per mission documents what happened; it is a
-- note for evaluation, never a change to permissions or code.
--
-- Rollback: drop trigger mission_learning_on_end on growth_missions; drop
-- functions mission_scorecard, mission_scorecard_internal, trg_mission_learning_on_end.

-- Internal: no caller check, callable only by other definer functions.
create or replace function public.mission_scorecard_internal(_mission_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_m public.growth_missions;
  v_leads integer; v_seen integer; v_not_qualified integer;
  v_quotes_sent integer; v_quotes_accepted integer; v_paid integer; v_revenue numeric;
begin
  select * into v_m from public.growth_missions where id = _mission_id;
  if not found then raise exception 'Mission not found' using errcode = 'P0002'; end if;

  select count(*) filter (where outcome = 'lead_created'), count(*), count(*) filter (where outcome = 'not_qualified')
    into v_leads, v_seen, v_not_qualified
    from public.mission_lead_candidates where mission_id = _mission_id;

  with leads as (
    select customer_id from public.mission_lead_candidates where mission_id = _mission_id and customer_id is not null
  )
  select count(*) filter (where q.status in ('sent', 'accepted')),
         count(*) filter (where exists (select 1 from public.quote_acceptances a where a.quote_id = q.id))
    into v_quotes_sent, v_quotes_accepted
    from public.quotes q
   where q.company_id = v_m.company_id
     and (q.customer_id in (select customer_id from leads) or q.lead_id in (select customer_id from leads));

  with leads as (
    select customer_id from public.mission_lead_candidates where mission_id = _mission_id and customer_id is not null
  )
  select count(*), coalesce(sum(i.amount), 0) into v_paid, v_revenue
    from public.invoices i
   where i.company_id = v_m.company_id and i.status = 'paid' and i.customer_id in (select customer_id from leads);

  return jsonb_build_object(
    'mission_id', v_m.id, 'status', v_m.status, 'goal_type', v_m.goal_type,
    'target', v_m.target_value, 'progress', v_m.progress_value,
    'candidates_seen', v_seen, 'not_qualified', v_not_qualified, 'leads_created', v_leads,
    'quotes_sent', v_quotes_sent, 'quotes_accepted', v_quotes_accepted,
    'paid_deals', v_paid, 'paid_revenue', v_revenue,
    'spent', v_m.spent_amount, 'currency', v_m.budget_currency,
    'cost_per_lead', case when v_leads > 0 then round(v_m.spent_amount / v_leads, 2) end,
    'cost_per_paid_deal', case when v_paid > 0 then round(v_m.spent_amount / v_paid, 2) end,
    -- Revenue minus mission spend only; the cost of delivering the work is not known here.
    'revenue_after_mission_spend', v_revenue - v_m.spent_amount,
    'qualification_rate', case when v_seen > 0 then round(v_leads::numeric / v_seen, 3) end);
end; $$;
revoke all on function public.mission_scorecard_internal(uuid) from public, anon, authenticated, service_role;

create or replace function public.mission_scorecard(_mission_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_company uuid;
begin
  select company_id into v_company from public.growth_missions where id = _mission_id;
  if v_company is null then raise exception 'Mission not found' using errcode = 'P0002'; end if;
  if not (auth.role() = 'service_role'
          or (auth.role() = 'authenticated' and public.get_user_company_id(auth.uid()) = v_company)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return public.mission_scorecard_internal(_mission_id);
end; $$;
revoke all on function public.mission_scorecard(uuid) from public, anon;
grant execute on function public.mission_scorecard(uuid) to authenticated, service_role;

create or replace function public.trg_mission_learning_on_end()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_card jsonb; v_outcome text; v_observation text;
begin
  if new.status not in ('completed', 'failed', 'stopped') or old.status = new.status then return new; end if;
  if exists (select 1 from public.growth_learning_records where company_id = new.company_id and evidence ->> 'mission_id' = new.id::text) then
    return new;
  end if;
  v_card := public.mission_scorecard_internal(new.id);
  v_outcome := case when new.status = 'completed' then 'method_confirmed' else 'problem_documented' end;
  v_observation := format('Mission "%s" ended as %s with %s of %s (%s).', new.title, new.status,
    new.progress_value, new.target_value, new.goal_type);
  insert into public.growth_learning_records(company_id, agent_id, skill_version, prompt_version, outcome, observation, evidence, probable_cause)
  values (new.company_id, 'mission-engine', 'missions-v1', 'n/a', v_outcome, v_observation, v_card,
          case when new.status = 'failed' and coalesce((v_card ->> 'candidates_seen')::int, 0) = 0 then 'no_candidates_found'
               when new.status = 'failed' and coalesce((v_card ->> 'qualification_rate')::numeric, 0) < 0.1 then 'low_qualification_rate'
               when new.status = 'failed' then 'deadline_reached'
               when new.status = 'stopped' then 'stopped_by_owner' end);
  return new;
end; $$;
drop trigger if exists mission_learning_on_end on public.growth_missions;
create trigger mission_learning_on_end after update of status on public.growth_missions
  for each row execute function public.trg_mission_learning_on_end();
