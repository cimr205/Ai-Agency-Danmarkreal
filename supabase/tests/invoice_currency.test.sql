-- Accepted terms keep their currency, payment links remember theirs, and money
-- in unlike currencies is never added (20261230010000, 20261230050001).
begin;
select plan(22);

insert into public.companies(id, name) values ('9c000000-0000-0000-0000-0000000000a1', 'Currency tenant');
insert into auth.users(id, email) values ('9c000000-0000-0000-0000-0000000000a2', 'cur-owner@test.local');
update public.profiles set company_id = '9c000000-0000-0000-0000-0000000000a1' where user_id = '9c000000-0000-0000-0000-0000000000a2';
insert into public.user_roles(user_id, company_id, role) values
  ('9c000000-0000-0000-0000-0000000000a2', '9c000000-0000-0000-0000-0000000000a1', 'company_admin');
insert into public.customers(id, company_id, name, email, record_type, status, acquisition_source) values
  ('9c000000-0000-0000-0000-0000000000c1', '9c000000-0000-0000-0000-0000000000a1', 'C', 'cur@test.local', 'customer', 'customer', 'seo');

set local request.jwt.claim.sub = '9c000000-0000-0000-0000-0000000000a2';
set local request.jwt.claim.role = 'authenticated';

insert into public.tenant_offers(id, company_id, name, unit_price, currency, created_by) values
  ('9c000000-0000-0000-0000-0000000000d1', '9c000000-0000-0000-0000-0000000000a1', 'Offer', 10, 'DKK', '9c000000-0000-0000-0000-0000000000a2');
insert into public.quotes(id, company_id, created_by, title, status, customer_id, lines, total) values
  ('9c000000-0000-0000-0000-0000000000e1', '9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000a2', 'DKK quote', 'sent',
   '9c000000-0000-0000-0000-0000000000c1', '[{"offer_id":"9c000000-0000-0000-0000-0000000000d1"}]', 1000),
  ('9c000000-0000-0000-0000-0000000000e2', '9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000a2', 'Draft', 'draft',
   '9c000000-0000-0000-0000-0000000000c1', '[]', 5);

-- The hash of a DKK quote is what links sent before the migration stored.
select is((select public.quote_content_hash(q) from public.quotes q where id = '9c000000-0000-0000-0000-0000000000e1'),
  (select encode(extensions.digest(lines::text || '|' || subtotal::text || '|' || vat_amount::text || '|' || total::text || '||' || title, 'sha256'), 'hex')
     from public.quotes where id = '9c000000-0000-0000-0000-0000000000e1'),
  'old DKK links keep verifying');
select isnt((select public.quote_content_hash(jsonb_populate_record(q, '{"currency":"EUR"}')) from public.quotes q where id = '9c000000-0000-0000-0000-0000000000e1'),
  (select public.quote_content_hash(q) from public.quotes q where id = '9c000000-0000-0000-0000-0000000000e1'),
  'the currency is part of new evidence');
select public.issue_quote_acceptance_link('9c000000-0000-0000-0000-0000000000e1', repeat('a', 64));
select throws_ok($$ update public.quotes set currency = 'EUR' where id = '9c000000-0000-0000-0000-0000000000e1' $$,
  '55000', null, 'a sent quote keeps its currency');
select lives_ok($$ update public.quotes set currency = 'EUR' where id = '9c000000-0000-0000-0000-0000000000e2' $$, 'a draft can change');

set local request.jwt.claim.sub = '';
set local request.jwt.claim.role = 'service_role';
select is(public.accept_quote_by_token(repeat('a', 64), 'Kunde Navn', 'ip', 'ua') ->> 'status', 'accepted', 'the link is accepted');
select is((select currency from public.quote_acceptances where quote_id = '9c000000-0000-0000-0000-0000000000e1'), 'DKK',
  'the evidence records the currency');
select throws_ok($$ update public.quotes set total = 1 where id = '9c000000-0000-0000-0000-0000000000e1' $$,
  '55000', null, 'accepted amounts are fixed');
select throws_ok($$ update public.quotes set status = 'draft' where id = '9c000000-0000-0000-0000-0000000000e1' $$,
  '55000', null, 'an accepted quote cannot be reopened');
update public.tenant_offers set currency = 'EUR' where id = '9c000000-0000-0000-0000-0000000000d1';
set local request.jwt.claim.sub = '9c000000-0000-0000-0000-0000000000a2';
set local request.jwt.claim.role = 'authenticated';
select public.quote_to_invoice('9c000000-0000-0000-0000-0000000000e1', null, null);
select is((select currency from public.invoices where quote_id = '9c000000-0000-0000-0000-0000000000e1'), 'DKK',
  'a changed offer does not move the accepted invoice to EUR');
set local request.jwt.claim.sub = '';
set local request.jwt.claim.role = 'service_role';

-- ── Payment links ──
insert into public.invoices(id, company_id, customer_id, invoice_number, amount, currency, status, created_by) values
  ('9c000000-0000-0000-0000-0000000000f1', '9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000c1', 'CUR-1', 100, 'DKK', 'draft', '9c000000-0000-0000-0000-0000000000a2');
create temporary table r as select public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'app', 'acct') as j;
select public.attach_invoice_checkout((select (j ->> 'id')::uuid from r), 'cs_dkk', 'https://x/dkk');
update public.invoices set currency = 'EUR' where id = '9c000000-0000-0000-0000-0000000000f1';
select is((select state from public.invoice_checkouts where session_id = 'cs_dkk'), 'closing', 'the same number in EUR closes the DKK link');
select public.finish_checkout_closure((select (j ->> 'id')::uuid from r), true);

select is(public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'app', 'acct') ->> 'status',
  'unpayable', 'the old app function, which only asks for DKK, gets no link for EUR');
select is(public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'app', 'acct', 'DKK') ->> 'status',
  'unpayable', 'a caller declaring the wrong currency gets none');
select is(public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'engine', 'acct') ->> 'status',
  'unpayable', 'the old engine call, which only asks for DKK, gets no link for EUR');
create temporary table e as select public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'engine', 'acct', 'EUR') as j;
select is((select j ->> 'status' from e), 'create', 'the new engine declares the currency');
-- The ledger's currency differs from the invoice: attach refuses.
update public.invoice_checkouts set currency = 'DKK' where id = (select (j ->> 'id')::uuid from e);
select is(public.attach_invoice_checkout((select (j ->> 'id')::uuid from e), 'cs_x', 'https://x/x'), false, 'attach compares the currency');
select public.finish_checkout_closure((select (j ->> 'id')::uuid from e), true);
create temporary table n as select public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'app', 'acct', 'eur') as j;
select public.attach_invoice_checkout((select (j ->> 'id')::uuid from n), 'cs_eur', 'https://x/eur');
update public.invoice_checkouts set currency = 'DKK' where session_id = 'cs_eur';
select is(public.reserve_invoice_checkout('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f1', 'app', 'acct', 'EUR') ->> 'status',
  'close', 'reuse compares the currency');

-- ── Totals ──
set local request.jwt.claim.sub = '9c000000-0000-0000-0000-0000000000a2';
set local request.jwt.claim.role = 'authenticated';
set local role authenticated;
create temporary table before as select public.get_dashboard_summary() as s;
reset role;
insert into public.invoices(id, company_id, customer_id, invoice_number, amount, currency, status, due_date, paid_at, created_by) values
  ('9c000000-0000-0000-0000-0000000000f2', '9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000c1', 'CUR-2', 500, 'EUR', 'sent', current_date - 5, null, '9c000000-0000-0000-0000-0000000000a2'),
  ('9c000000-0000-0000-0000-0000000000f3', '9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000c1', 'CUR-3', 70, 'EUR', 'paid', null, now(), '9c000000-0000-0000-0000-0000000000a2');
insert into public.payments(company_id, invoice_id, amount, status, payment_method, paid_at, created_by, idempotency_key) values
  ('9c000000-0000-0000-0000-0000000000a1', '9c000000-0000-0000-0000-0000000000f3', 70, 'completed', 'manual', now(), '9c000000-0000-0000-0000-0000000000a2', 'cur-70');
set local role authenticated;
create temporary table after as select public.get_dashboard_summary() as s;
reset role;
select is((select (s -> 'invoices') - 'otherCurrencies' - 'total' - 'paid' - 'overdue' from after),
  (select (s -> 'invoices') - 'otherCurrencies' - 'total' - 'paid' - 'overdue' from before), 'EUR invoices leave the DKK totals alone');
select is((select s -> 'payments' -> 'monthValue' from after), (select s -> 'payments' -> 'monthValue' from before), 'so do EUR payments');
select is((select s -> 'revenueByDay' from after), (select s -> 'revenueByDay' from before), 'and the revenue chart');
select is((select (s -> 'invoices' -> 'otherCurrencies' -> 0) - 'lastMonthValue' from after),
  '{"currency":"EUR","totalValue":670,"overdueValue":500,"monthValue":570}'::jsonb,
  'EUR is reported on its own');
select is((select s -> 'payments' -> 'otherCurrencies' from after), '[{"currency":"EUR","monthValue":70}]'::jsonb, 'EUR cash too');
select is(public.growth_business_impact(current_date - 1, current_date + 1) - 'leads_total' - 'leads_without_source' - 'leads_organic' - 'leads_organic_converted' - 'paying_customers_total' - 'paying_customers_organic',
  '{"revenue_organic":0,"revenue_organic_other":[{"currency":"EUR","amount":70}]}'::jsonb, 'organic revenue is not mixed');

select * from finish();
rollback;
