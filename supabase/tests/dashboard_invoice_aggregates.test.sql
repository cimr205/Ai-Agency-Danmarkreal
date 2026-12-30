-- Drafts and cancelled invoices are neither revenue nor overdue (20261227120000).
-- Asserts on deltas, so existing rows do not matter.
begin;
select plan(1);

-- Each assertion reports its own step in the error message.
create temp table _iss012 (step text primary key, month_value numeric, last_month_value numeric,
                           overdue numeric, overdue_value numeric, revenue_sum numeric) on commit drop;

create or replace function pg_temp.snap(p_step text) returns void language plpgsql as $$
declare s jsonb := public.get_dashboard_summary();
begin
  insert into _iss012 values (
    p_step,
    coalesce((s->'invoices'->>'monthValue')::numeric, 0),
    coalesce((s->'invoices'->>'lastMonthValue')::numeric, 0),
    coalesce((s->'invoices'->>'overdue')::numeric, 0),
    coalesce((s->'invoices'->>'overdueValue')::numeric, 0),
    coalesce((select sum((e->>'value')::numeric) from jsonb_array_elements(coalesce(s->'revenueByDay','[]'::jsonb)) e), 0)
  );
end $$;

create or replace function pg_temp.expect(p_label text, p_from text, p_to text,
    d_month numeric, d_last numeric, d_overdue numeric, d_overdue_value numeric, d_rev numeric) returns void
language plpgsql as $$
declare f _iss012; t _iss012;
begin
  select * into f from _iss012 where step = p_from;
  select * into t from _iss012 where step = p_to;
  if t.month_value - f.month_value is distinct from d_month then
    raise exception '[%] monthValue delta expected % got %', p_label, d_month, t.month_value - f.month_value; end if;
  if t.last_month_value - f.last_month_value is distinct from d_last then
    raise exception '[%] lastMonthValue delta expected % got %', p_label, d_last, t.last_month_value - f.last_month_value; end if;
  if t.overdue - f.overdue is distinct from d_overdue then
    raise exception '[%] overdue count delta expected % got %', p_label, d_overdue, t.overdue - f.overdue; end if;
  if t.overdue_value - f.overdue_value is distinct from d_overdue_value then
    raise exception '[%] overdueValue delta expected % got %', p_label, d_overdue_value, t.overdue_value - f.overdue_value; end if;
  if t.revenue_sum - f.revenue_sum is distinct from d_rev then
    raise exception '[%] revenueByDay sum delta expected % got %', p_label, d_rev, t.revenue_sum - f.revenue_sum; end if;
  raise notice 'PASS %', p_label;
end $$;

do $$
declare
  v_co uuid; v_cust uuid; v_user uuid := gen_random_uuid(); v_draft uuid;
begin
  insert into public.companies (name) values ('ISS-012 test co') returning id into v_co;
  insert into public.customers (company_id, name, email, record_type)
    values (v_co, 'ISS-012 customer', 'iss012@example.com', 'customer') returning id into v_cust;

  perform pg_temp.snap('0 baseline');

  -- 1. An unsent DRAFT (the exact live repro: 4.629,38) must change nothing,
  --    even when its due date is in the past.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-DRAFT', 4629.38, 'draft', current_date - 10, v_user) returning id into v_draft;
  perform pg_temp.snap('1 draft');
  perform pg_temp.expect('draft is not revenue and not overdue', '0 baseline', '1 draft', 0, 0, 0, 0, 0);

  -- 2. A CANCELLED invoice (void) must change nothing either.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-CANC', 2000, 'cancelled', current_date - 10, v_user);
  perform pg_temp.snap('2 cancelled');
  perform pg_temp.expect('cancelled is not revenue and not overdue', '1 draft', '2 cancelled', 0, 0, 0, 0, 0);

  -- 3. A SENT invoice that is not yet due counts as invoiced, not overdue.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-SENT', 4000, 'sent', current_date + 14, v_user);
  perform pg_temp.snap('3 sent');
  perform pg_temp.expect('sent counts as invoiced', '2 cancelled', '3 sent', 4000, 0, 0, 0, 4000);

  -- 3b. Due today (Danish calendar) is not overdue yet.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-TODAY', 10, 'sent', (now() at time zone 'Europe/Copenhagen')::date, v_user);
  perform pg_temp.snap('3b due today');
  perform pg_temp.expect('due today is not overdue', '3 sent', '3b due today', 10, 0, 0, 0, 10);

  -- 4. A SENT invoice past its due date is invoiced AND overdue.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-LATE', 500, 'sent', current_date - 3, v_user);
  perform pg_temp.snap('4 sent overdue');
  perform pg_temp.expect('sent past due is invoiced and overdue', '3b due today', '4 sent overdue', 500, 0, 1, 500, 500);

  -- 4b. A part payment lowers what is overdue, not what was invoiced.
  insert into public.payments (company_id, invoice_id, amount, status, created_by)
    select company_id, id, 200, 'completed', v_user from public.invoices where company_id = v_co and invoice_number = 'T-LATE';
  perform pg_temp.snap('4b part paid');
  perform pg_temp.expect('part payment lowers overdue value', '4 sent overdue', '4b part paid', 0, 0, 0, -200, 0);
  update public.payments set reversed_at = now() where company_id = v_co and invoice_id in (select id from public.invoices where company_id = v_co and invoice_number = 'T-LATE');
  perform pg_temp.snap('4c payment reversed');

  -- 5. A PAID invoice is invoiced but never overdue.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, due_date, created_by)
    values (v_co, v_cust, 'T-PAID', 250, 'paid', current_date - 30, v_user);
  perform pg_temp.snap('5 paid');
  perform pg_temp.expect('paid is invoiced, not overdue', '4c payment reversed', '5 paid', 250, 0, 0, 0, 250);

  -- 6. Lifecycle: sending the draft makes it count (and it is past due).
  update public.invoices set status = 'sent' where id = v_draft;
  perform pg_temp.snap('6 draft sent');
  perform pg_temp.expect('draft -> sent starts counting', '5 paid', '6 draft sent', 4629.38, 0, 1, 4629.38, 4629.38);

  -- 7. Lifecycle: cancelling it removes it again.
  update public.invoices set status = 'cancelled' where id = v_draft;
  perform pg_temp.snap('7 cancelled again');
  perform pg_temp.expect('sent -> cancelled stops counting', '6 draft sent', '7 cancelled again', -4629.38, 0, -1, -4629.38, -4629.38);

  -- 8. Previous month: a draft must not count, a sent invoice must.
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_at, created_by)
    values (v_co, v_cust, 'T-LM-DRAFT', 700, 'draft', date_trunc('month', now()) - interval '5 days', v_user);
  perform pg_temp.snap('8 last month draft');
  perform pg_temp.expect('last month draft is not revenue', '7 cancelled again', '8 last month draft', 0, 0, 0, 0, 0);
  insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_at, created_by)
    values (v_co, v_cust, 'T-LM-SENT', 900, 'sent', date_trunc('month', now()) - interval '5 days', v_user);
  perform pg_temp.snap('9 last month sent');
  perform pg_temp.expect('last month sent counts', '8 last month draft', '9 last month sent', 0, 900, 0, 0, 0);

  -- 10. The ambient ribbon's overdue signal follows the same definition.
  --     Of the invoices above, only 'T-LATE' (sent, past due) is overdue; the
  --     draft (now cancelled), the cancelled one and the paid one must not count.
  if (public.get_ambient_insights()->>'overdueInvoices')::int
     - (select count(*) from public.invoices
        where company_id <> v_co and status in ('sent','overdue') and due_date < now())::int <> 1 then
    raise exception '[ambient overdue] expected exactly 1 overdue invoice from fixtures, got %',
      (public.get_ambient_insights()->>'overdueInvoices')::int;
  end if;
  raise notice 'PASS ambient overdue ignores draft/cancelled/paid';

  raise notice 'ALL ISS-012 INVOICE AGGREGATE ASSERTIONS PASSED';
end $$;

select pass('invoice totals count issued invoices only');
select * from finish();
rollback;
