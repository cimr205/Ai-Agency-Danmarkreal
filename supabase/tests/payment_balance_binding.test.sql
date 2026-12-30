-- Balance, reversal, journey binding, phone purchase limit and storage buckets
-- (20261227140000, 20261227141000, 20261227142000).
begin;
select plan(1);

do $$
declare
  v_company uuid;
  v_admin uuid;
  v_customer uuid;
  v_first uuid;
  v_second uuid;
  v_journey uuid;
  v_quote uuid;
  v_payment uuid;
  v_ref jsonb;
  rejected boolean;
  i integer;
begin
  insert into public.companies (id, name) values (gen_random_uuid(), 'Balance Test Co') returning id into v_company;
  insert into auth.users (id, email) values (gen_random_uuid(), 'balance-admin-'||gen_random_uuid()||'@test.local') returning id into v_admin;
  update public.profiles set company_id = v_company where user_id = v_admin;
  insert into public.user_roles (user_id, company_id, role) values (v_admin, v_company, 'company_admin');
  insert into public.customers (id, company_id, name, email, record_type, status, created_by)
    values (gen_random_uuid(), v_company, 'Balance Customer', 'balance-customer@test.local', 'customer', 'customer', v_admin)
    returning id into v_customer;
  perform public.journey_for_customer(v_company, v_customer, 'crm', 'accepted');
  select id into v_journey from public.sales_journeys where company_id = v_company and customer_id = v_customer;
  -- The journey's accepted quote: only invoices made from it belong to the journey.
  insert into public.quotes (company_id, created_by, title, status, customer_id, lines, subtotal, vat_rate, vat_amount, total)
    values (v_company, v_admin, 'Balance quote', 'accepted', v_customer, '[]', 800, 25, 200, 1000) returning id into v_quote;
  if (select quote_id from public.sales_journeys where id = v_journey) is distinct from v_quote then
    raise exception 'The journey did not take its first quote';
  end if;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  insert into public.invoices (id, company_id, customer_id, invoice_number, amount, status, created_by, quote_id)
    values (gen_random_uuid(), v_company, v_customer, 'BAL-1', 1000, 'sent', v_admin, v_quote) returning id into v_first;
  insert into public.invoices (id, company_id, customer_id, invoice_number, amount, status, created_by, quote_id)
    values (gen_random_uuid(), v_company, v_customer, 'BAL-2', 1000, 'sent', v_admin, v_quote) returning id into v_second;
  if (select invoice_id from public.sales_journeys where id = v_journey) is distinct from v_first then
    raise exception 'A second invoice took over the journey''s open invoice';
  end if;

  insert into public.payments (company_id, invoice_id, amount, status, payment_method, created_by, idempotency_key)
    values (v_company, v_first, 600, 'completed', 'manual', v_admin, 'bal-600') returning id into v_payment;

  -- A payment link asks for the rest only.
  v_ref := public.create_invoice_payment_reference(v_first, 'hash-'||v_first::text, now() + interval '1 hour');
  if (v_ref->>'amount')::numeric <> 400 then raise exception 'Link amount was %, expected 400', v_ref->>'amount'; end if;

  -- Marking a partly paid invoice paid records the remainder.
  update public.invoices set status = 'paid' where id = v_first;
  if (select sum(amount) from public.payments where invoice_id = v_first and status = 'completed' and reversed_at is null) <> 1000 then
    raise exception 'Mark-as-paid did not record exactly the remainder';
  end if;

  -- Reversing a payment reopens the invoice; restoring it past the total is rejected.
  update public.payments set reversed_at = now(), reversal_reason = 'test' where id = v_payment;
  if (select status::text from public.invoices where id = v_first) <> 'sent' then
    raise exception 'Reversal left the invoice paid';
  end if;
  if public.invoice_outstanding(v_first) <> 600 then raise exception 'Outstanding after reversal is wrong'; end if;
  insert into public.payments (company_id, invoice_id, amount, status, payment_method, created_by, idempotency_key)
    values (v_company, v_first, 600, 'completed', 'manual', v_admin, 'bal-600-again');
  rejected := false;
  begin
    update public.payments set reversed_at = null, reversal_reason = null where id = v_payment;
  exception when sqlstate '23505' or sqlstate '22003' then rejected := true;
  end;
  if not rejected then raise exception 'Restoring a reversal overpaid the invoice'; end if;

  -- A cancelled invoice owes nothing, so no payment link can be made for it.
  update public.invoices set status = 'cancelled' where id = v_second;
  if public.invoice_outstanding(v_second) <> 0 then raise exception 'Cancelled invoice still shows a balance'; end if;

  -- A finished sale keeps its invoice; paying it again after a reversal restores it.
  declare v_stage text; v_reversed uuid;
  begin
    update public.invoices set status = 'paid' where id = v_first;
    select id into v_reversed from public.payments where invoice_id = v_first and reversed_at is null limit 1;
    update public.payments set reversed_at = now(), reversal_reason = 'test' where id = v_reversed;
    select stage into v_stage from public.sales_journeys where id = v_journey;
    if v_stage <> 'refunded' then raise exception 'Expected refunded, got %', v_stage; end if;
    insert into public.invoices (company_id, customer_id, invoice_number, amount, status, created_by, quote_id)
      values (v_company, v_customer, 'BAL-3', 500, 'sent', v_admin, v_quote);
    if (select invoice_id from public.sales_journeys where id = v_journey) <> v_first then
      raise exception 'A new invoice took over a refunded journey';
    end if;
    insert into public.payments (company_id, invoice_id, amount, status, payment_method, created_by, idempotency_key)
      values (v_company, v_first, public.invoice_outstanding(v_first), 'completed', 'manual', v_admin, 'bal-repaid');
    select stage into v_stage from public.sales_journeys where id = v_journey;
    if v_stage <> 'paid' then raise exception 'Repayment did not restore the journey: %', v_stage; end if;
  end;

  -- Phone numbers: three at a time, service role only.
  rejected := false;
  begin
    perform public.reserve_phone_purchase(v_company, v_admin);
  exception when sqlstate '42501' then rejected := true;
  end;
  if not rejected then raise exception 'A signed-in user could reserve a phone purchase'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  for i in 1..3 loop perform public.reserve_phone_purchase(v_company, v_admin); end loop;
  rejected := false;
  begin
    perform public.reserve_phone_purchase(v_company, v_admin);
  exception when sqlstate '54000' then rejected := true;
  end;
  if not rejected then raise exception 'A fourth number could be bought'; end if;
  if has_table_privilege('authenticated', 'public.phone_provisions', 'delete') then
    raise exception 'Clients can still delete phone provisions';
  end if;

  -- Platform calls: the hundred and first in a day is refused.
  for i in 1..100 loop perform public.reserve_platform_call(v_company); end loop;
  rejected := false;
  begin
    perform public.reserve_platform_call(v_company);
  exception when sqlstate '54000' then rejected := true;
  end;
  if not rejected then raise exception 'The daily platform call limit was passed'; end if;

  -- The buckets the app uploads to exist; invoices are private.
  if not exists (select 1 from storage.buckets where id = 'company-logos') then raise exception 'company-logos bucket missing'; end if;
  if not exists (select 1 from storage.buckets where id = 'invoice-documents' and not public) then raise exception 'invoice-documents bucket missing or public'; end if;
end $$;

select pass('outstanding balance, reversal reopen, journey invoice binding, phone purchase limit, storage buckets');
select * from finish();
rollback;
