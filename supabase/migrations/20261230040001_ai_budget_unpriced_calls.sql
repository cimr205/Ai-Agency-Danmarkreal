-- AI-3: a call without a configured price counted as 0 DKK against the budget,
-- so the budget could never be reached. Unpriced calls now count at a
-- deliberately high estimate (25 DKK per million input tokens, 110 DKK per
-- million output tokens). The ledger itself keeps cost_dkk null: an estimate
-- is never written as a real cost. An owner whose models are free sets
-- AI_PRICE_IN_USD_PER_MTOK=0 and AI_PRICE_OUT_USD_PER_MTOK=0.
--
-- Rollback: restore ai_budget_status from 20261223200000_ai_usage_ledger.sql.

create or replace function public.ai_budget_status(_company_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_limit numeric; v_used numeric; v_estimated numeric; v_unpriced bigint; v_tokens bigint;
        v_from timestamptz := date_trunc('month', now() at time zone 'Europe/Copenhagen') at time zone 'Europe/Copenhagen';
begin
  if auth.role() <> 'service_role' and _company_id is distinct from public.get_user_company_id(auth.uid()) then
    raise exception 'Not your company' using errcode = '42501';
  end if;
  select monthly_limit_dkk into v_limit from public.ai_budgets where company_id = _company_id;
  select coalesce(sum(cost_dkk), 0),
         coalesce(sum((input_tokens * 25.0 + output_tokens * 110.0) / 1000000) filter (where cost_dkk is null), 0),
         count(*) filter (where cost_dkk is null), coalesce(sum(input_tokens + output_tokens), 0)
    into v_used, v_estimated, v_unpriced, v_tokens
    from public.ai_usage_events where company_id = _company_id and created_at >= v_from;
  return jsonb_build_object('limit_dkk', v_limit, 'used_dkk', round(v_used + v_estimated, 2), 'estimated_dkk', round(v_estimated, 4),
                            'unpriced_calls', v_unpriced, 'tokens', v_tokens,
                            'allowed', v_limit is null or v_used + v_estimated < v_limit, 'since', v_from);
end; $$;
revoke all on function public.ai_budget_status(uuid) from public, anon;
grant execute on function public.ai_budget_status(uuid) to authenticated, service_role;
