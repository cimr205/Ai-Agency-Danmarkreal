-- Profit per ad: money actually paid, excluding VAT, minus the direct costs
-- entered per invoice and what the ad cost. A lead belongs to the ad it first
-- came from, and its invoices count whenever they are paid.

create table public.invoice_costs (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  amount numeric not null check (amount >= 0 and amount < 'Infinity'::numeric), -- in the currency of the invoice, excluding VAT
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.invoice_costs enable row level security;
revoke all on public.invoice_costs from public, anon, authenticated;
grant all on public.invoice_costs to service_role;

-- null removes the figure again: unknown is not the same as zero.
create function public.set_invoice_cost(p_invoice_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not (public.is_company_admin(auth.uid()) or public.has_role(auth.uid(), 'owner')) then
    raise exception 'Only an owner or admin can enter costs' using errcode = '42501';
  end if;
  if not exists (select 1 from public.invoices where id = p_invoice_id and company_id = v_company) then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if p_amount is null then
    delete from public.invoice_costs where invoice_id = p_invoice_id;
  else
    insert into public.invoice_costs (invoice_id, company_id, amount, updated_by)
    values (p_invoice_id, v_company, p_amount, auth.uid())
    on conflict (invoice_id) do update set amount = excluded.amount, updated_by = excluded.updated_by, updated_at = now();
  end if;
end; $$;

-- Leads acquired in [p_from, p_to] and everything they have paid since, beside the
-- ad spend of the same days. Amounts in another currency than that of the ad
-- account are counted, never added.
create function public.get_meta_profit(p_account_id text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.get_user_company_id(auth.uid());
  v_account uuid; v_currency text; v_result jsonb;
begin
  if v_company is null or not (public.is_company_admin(auth.uid()) or public.has_role(auth.uid(), 'owner')) then
    raise exception 'Only an owner or admin can see profit' using errcode = '42501';
  end if;
  select id, upper(currency) into v_account, v_currency from public.meta_ad_accounts
   where company_id = v_company and account_id = p_account_id limit 1;
  if v_account is null then raise exception 'Unknown ad account' using errcode = 'P0002'; end if;

  with account_ads as (
    select ad_id, max(campaign_id) as campaign_id from public.meta_daily_insights
     where company_id = v_company and ad_account_id = v_account and level = 'ad' and ad_id is not null
     group by ad_id
  ), spend as (
    select ad_id, sum(spend) as spend from public.meta_daily_insights
     where company_id = v_company and ad_account_id = v_account and level = 'ad'
       and insight_date between p_from and p_to
     group by ad_id
  ), first_event as (
    -- The first time a contact came in, not the latest form it filled in.
    select distinct on (entity_id) entity_id, payload->>'ad_id' as ad_id, occurred_at
      from public.workspace_events
     where company_id = v_company and type = 'marketing.lead_received' and entity_id is not null
     order by entity_id, occurred_at, id
  ), leads as (
    select c.id, f.ad_id from first_event f
      join public.customers c on c.company_id = v_company and c.id::text = f.entity_id
      join account_ads a on a.ad_id = f.ad_id
     where (f.occurred_at at time zone 'Europe/Copenhagen')::date between p_from and p_to
  ), paid as (
    select i.id, i.invoice_number, i.paid_at, upper(i.currency) as currency,
           coalesce(i.subtotal, i.amount - coalesce(i.vat_amount, 0)) as revenue,
           k.amount as cost,
           coalesce(q.lead_id, public.meta_capi_lead_for(v_company, q.deal_id, i.customer_id)) as lead_id
      from public.invoices i
      left join public.quotes q on q.id = i.quote_id and q.company_id = v_company
      left join public.invoice_costs k on k.invoice_id = i.id
     where i.company_id = v_company and i.status::text = 'paid'
  ), sales as (
    select p.*, l.ad_id from paid p join leads l on l.id = p.lead_id
  ), per_ad as (
    select a.ad_id, a.campaign_id,
           coalesce(s.spend, 0) as spend,
           (select count(*) from leads l where l.ad_id = a.ad_id) as leads,
           count(x.id) filter (where x.currency = v_currency) as invoices,
           coalesce(sum(x.revenue) filter (where x.currency = v_currency), 0) as revenue,
           coalesce(sum(x.cost) filter (where x.currency = v_currency), 0) as costs,
           count(x.id) filter (where x.currency = v_currency and x.cost is null) as missing_costs,
           count(x.id) filter (where x.currency is distinct from v_currency) as other_currency
      from account_ads a
      left join spend s on s.ad_id = a.ad_id
      left join sales x on x.ad_id = a.ad_id
     group by a.ad_id, a.campaign_id, s.spend
  )
  select jsonb_build_object(
    'currency', v_currency,
    'spend_from', (select min(insight_date) from public.meta_daily_insights
       where company_id = v_company and ad_account_id = v_account and level = 'ad'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'ad_id', r.ad_id, 'ad_name', coalesce(ad.name, r.ad_id),
        'campaign_id', r.campaign_id, 'campaign_name', coalesce(cp.name, r.campaign_id),
        'spend', r.spend, 'leads', r.leads, 'invoices', r.invoices, 'revenue', r.revenue,
        'costs', r.costs, 'missing_costs', r.missing_costs, 'other_currency', r.other_currency
      ) order by r.revenue - r.costs - r.spend desc, r.ad_id)
      from per_ad r
      left join public.meta_ads ad on ad.company_id = v_company and ad.meta_ad_id = r.ad_id
      left join public.meta_campaigns cp on cp.company_id = v_company and cp.meta_campaign_id = r.campaign_id
     where r.spend > 0 or r.leads > 0), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'number', s.invoice_number, 'paid_at', s.paid_at, 'ad_id', s.ad_id,
        'revenue', s.revenue, 'currency', s.currency, 'cost', s.cost
      ) order by (s.cost is not null), s.paid_at desc nulls last)
      from sales s), '[]'::jsonb)
  ) into v_result;
  return v_result;
end; $$;

revoke all on function public.set_invoice_cost(uuid, numeric), public.get_meta_profit(text, date, date)
  from public, anon;
grant execute on function public.set_invoice_cost(uuid, numeric), public.get_meta_profit(text, date, date) to authenticated;
