-- Meta ad strategies: a company picks rules per campaign, the engine proposes
-- budget changes from its own synced numbers, and a change reaches Meta only
-- inside the company's own ceilings. Everything is off by default.
-- Also fixes: the campaign performance and freshness checks read 'campaign'
-- level insights that the sync never writes; they now add up the ad rows.
-- Rollback: drop the tables and functions below and restore
-- ads_campaign_performance / ads_budget_guard from 2026122315/19.

-- Set only by a sync of every account over the whole period.
alter table public.meta_connections add column if not exists full_sync_at timestamptz;

create table public.meta_strategy_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  enabled boolean not null default false,
  auto_apply boolean not null default false,
  daily_ceiling numeric not null default 0 check (daily_ceiling >= 0 and daily_ceiling <= 1000000),
  monthly_ceiling numeric not null default 0 check (monthly_ceiling >= 0 and monthly_ceiling <= 30000000),
  max_step numeric not null default 50 check (max_step > 0 and max_step <= 100000),
  auto_consent_at timestamptz,
  auto_consent_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.meta_strategy_configs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  meta_campaign_id text not null,
  strategies text[] not null check (strategies <@ array['scale_winner','protect_efficiency','stop_loss']),
  result_action text not null check (result_action ~ '^[a-z0-9_.]{1,100}$'),
  target_cpa numeric not null check (target_cpa > 0),
  tracking_confirmed boolean not null default false,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (company_id, meta_campaign_id),
  unique (id, company_id),
  foreign key (company_id, meta_campaign_id) references public.meta_campaigns(company_id, meta_campaign_id) on delete cascade
);

create table public.meta_strategy_actions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  config_id uuid not null,
  meta_campaign_id text not null,
  strategy text not null,
  kind text not null check (kind in ('budget','pause')),
  old_budget numeric not null,
  new_budget numeric,
  metrics jsonb not null default '{}'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed','approved','sending','applied','failed','unknown','rejected','expired')),
  note text,
  window_end date not null,
  -- the version of the rules the proposal was made under
  rules_version integer not null,
  approved_by uuid references auth.users(id) on delete set null,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- the same evidence never produces a second change
  unique (company_id, meta_campaign_id, window_end),
  foreign key (config_id, company_id) references public.meta_strategy_configs(id, company_id) on delete cascade,
  check ((kind = 'budget') = (new_budget is not null))
);

do $$
declare t text;
begin
  foreach t in array array['meta_strategy_settings','meta_strategy_configs','meta_strategy_actions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (company_id = public.get_user_company_id(auth.uid()))', t || '_select', t);
  end loop;
end $$;

-- Spending the company's money is for its owner or administrator.
create or replace function public.meta_strategy_company()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or public.is_readonly(auth.uid()) or not exists (
    select 1 from public.user_roles r where r.user_id = auth.uid()
      and (r.company_id = v_company or r.role = 'system_admin')
      and r.role in ('owner','company_admin','system_admin')) then
    raise exception 'ads_forbidden' using errcode = '42501';
  end if;
  return v_company;
end $$;

create or replace function public.meta_strategy_save_settings(
  p_enabled boolean, p_auto boolean, p_daily numeric, p_monthly numeric, p_max_step numeric, p_consent boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.meta_strategy_company();
begin
  if p_auto and not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.company_id = v_company and r.role = 'owner') then
    raise exception 'ads_owner_required' using errcode = '42501';
  end if;
  if p_auto and not coalesce(p_consent, false) then raise exception 'ads_consent_missing'; end if;
  if p_enabled and (coalesce(p_daily, 0) <= 0 or coalesce(p_monthly, 0) <= 0) then raise exception 'ads_ceiling_missing'; end if;
  insert into public.meta_strategy_settings (company_id, enabled, auto_apply, daily_ceiling, monthly_ceiling, max_step, auto_consent_at, auto_consent_by)
  values (v_company, p_enabled, p_auto, p_daily, p_monthly, p_max_step,
          case when p_auto then now() end, case when p_auto then auth.uid() end)
  on conflict (company_id) do update set enabled = excluded.enabled, auto_apply = excluded.auto_apply,
    daily_ceiling = excluded.daily_ceiling, monthly_ceiling = excluded.monthly_ceiling, max_step = excluded.max_step,
    auto_consent_at = excluded.auto_consent_at, auto_consent_by = excluded.auto_consent_by, updated_at = now();
  -- the stop button withdraws everything that has not been sent
  if not p_enabled then
    update public.meta_strategy_actions set status = 'rejected', note = 'stopped', updated_at = now()
    where company_id = v_company and status in ('proposed','approved');
  end if;
end $$;

create or replace function public.meta_strategy_save_config(
  p_meta_campaign_id text, p_strategies text[], p_result_action text, p_target_cpa numeric, p_tracking_confirmed boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.meta_strategy_company();
begin
  if not exists (select 1 from public.meta_campaigns c join public.meta_ad_accounts a on a.id = c.ad_account_id
     where c.company_id = v_company and c.meta_campaign_id = p_meta_campaign_id and a.currency = 'DKK') then
    raise exception 'ads_campaign_unsupported';
  end if;
  -- a proposal made under the old rules is no longer what was asked for
  update public.meta_strategy_actions set status = 'expired', note = 'rules_changed', updated_at = now()
    where company_id = v_company and meta_campaign_id = p_meta_campaign_id and status in ('proposed','approved');
  insert into public.meta_strategy_configs (company_id, meta_campaign_id, strategies, result_action, target_cpa, tracking_confirmed)
  values (v_company, p_meta_campaign_id, coalesce(p_strategies, '{}'), p_result_action, p_target_cpa, coalesce(p_tracking_confirmed, false))
  on conflict (company_id, meta_campaign_id) do update set strategies = excluded.strategies,
    result_action = excluded.result_action, target_cpa = excluded.target_cpa,
    tracking_confirmed = excluded.tracking_confirmed,
    version = meta_strategy_configs.version + 1, updated_at = now();
end $$;

create or replace function public.meta_strategy_decide(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.meta_strategy_company();
begin
  update public.meta_strategy_actions set status = case when p_approve then 'approved' else 'rejected' end,
    approved_by = case when p_approve then auth.uid() end, updated_at = now()
  where id = p_id and company_id = v_company and status = 'proposed' and created_at > now() - interval '24 hours';
  if not found then raise exception 'ads_changed_meanwhile'; end if;
end $$;

-- The one door to Meta. Every ceiling is checked here, under one lock per
-- company, at the moment of sending: an approval does not override them.
create or replace function public.meta_strategy_claim(p_limit integer)
returns setof public.meta_strategy_actions language plpgsql security definer set search_path = public as $$
declare
  a public.meta_strategy_actions%rowtype;
  s public.meta_strategy_settings%rowtype;
  v_why text;
  v_daily numeric;
  v_spent numeric;
  v_days int;
  v_taken int := 0;
begin
  update public.meta_strategy_actions set status = 'expired', updated_at = now()
    where status in ('proposed','approved') and created_at <= now() - interval '24 hours';

  for a in
    select x.* from public.meta_strategy_actions x
    join public.meta_strategy_settings t on t.company_id = x.company_id and t.enabled
    where x.status = 'approved' or (x.status = 'proposed' and t.auto_apply)
    order by (x.kind = 'pause') desc, (x.new_budget < x.old_budget) desc nulls last, x.created_at
    for update of x skip locked
  loop
    exit when v_taken >= p_limit;
    perform pg_advisory_xact_lock(hashtextextended('meta_strategy:' || a.company_id::text, 0));
    select * into s from public.meta_strategy_settings where company_id = a.company_id;
    v_why := null;

    if not s.enabled then
      v_why := 'stopped';
    elsif not exists (select 1 from public.meta_strategy_configs c where c.id = a.config_id and c.version = a.rules_version and a.strategy = any (c.strategies)) then
      v_why := 'rules_changed';
    elsif a.kind = 'budget' and exists (select 1 from public.meta_strategy_actions o
        where o.company_id = a.company_id and o.meta_campaign_id = a.meta_campaign_id and o.id <> a.id
          and (o.status in ('sending','unknown') or (o.status = 'applied' and o.sent_at > now() - interval '72 hours'))) then
      v_why := 'cooldown';
    elsif a.kind = 'budget' and a.new_budget > a.old_budget then
      if not exists (select 1 from public.meta_connections m where m.company_id = a.company_id and m.status = 'connected'
           and m.sync_status = 'completed' and m.full_sync_at > now() - interval '26 hours') then
        v_why := 'stale_data';
      elsif a.new_budget - a.old_budget > s.max_step or a.new_budget > a.old_budget * 1.2 then
        v_why := 'step_too_large';
      else
        -- daily budgets of every campaign under rules, counting changes on the way
        select coalesce(sum(greatest(m.daily_budget, coalesce((
                 select max(o.new_budget) from public.meta_strategy_actions o
                 where o.company_id = m.company_id and o.meta_campaign_id = m.meta_campaign_id
                   and o.status in ('sending','unknown')), 0))), 0)
          into v_daily
          from public.meta_strategy_configs c
          join public.meta_campaigns m on m.company_id = c.company_id and m.meta_campaign_id = c.meta_campaign_id
          where c.company_id = a.company_id and m.meta_campaign_id <> a.meta_campaign_id
            and upper(coalesce(m.effective_status, m.status, '')) = 'ACTIVE';
        v_daily := v_daily + a.new_budget;
        select coalesce(sum(i.spend), 0) into v_spent from public.meta_daily_insights i
          join public.meta_strategy_configs c on c.company_id = i.company_id and c.meta_campaign_id = i.campaign_id
          where i.company_id = a.company_id and i.level = 'ad' and i.insight_date >= date_trunc('month', now())::date;
        v_days := (date_trunc('month', now()) + interval '1 month')::date - current_date;
        if v_daily > s.daily_ceiling then
          v_why := 'daily_ceiling';
        elsif v_spent + v_daily * v_days > s.monthly_ceiling then
          v_why := 'monthly_ceiling';
        end if;
      end if;
    end if;

    if v_why is not null then
      update public.meta_strategy_actions set note = v_why, updated_at = now() where id = a.id;
      continue;
    end if;
    update public.meta_strategy_actions set status = 'sending', note = null, sent_at = now(), updated_at = now()
      where id = a.id returning * into a;
    v_taken := v_taken + 1;
    return next a;
  end loop;
end $$;

-- Asked again just before writing: the stop button works on queued changes too.
create or replace function public.meta_strategy_may_send(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.meta_strategy_actions a
    join public.meta_strategy_settings s on s.company_id = a.company_id
    join public.meta_strategy_configs c on c.id = a.config_id
    where a.id = p_id and a.status = 'sending' and s.enabled and c.version = a.rules_version
      and (a.approved_by is not null or s.auto_apply))
$$;

-- The action and the budget it changed move together, so no ceiling check can
-- see one without the other.
create or replace function public.meta_strategy_finish(p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.meta_strategy_actions%rowtype;
begin
  if p_status not in ('applied','failed','unknown') then raise exception 'ads_bad_status'; end if;
  select * into a from public.meta_strategy_actions where id = p_id and status in ('sending','unknown');
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('meta_strategy:' || a.company_id::text, 0));
  update public.meta_strategy_actions set status = p_status, note = p_note, updated_at = now() where id = p_id;
  if p_status = 'applied' then
    update public.meta_campaigns set
      daily_budget = case when a.kind = 'budget' then a.new_budget else daily_budget end,
      status = case when a.kind = 'pause' then 'PAUSED' else status end,
      effective_status = case when a.kind = 'pause' then 'PAUSED' else effective_status end
    where company_id = a.company_id and meta_campaign_id = a.meta_campaign_id;
  end if;
end $$;

revoke all on function public.meta_strategy_may_send(uuid) from public, anon, authenticated;
revoke all on function public.meta_strategy_finish(uuid, text, text) from public, anon, authenticated;
grant execute on function public.meta_strategy_may_send(uuid) to service_role;
grant execute on function public.meta_strategy_finish(uuid, text, text) to service_role;
revoke all on function public.meta_strategy_company() from public, anon, authenticated;
revoke all on function public.meta_strategy_claim(integer) from public, anon, authenticated;
grant execute on function public.meta_strategy_claim(integer) to service_role;
revoke all on function public.meta_strategy_save_settings(boolean, boolean, numeric, numeric, numeric, boolean) from public, anon;
revoke all on function public.meta_strategy_save_config(text, text[], text, numeric, boolean) from public, anon;
revoke all on function public.meta_strategy_decide(uuid, boolean) from public, anon;
grant execute on function public.meta_strategy_save_settings(boolean, boolean, numeric, numeric, numeric, boolean) to authenticated;
grant execute on function public.meta_strategy_save_config(text, text[], text, numeric, boolean) to authenticated;
grant execute on function public.meta_strategy_decide(uuid, boolean) to authenticated;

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
    left join public.meta_daily_insights i on i.company_id = c.company_id and i.level = 'ad'
         and i.campaign_id = c.meta_campaign_id and i.insight_date > current_date - greatest(1, least(_days, 90))
   where c.company_id = _company_id
   group by c.company_id, c.meta_campaign_id, c.name, c.effective_status, c.status, c.daily_budget, c.synced_at;
$$;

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
    -- a campaign under rules is only raised through them and their ceilings
    if exists (select 1 from public.meta_strategy_configs c where c.company_id = _company_id
         and c.meta_campaign_id = _meta_campaign_id and cardinality(c.strategies) > 0) then
      return jsonb_build_object('allowed', false, 'reason', 'managed_by_strategy');
    end if;
    select extract(epoch from _at - max(synced_at)) / 3600.0 into v_age
      from public.meta_daily_insights where company_id = _company_id and level = 'ad' and campaign_id = _meta_campaign_id;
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
