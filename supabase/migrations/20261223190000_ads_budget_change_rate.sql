-- Meta allows a budget to change at most 4 times per hour (Marketing API
-- rate limiting, December 2026). The guard now refuses a fifth change
-- within the hour instead of letting Meta reject it after we decided.
--
-- Rollback: restore ads_budget_guard from 20261223150000_ads_budget_guard.sql.

create or replace function public.ads_budget_guard(_company_id uuid, _meta_campaign_id text, _new_daily_budget numeric, _at timestamptz default now())
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_c public.meta_campaigns;
  v_age numeric;
  v_policy jsonb;
  v_recent int;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_c from public.meta_campaigns where company_id = _company_id and meta_campaign_id = _meta_campaign_id;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'unknown_campaign'); end if;
  if _new_daily_budget is null or _new_daily_budget < 0 then return jsonb_build_object('allowed', false, 'reason', 'invalid_amount'); end if;

  select count(*) into v_recent from public.autopilot_actions
   where company_id = _company_id and coalesce(execution_function, action_type) = 'ads.budget.change'
     and coalesce(execution_payload, payload) ->> 'campaign_id' = _meta_campaign_id
     and status in ('executing', 'completed', 'executed') and coalesce(last_attempt_at, updated_at) > _at - interval '1 hour';
  if v_recent >= 4 then
    return jsonb_build_object('allowed', false, 'reason', 'meta_change_rate', 'changes_last_hour', v_recent);
  end if;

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
