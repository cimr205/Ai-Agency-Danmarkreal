-- Paid growth guard: the AI may propose ad changes from real performance, but
-- a budget increase only passes with fresh spend data, a bounded step and the
-- owner's permission (max daily amount, frequency). Pausing a losing campaign
-- is the safe direction and still goes through the same gate.
-- Publishing stays in the campaign wizard (meta-publish-campaign), run by a person.
-- Rollback: drop the functions below and delete the two catalog rows.

insert into public.ai_action_catalog
  (action_name, category, risk, autonomy, resource_field, amount_field, discount_field, requires_frequency_cap, sensitive_scope, description_key)
values
  ('ads.campaign.pause',   'marketing', 'medium', 'grantable', 'campaign_id', null,          null, true, null, 'adsCampaignPause'),
  ('ads.budget.change',    'marketing', 'high',   'grantable', 'campaign_id', 'daily_budget', null, true, null, 'adsBudgetChange')
on conflict (action_name) do update set
  category = excluded.category, risk = excluded.risk, autonomy = excluded.autonomy,
  resource_field = excluded.resource_field, amount_field = excluded.amount_field,
  requires_frequency_cap = excluded.requires_frequency_cap, description_key = excluded.description_key, updated_at = now();

-- Performance per campaign from synced insights. Conversions are what Meta
-- reports; leads in the CRM with the campaign attributed are counted apart.
create or replace function public.ads_campaign_performance(_company_id uuid, _days integer default 7)
returns table(meta_campaign_id text, name text, status text, daily_budget numeric, spend numeric, conversions numeric,
              crm_leads bigint, cost_per_conversion numeric, data_age_hours numeric)
language sql stable security definer set search_path = public as $$
  select c.meta_campaign_id, c.name, coalesce(c.effective_status, c.status), c.daily_budget,
         coalesce(sum(i.spend), 0), coalesce(sum(i.conversions), 0),
         (select count(*) from public.customers cu where cu.company_id = c.company_id
            and cu.attribution ->> 'meta_campaign_id' = c.meta_campaign_id
            and cu.created_at > now() - make_interval(days => greatest(1, least(_days, 90)))),
         case when coalesce(sum(i.conversions), 0) > 0 then round(sum(i.spend) / sum(i.conversions), 2) end,
         round(extract(epoch from now() - coalesce(max(i.synced_at), c.synced_at)) / 3600.0, 1)
    from public.meta_campaigns c
    left join public.meta_daily_insights i on i.company_id = c.company_id and i.level = 'campaign'
         and i.external_object_id = c.meta_campaign_id and i.insight_date > current_date - greatest(1, least(_days, 90))
   where c.company_id = _company_id
   group by c.company_id, c.meta_campaign_id, c.name, c.effective_status, c.status, c.daily_budget, c.synced_at;
$$;
revoke all on function public.ads_campaign_performance(uuid, integer) from public, anon, authenticated;
grant execute on function public.ads_campaign_performance(uuid, integer) to service_role;

-- Member-facing view of the same numbers for the caller's own company.
create or replace function public.my_ads_performance(_days integer default 7)
returns table(meta_campaign_id text, name text, status text, daily_budget numeric, spend numeric, conversions numeric,
              crm_leads bigint, cost_per_conversion numeric, data_age_hours numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query select * from public.ads_campaign_performance(v_company, _days);
end; $$;
revoke all on function public.my_ads_performance(integer) from public, anon;
grant execute on function public.my_ads_performance(integer) to authenticated;

-- The guard every budget change passes before any provider call.
create or replace function public.ads_budget_guard(_company_id uuid, _meta_campaign_id text, _new_daily_budget numeric, _at timestamptz default now())
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_c public.meta_campaigns;
  v_age numeric;
  v_policy jsonb;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_c from public.meta_campaigns where company_id = _company_id and meta_campaign_id = _meta_campaign_id;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'unknown_campaign'); end if;
  if _new_daily_budget is null or _new_daily_budget < 0 then return jsonb_build_object('allowed', false, 'reason', 'invalid_amount'); end if;

  if _new_daily_budget > coalesce(v_c.daily_budget, 0) then
    select extract(epoch from _at - max(synced_at)) / 3600.0 into v_age
      from public.meta_daily_insights where company_id = _company_id and level = 'campaign' and external_object_id = _meta_campaign_id;
    -- No increase on stale or missing spend data.
    if v_age is null or v_age > 26 then
      return jsonb_build_object('allowed', false, 'reason', 'stale_spend', 'data_age_hours', round(coalesce(v_age, -1), 1));
    end if;
    -- No jumps: at most +50 % per change, so a bad decision stays small.
    if coalesce(v_c.daily_budget, 0) > 0 and _new_daily_budget > v_c.daily_budget * 1.5 then
      return jsonb_build_object('allowed', false, 'reason', 'step_too_large', 'max_next', round(v_c.daily_budget * 1.5, 2));
    end if;
  end if;

  v_policy := public.evaluate_ai_action_policy(_company_id, 'ads.budget.change',
    jsonb_build_object('campaign_id', _meta_campaign_id, 'daily_budget', _new_daily_budget), _at);
  return jsonb_build_object('allowed', v_policy ->> 'decision' = 'allow', 'reason', coalesce(v_policy ->> 'reason', v_policy ->> 'decision'),
    'decision', v_policy ->> 'decision', 'current_daily_budget', v_c.daily_budget);
end; $$;
revoke all on function public.ads_budget_guard(uuid, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.ads_budget_guard(uuid, text, numeric, timestamptz) to service_role;

-- Optimisation proposals from evidence, never executed here: a campaign that
-- spent without any conversion is proposed paused; the cheapest converting
-- campaign with fresh data is proposed +20 % within the guard.
create or replace function public.propose_ads_optimizations(_company_id uuid, _min_spend numeric default 300)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_owner uuid;
  v_best record;
  v_guard jsonb;
  v_out jsonb := '[]'::jsonb;
  v_key text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select ur.user_id into v_owner from public.user_roles ur
   where ur.company_id = _company_id and ur.role in ('owner', 'company_admin') order by ur.role = 'owner' desc limit 1;
  if v_owner is null then return jsonb_build_object('proposed', 0, 'reason', 'no_owner'); end if;

  for r in select * from public.ads_campaign_performance(_company_id, 7) p where upper(coalesce(p.status, '')) = 'ACTIVE' loop
    if r.spend >= _min_spend and r.conversions = 0 and r.crm_leads = 0 then
      v_key := 'ads-opt:pause:' || r.meta_campaign_id || ':' || to_char(current_date, 'IYYY-IW');
      insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
        execution_function, execution_payload, payload, rationale, risk_level, confirmation_required, connector, suggested_by, entity_type, entity_id)
      values (_company_id, v_owner, v_key, v_key, 'ads.campaign.pause', 'marketing', 'Pause: ' || r.name, 'proposed', 'ads.campaign.pause',
        jsonb_build_object('campaign_id', r.meta_campaign_id), jsonb_build_object('campaign_id', r.meta_campaign_id),
        format('%s DKK brugt de seneste 7 dage uden konverteringer eller leads.', r.spend), 'medium', true, 'meta', 'ads-optimizer',
        'meta_campaign', r.meta_campaign_id)
      on conflict (company_id, idempotency_key) where idempotency_key is not null do nothing;
      v_out := v_out || jsonb_build_object('campaign', r.meta_campaign_id, 'proposal', 'pause', 'spend', r.spend);
    end if;
  end loop;

  select * into v_best from public.ads_campaign_performance(_company_id, 7) p
   where upper(coalesce(p.status, '')) = 'ACTIVE' and p.conversions >= 3 and p.data_age_hours <= 26 and coalesce(p.daily_budget, 0) > 0
   order by p.cost_per_conversion asc limit 1;
  if v_best.meta_campaign_id is not null then
    v_guard := public.ads_budget_guard(_company_id, v_best.meta_campaign_id, round(v_best.daily_budget * 1.2, 2));
    if v_guard ->> 'reason' not in ('stale_spend', 'step_too_large', 'unknown_campaign') then
      v_key := 'ads-opt:raise:' || v_best.meta_campaign_id || ':' || to_char(current_date, 'IYYY-IW');
      insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
        execution_function, execution_payload, payload, rationale, risk_level, confirmation_required, connector, suggested_by, entity_type, entity_id,
        policy_decision)
      values (_company_id, v_owner, v_key, v_key, 'ads.budget.change', 'marketing', 'Hæv budget: ' || v_best.name, 'proposed', 'ads.budget.change',
        jsonb_build_object('campaign_id', v_best.meta_campaign_id, 'daily_budget', round(v_best.daily_budget * 1.2, 2)),
        jsonb_build_object('campaign_id', v_best.meta_campaign_id, 'daily_budget', round(v_best.daily_budget * 1.2, 2)),
        format('Laveste pris pr. konvertering (%s DKK) med friske data; +20 %% inden for jeres ramme.', v_best.cost_per_conversion),
        'high', true, 'meta', 'ads-optimizer', 'meta_campaign', v_best.meta_campaign_id, v_guard)
      on conflict (company_id, idempotency_key) where idempotency_key is not null do nothing;
      v_out := v_out || jsonb_build_object('campaign', v_best.meta_campaign_id, 'proposal', 'raise', 'guard', v_guard);
    end if;
  end if;
  return jsonb_build_object('proposed', jsonb_array_length(v_out), 'items', v_out);
end; $$;
revoke all on function public.propose_ads_optimizations(uuid, numeric) from public, anon, authenticated;
grant execute on function public.propose_ads_optimizations(uuid, numeric) to service_role;
