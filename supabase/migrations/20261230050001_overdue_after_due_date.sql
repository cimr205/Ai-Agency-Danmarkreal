-- An invoice is overdue from the day after its due date, by the Danish calendar
-- (the same rule as the frontend). due_date < now() counted it on the due day.
--
-- Money in unlike currencies is never added, and there are no exchange rates
-- here: every total below is DKK only (identical to before for DKK data), and
-- the other currencies are listed beside it. Overdue totals are what is still
-- owed: received, unreversed payments are subtracted.
CREATE OR REPLACE FUNCTION public.get_dashboard_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with
  lead_counts as (
    select
      count(*) as total,
      count(*) filter (where status = 'new') as new,
      count(*) filter (where status = 'contacted') as contacted,
      count(*) filter (where status = 'qualified') as qualified,
      count(*) filter (where created_at >= date_trunc('month', now())) as new_this_month
    from public.customers
    where record_type = 'lead'
  ),
  deal_counts as (
    select
      count(*) as total,
      coalesce(sum(value), 0) as value,
      count(*) filter (where stage = 'won') as won,
      count(*) filter (where stage = 'lost') as lost,
      coalesce(sum(value) filter (where stage = 'won'), 0) as won_value,
      coalesce(sum(value) filter (where stage not in ('won', 'lost')), 0) as open_value
    from public.deals
  ),
  employee_counts as (
    select count(*) as total, count(*) filter (where is_active) as active
    from public.employee_profiles
    where company_id = public.get_user_company_id(auth.uid())
  ),
  task_counts as (
    select
      count(*) filter (where status = 'pending') as pending,
      count(*) filter (where status = 'completed') as completed,
      count(*) filter (where status = 'in_progress') as in_progress
    from public.tasks
  ),
  email_counts as (
    select count(*) as total, count(*) filter (where is_read = false) as unread
    from public.emails
    where company_id = public.get_user_company_id(auth.uid())
      and user_id = auth.uid()
  ),
  customer_counts as (
    select count(*) as total from public.customers where record_type = 'customer'
  ),
  invoice_counts as (
    select
      count(*) as total,
      count(*) filter (where status = 'paid') as paid,
      count(*) filter (where status in ('sent', 'overdue') and due_date is not null and due_date < (now() at time zone 'Europe/Copenhagen')::date) as overdue,
      coalesce(sum(amount) filter (where currency = 'DKK'), 0) as total_value,
      coalesce(sum(greatest(amount - coalesce((select sum(p.amount) from public.payments p where p.invoice_id = invoices.id and p.status = 'completed' and p.reversed_at is null), 0), 0)) filter (where currency = 'DKK' and status in ('sent', 'overdue') and due_date is not null and due_date < (now() at time zone 'Europe/Copenhagen')::date), 0) as overdue_value,
      coalesce(sum(amount) filter (where currency = 'DKK' and status in ('sent', 'paid', 'overdue') and created_at >= date_trunc('month', now())), 0) as month_value,
      coalesce(sum(amount) filter (
        where currency = 'DKK' and status in ('sent', 'paid', 'overdue')
          and created_at >= date_trunc('month', now()) - interval '1 month'
          and created_at < date_trunc('month', now())
      ), 0) as last_month_value
    from public.invoices
  ),
  invoice_other as (
    select currency,
      coalesce(sum(amount), 0) as total_value,
      coalesce(sum(greatest(amount - coalesce((select sum(p.amount) from public.payments p where p.invoice_id = invoices.id and p.status = 'completed' and p.reversed_at is null), 0), 0)) filter (where status in ('sent', 'overdue') and due_date is not null and due_date < (now() at time zone 'Europe/Copenhagen')::date), 0) as overdue_value,
      coalesce(sum(amount) filter (where status in ('sent', 'paid', 'overdue') and created_at >= date_trunc('month', now())), 0) as month_value,
      coalesce(sum(amount) filter (
        where status in ('sent', 'paid', 'overdue')
          and created_at >= date_trunc('month', now()) - interval '1 month'
          and created_at < date_trunc('month', now())
      ), 0) as last_month_value
    from public.invoices
    where currency <> 'DKK'
    group by currency
  ),
  -- Actual cash received: completed, non-reversed payments, bucketed by the
  -- date money moved (paid_at, falling back to created_at like revenue_days
  -- already does below).
  received as (
    select p.amount, coalesce(p.paid_at, p.created_at) as at, coalesce(i.currency, 'DKK') as currency
    from public.payments p
    left join public.invoices i on i.id = p.invoice_id
    where p.status = 'completed' and p.reversed_at is null
  ),
  payment_counts as (
    select
      coalesce(sum(amount) filter (where at >= date_trunc('month', now())), 0) as month_value,
      coalesce(sum(amount) filter (
        where at >= date_trunc('month', now()) - interval '1 month' and at < date_trunc('month', now())
      ), 0) as last_month_value
    from received
    where currency = 'DKK'
  ),
  payment_other as (
    select currency, coalesce(sum(amount) filter (where at >= date_trunc('month', now())), 0) as month_value
    from received
    where currency <> 'DKK'
    group by currency
  ),

  -- Pipeline stages: named stages from pipeline_stages, plus any deal stage
  -- value that has no matching named stage (mirrors the old client fallback).
  pipeline_named_stages as (
    select
      lower(regexp_replace(trim(ps.name), '\s+', '_', 'g')) as key,
      ps.name,
      coalesce(ps.color, '#3B82F6') as color,
      ps.order_index
    from public.pipeline_stages ps
  ),
  deal_stage_values as (
    select distinct
      lower(regexp_replace(trim(d.stage), '\s+', '_', 'g')) as key,
      d.stage as name
    from public.deals d
    where d.stage is not null and trim(d.stage) <> ''
  ),
  combined_stages as (
    select
      coalesce(p.key, ds.key) as key,
      coalesce(p.name, ds.name) as name,
      coalesce(p.color, '#64748B') as color,
      coalesce(p.order_index, 999) as order_index
    from pipeline_named_stages p
    full outer join deal_stage_values ds on ds.key = p.key
  ),
  pipeline_stage_rows as (
    select
      cs.name,
      cs.color,
      (
        select count(*) from public.deals d
        where lower(regexp_replace(trim(d.stage), '\s+', '_', 'g')) = cs.key
      ) as count,
      (
        select coalesce(sum(d.value), 0) from public.deals d
        where lower(regexp_replace(trim(d.stage), '\s+', '_', 'g')) = cs.key
      ) as value,
      (
        select count(*) from public.deals d
        where lower(regexp_replace(trim(d.stage), '\s+', '_', 'g')) = cs.key
          and cs.key not in ('won', 'lost')
          and d.updated_at < now() - interval '10 days'
      ) as stalled
    from combined_stages cs
    order by cs.order_index
  ),

  revenue_days as (
    select
      (coalesce(paid_at, created_at))::date as day,
      sum(amount) as value
    from public.invoices
    where currency = 'DKK' and status in ('sent', 'paid', 'overdue') and created_at >= date_trunc('month', now())
    group by 1
  ),
  revenue_days_recent as (
    select day, value from revenue_days order by day desc limit 8
  ),

  trend_days as (
    select gs::date as day
    from generate_series(current_date - interval '13 days', current_date, interval '1 day') gs
  ),
  leads_by_day as (
    select created_at::date as day, count(*) as c
    from public.customers
    where record_type = 'lead' and created_at >= current_date - interval '13 days'
    group by 1
  ),
  deals_by_day as (
    select
      created_at::date as day,
      count(*) as c,
      coalesce(sum(value) filter (where stage = 'won'), 0) as won_v
    from public.deals
    where created_at >= current_date - interval '13 days'
    group by 1
  ),

  today_meetings as (
    select id, title, start_time, end_time
    from public.calendar_events
    where start_time >= date_trunc('day', now())
      and start_time < date_trunc('day', now()) + interval '1 day'
    order by start_time
    limit 6
  ),
  today_tasks as (
    select id, title, due_date, priority
    from public.tasks
    where status <> 'completed'
    order by due_date asc nulls last
    limit 6
  ),

  followup_scored as (
    select
      l.id, l.name, l.company_name, l.status, l.score, l.value,
      greatest(0, floor(extract(epoch from (now() - coalesce(l.last_touched_at, l.created_at))) / 86400))::int as days_since_contact,
      (l.next_followup_at is not null and l.next_followup_at < now()) as overdue,
      (least(greatest(0, floor(extract(epoch from (now() - coalesce(l.last_touched_at, l.created_at))) / 86400))::int, 30) * 2)
        + (case when l.value is not null then least(l.value / 5000.0, 30) else 0 end)
        + (coalesce(l.score, 0) * 1.5)
        + (case when l.next_followup_at is not null and l.next_followup_at < now() then 40 else 0 end)
        as priority
    from public.customers l
    where l.record_type = 'lead' and l.status not in ('customer', 'unqualified')
  ),

  focus_invoices as (
    select
      'invoice' as kind, i.id,
      i.invoice_number as label, c.name as company, i.amount,
      greatest(0, floor(extract(epoch from (now() - i.due_date)) / 86400))::int as days,
      null::text as stage, false as overdue,
      (100 + greatest(0, floor(extract(epoch from (now() - i.due_date)) / 86400)) * 2 + least(i.amount / 1000, 50))::numeric as weight
    from public.invoices i
    left join public.customers c on c.id = i.customer_id
    where i.status in ('sent', 'overdue') and i.due_date is not null and i.due_date < (now() at time zone 'Europe/Copenhagen')::date
    order by i.due_date asc
    limit 3
  ),
  focus_deals as (
    select
      'deal' as kind, d.id,
      d.title as label, null::text as company, d.value as amount,
      floor(extract(epoch from (now() - d.updated_at)) / 86400)::int as days,
      d.stage, false as overdue,
      (60 + floor(extract(epoch from (now() - d.updated_at)) / 86400) * 1.2 + least(d.value / 2000, 40))::numeric as weight
    from public.deals d
    where d.stage not in ('won', 'lost') and d.updated_at < now() - interval '10 days'
    order by d.updated_at asc
    limit 3
  ),
  focus_leads as (
    select
      'lead' as kind, id,
      name as label, company_name as company, value as amount,
      days_since_contact as days,
      null::text as stage, overdue,
      priority as weight
    from followup_scored
    where overdue or days_since_contact >= 7
    order by priority desc
    limit 3
  ),
  focus_top as (
    select * from (
      select * from focus_invoices
      union all
      select * from focus_deals
      union all
      select * from focus_leads
    ) all_focus
    order by weight desc
    limit 5
  )

  select jsonb_build_object(
    'leads', (select jsonb_build_object('total', total, 'new', new, 'contacted', contacted, 'qualified', qualified, 'newThisMonth', new_this_month) from lead_counts),
    'deals', (select jsonb_build_object('total', total, 'value', value, 'won', won, 'lost', lost, 'wonValue', won_value, 'openValue', open_value) from deal_counts),
    'employees', (select jsonb_build_object('total', total, 'active', active) from employee_counts),
    'tasks', (select jsonb_build_object('pending', pending, 'completed', completed, 'inProgress', in_progress) from task_counts),
    'emails', (select jsonb_build_object('total', total, 'unread', unread) from email_counts),
    'customers', (select jsonb_build_object('total', total) from customer_counts),
    'invoices', (
      select jsonb_build_object(
        'total', total, 'paid', paid, 'overdue', overdue, 'totalValue', total_value,
        'overdueValue', overdue_value, 'monthValue', month_value, 'lastMonthValue', last_month_value,
        'otherCurrencies', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'totalValue', total_value,
          'overdueValue', overdue_value, 'monthValue', month_value, 'lastMonthValue', last_month_value) order by currency) from invoice_other), '[]'::jsonb)
      ) from invoice_counts
    ),
    'payments', (
      select jsonb_build_object('monthValue', month_value, 'lastMonthValue', last_month_value,
        'otherCurrencies', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'monthValue', month_value) order by currency) from payment_other), '[]'::jsonb))
      from payment_counts
    ),
    'pipeline', jsonb_build_object(
      'stages', coalesce(
        (select jsonb_agg(jsonb_build_object('name', name, 'color', color, 'count', count, 'value', value, 'stalled', stalled)) from pipeline_stage_rows),
        '[]'::jsonb
      )
    ),
    'revenueByDay', coalesce(
      (select jsonb_agg(jsonb_build_object('label', to_char(day, 'DD Mon'), 'value', value) order by day) from revenue_days_recent),
      '[]'::jsonb
    ),
    'trends', jsonb_build_object(
      'leads', (select jsonb_agg(jsonb_build_object('v', coalesce(lbd.c, 0)) order by td.day) from trend_days td left join leads_by_day lbd on lbd.day = td.day),
      'deals', (select jsonb_agg(jsonb_build_object('v', coalesce(dbd.c, 0)) order by td.day) from trend_days td left join deals_by_day dbd on dbd.day = td.day),
      'won', (select jsonb_agg(jsonb_build_object('v', coalesce(dbd.won_v, 0)) order by td.day) from trend_days td left join deals_by_day dbd on dbd.day = td.day)
    ),
    'today', jsonb_build_object(
      'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'start_time', start_time, 'end_time', end_time)) from today_meetings), '[]'::jsonb),
      'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'due_date', due_date, 'priority', priority)) from today_tasks), '[]'::jsonb)
    ),
    'followUps', coalesce(
      (
        select jsonb_agg(jsonb_build_object(
          'id', id, 'name', name, 'company_name', company_name, 'status', status,
          'score', score, 'value', value, 'days_since_contact', days_since_contact,
          'overdue', overdue, 'priority', priority,
          'reason', case
            when overdue then 'Opfølgning overskredet'
            when days_since_contact >= 14 then days_since_contact || ' dage uden kontakt'
            when value is not null and value >= 50000 then 'Høj dealværdi'
            else days_since_contact || ' dage uden kontakt'
          end
        ) order by priority desc)
        from (select * from followup_scored order by priority desc limit 6) top_followups
      ),
      '[]'::jsonb
    ),
    'focusItems', coalesce(
      (select jsonb_agg(jsonb_build_object(
        'kind', kind, 'id', id, 'label', label, 'company', company, 'amount', amount,
        'days', days, 'stage', stage, 'overdue', overdue
      ) order by weight desc) from focus_top),
      '[]'::jsonb
    )
  );
$function$;

create or replace function public.get_ambient_insights()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $function$
  select jsonb_build_object(
    'overdueInvoices', (
      select count(*) from public.invoices
      where status in ('sent', 'overdue') and due_date is not null and due_date < (now() at time zone 'Europe/Copenhagen')::date
    ),
    'stalledDeals', (
      select count(*) from public.deals
      where stage not in ('won', 'lost') and updated_at < now() - interval '21 days'
    ),
    'highValueOpenDeals', (
      select count(*) from public.deals
      where stage not in ('won', 'lost') and coalesce(value, 0) > 50000
    ),
    'tasksDueToday', (
      select count(*) from public.tasks
      where status <> 'completed' and due_date is not null and due_date::date = current_date
    ),
    'quietCustomers', (
      select count(*) from public.customers
      where updated_at < now() - interval '30 days'
    )
  );
$function$;

-- The other two places that add invoice amounts (20261222220000, 20261117130000).
create or replace function public.mission_scorecard_internal(_mission_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_other jsonb;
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
  select count(*), coalesce(sum(i.amount) filter (where i.currency = v_m.budget_currency), 0) into v_paid, v_revenue
    from public.invoices i
   where i.company_id = v_m.company_id and i.status = 'paid' and i.customer_id in (select customer_id from leads);

  -- Paid in another currency than the mission's budget: listed, never added.
  with leads as (
    select customer_id from public.mission_lead_candidates where mission_id = _mission_id and customer_id is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('currency', o.currency, 'amount', o.amount) order by o.currency), '[]'::jsonb) into v_other
    from (select i.currency, sum(i.amount) as amount from public.invoices i
           where i.company_id = v_m.company_id and i.status = 'paid' and i.currency <> v_m.budget_currency
             and i.customer_id in (select customer_id from leads)
           group by i.currency) o;

  return jsonb_build_object(
    'paid_revenue_other', v_other,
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

create or replace function public.growth_business_impact(_from date, _to date)
returns jsonb language sql stable security definer set search_path to '' as $$
  with c as (
    select cu.id, cu.record_type, cu.status::text as status, cu.converted_at, cu.created_at,
           lower(coalesce(cu.acquisition_source, cu.lead_source, '')) as src
    from public.customers cu
    where cu.company_id = public.get_user_company_id(auth.uid())
      and cu.created_at >= _from and cu.created_at < _to + 1
  ), paid as (
    select inv.customer_id, sum(inv.amount) filter (where inv.currency = 'DKK') as amount
    from public.invoices inv
    where inv.company_id = public.get_user_company_id(auth.uid()) and inv.status::text = 'paid'
      and inv.paid_at >= _from and inv.paid_at < _to + 1 and inv.customer_id is not null
    group by inv.customer_id
  )
  select case when auth.uid() is null or public.get_user_company_id(auth.uid()) is null then null else jsonb_build_object(
    'leads_total', (select count(*) from c where record_type = 'lead'),
    'leads_without_source', (select count(*) from c where record_type = 'lead' and src = ''),
    'leads_organic', (select count(*) from c where record_type = 'lead' and src in ('organic','organic_search','seo','google_organic')),
    'leads_organic_converted', (select count(*) from c where record_type = 'lead' and src in ('organic','organic_search','seo','google_organic') and (status = 'customer' or converted_at is not null)),
    'paying_customers_total', (select count(*) from paid),
    'paying_customers_organic', (select count(*) from paid p join public.customers cu on cu.id = p.customer_id
                                 where lower(coalesce(cu.acquisition_source, cu.lead_source, '')) in ('organic','organic_search','seo','google_organic')),
    'revenue_organic_other', (select coalesce(jsonb_agg(jsonb_build_object('currency', o.currency, 'amount', o.amount) order by o.currency), '[]'::jsonb)
      from (select inv.currency, sum(inv.amount) as amount from public.invoices inv join public.customers cu on cu.id = inv.customer_id
             where inv.company_id = public.get_user_company_id(auth.uid()) and inv.status::text = 'paid' and inv.currency <> 'DKK'
               and inv.paid_at >= _from and inv.paid_at < _to + 1
               and lower(coalesce(cu.acquisition_source, cu.lead_source, '')) in ('organic','organic_search','seo','google_organic')
             group by inv.currency) o),
    'revenue_organic', (select coalesce(sum(p.amount), 0) from paid p join public.customers cu on cu.id = p.customer_id
                        where lower(coalesce(cu.acquisition_source, cu.lead_source, '')) in ('organic','organic_search','seo','google_organic'))
  ) end
$$;
