-- AI usage and cost per company, agent, mission, journey and sales channel.
-- Every model call the engine makes is recorded by the worker (service role)
-- with its token counts and, when the owner has configured prices, its cost.
-- The owner sets a monthly AI budget; when it is used up the agents stop
-- calling models and the deterministic paths take over (nothing is sent
-- that would not otherwise be sent).
--
-- Rollback: drop function ai_usage_summary, ai_budget_status, set_ai_budget, record_ai_usage;
-- drop table ai_budgets, ai_usage_events.

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  agent text not null check (agent ~ '^[a-z][a-z0-9-]{1,40}$'),
  model text check (char_length(model) <= 200),
  mission_id uuid references public.growth_missions(id) on delete set null,
  journey_id uuid references public.sales_journeys(id) on delete set null,
  channel text check (channel in ('email', 'social', 'research', 'strategy', 'eval', 'other')),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_dkk numeric(12,4) check (cost_dkk is null or cost_dkk >= 0),
  outcome text not null default 'used' check (char_length(outcome) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_events_company_idx on public.ai_usage_events(company_id, created_at desc);
create index if not exists ai_usage_events_mission_idx on public.ai_usage_events(mission_id) where mission_id is not null;

alter table public.ai_usage_events enable row level security;
drop policy if exists "Members view AI usage" on public.ai_usage_events;
create policy "Members view AI usage" on public.ai_usage_events
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.ai_usage_events from anon, authenticated;
revoke all on public.ai_usage_events from anon;

create table if not exists public.ai_budgets (
  company_id uuid primary key references public.companies(id) on delete cascade,
  monthly_limit_dkk numeric(12,2) not null check (monthly_limit_dkk >= 0),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.ai_budgets enable row level security;
drop policy if exists "Members view AI budget" on public.ai_budgets;
create policy "Members view AI budget" on public.ai_budgets
  for select to authenticated using (company_id = public.get_user_company_id(auth.uid()));
revoke insert, update, delete on public.ai_budgets from anon, authenticated;
revoke all on public.ai_budgets from anon;

create or replace function public.record_ai_usage(_event jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_company uuid := (_event ->> 'company_id')::uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.companies where id = v_company) then raise exception 'Unknown company' using errcode = '22023'; end if;
  -- A mission or journey must belong to the same company.
  if (_event ->> 'mission_id') is not null and not exists (select 1 from public.growth_missions where id = (_event ->> 'mission_id')::uuid and company_id = v_company) then
    raise exception 'Mission belongs to another company' using errcode = '42501';
  end if;
  if (_event ->> 'journey_id') is not null and not exists (select 1 from public.sales_journeys where id = (_event ->> 'journey_id')::uuid and company_id = v_company) then
    raise exception 'Journey belongs to another company' using errcode = '42501';
  end if;
  insert into public.ai_usage_events(company_id, agent, model, mission_id, journey_id, channel, input_tokens, output_tokens, cost_dkk, outcome)
  values (v_company, _event ->> 'agent', left(_event ->> 'model', 200), (_event ->> 'mission_id')::uuid, (_event ->> 'journey_id')::uuid,
          coalesce(_event ->> 'channel', 'other'), coalesce((_event ->> 'input_tokens')::int, 0), coalesce((_event ->> 'output_tokens')::int, 0),
          (_event ->> 'cost_dkk')::numeric, coalesce(left(_event ->> 'outcome', 200), 'used'))
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_ai_usage(jsonb) from public, anon, authenticated;
grant execute on function public.record_ai_usage(jsonb) to service_role;

-- Owner/admin sets the company's monthly AI budget (null limit removes it).
create or replace function public.set_ai_budget(_monthly_limit_dkk numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not (public.has_role(auth.uid(), 'owner') or public.is_company_admin(auth.uid())) then
    raise exception 'Only the owner or an admin can set the AI budget' using errcode = '42501';
  end if;
  if _monthly_limit_dkk is null then delete from public.ai_budgets where company_id = v_company; return public.ai_budget_status(v_company); end if;
  if _monthly_limit_dkk < 0 or _monthly_limit_dkk > 1000000 then raise exception 'Invalid budget' using errcode = '22023'; end if;
  insert into public.ai_budgets(company_id, monthly_limit_dkk, updated_by) values (v_company, _monthly_limit_dkk, auth.uid())
  on conflict (company_id) do update set monthly_limit_dkk = excluded.monthly_limit_dkk, updated_by = excluded.updated_by, updated_at = now();
  return public.ai_budget_status(v_company);
end; $$;

-- Used this calendar month (Copenhagen time) against the limit. Calls whose
-- cost is unknown are counted in tokens and reported, never silently free.
create or replace function public.ai_budget_status(_company_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_limit numeric; v_used numeric; v_unpriced bigint; v_tokens bigint;
        v_from timestamptz := date_trunc('month', now() at time zone 'Europe/Copenhagen') at time zone 'Europe/Copenhagen';
begin
  if auth.role() <> 'service_role' and _company_id is distinct from public.get_user_company_id(auth.uid()) then
    raise exception 'Not your company' using errcode = '42501';
  end if;
  select monthly_limit_dkk into v_limit from public.ai_budgets where company_id = _company_id;
  select coalesce(sum(cost_dkk), 0), count(*) filter (where cost_dkk is null), coalesce(sum(input_tokens + output_tokens), 0)
    into v_used, v_unpriced, v_tokens
    from public.ai_usage_events where company_id = _company_id and created_at >= v_from;
  return jsonb_build_object('limit_dkk', v_limit, 'used_dkk', round(v_used, 2), 'unpriced_calls', v_unpriced, 'tokens', v_tokens,
                            'allowed', v_limit is null or v_used < v_limit, 'since', v_from);
end; $$;
revoke all on function public.ai_budget_status(uuid) from public, anon;
grant execute on function public.ai_budget_status(uuid) to authenticated, service_role;
revoke all on function public.set_ai_budget(numeric) from public, anon;
grant execute on function public.set_ai_budget(numeric) to authenticated;

-- Usage grouped by agent, channel and mission for the caller's company.
create or replace function public.ai_usage_summary(_since timestamptz default now() - interval '30 days')
returns jsonb
language sql stable security definer set search_path = public as $$
  with e as (select * from public.ai_usage_events where company_id = public.get_user_company_id(auth.uid()) and created_at >= _since)
  select jsonb_build_object(
    'by_agent', coalesce((select jsonb_object_agg(agent, x) from (select agent, jsonb_build_object('calls', count(*), 'tokens', sum(input_tokens + output_tokens), 'cost_dkk', round(sum(cost_dkk), 2)) x from e group by agent) a), '{}'::jsonb),
    'by_channel', coalesce((select jsonb_object_agg(coalesce(channel, 'other'), x) from (select channel, jsonb_build_object('calls', count(*), 'tokens', sum(input_tokens + output_tokens), 'cost_dkk', round(sum(cost_dkk), 2)) x from e group by channel) c), '{}'::jsonb),
    'by_mission', coalesce((select jsonb_object_agg(mission_id::text, x) from (select mission_id, jsonb_build_object('calls', count(*), 'tokens', sum(input_tokens + output_tokens), 'cost_dkk', round(sum(cost_dkk), 2)) x from e where mission_id is not null group by mission_id) m), '{}'::jsonb),
    'total', jsonb_build_object('calls', (select count(*) from e), 'tokens', (select coalesce(sum(input_tokens + output_tokens), 0) from e), 'cost_dkk', (select round(coalesce(sum(cost_dkk), 0), 2) from e),
                                'unpriced_calls', (select count(*) from e where cost_dkk is null)));
$$;
revoke all on function public.ai_usage_summary(timestamptz) from public, anon;
grant execute on function public.ai_usage_summary(timestamptz) to authenticated;
