-- Profit per ad (20270101020000): first ad wins, late payments count, VAT is left
-- out, an unknown cost is flagged, and only the company's own owner sees it.
begin;
select plan(11);

insert into public.companies(id, name) values
  ('9f0f0000-0000-0000-0000-0000000000a1', 'Profit tenant A'),
  ('9f0f0000-0000-0000-0000-0000000000b1', 'Profit tenant B');
insert into auth.users(id, email) values
  ('9f0f0000-0000-0000-0000-0000000000a2', 'profit-a@test.local'),
  ('9f0f0000-0000-0000-0000-0000000000b2', 'profit-b@test.local');
update public.profiles set company_id = '9f0f0000-0000-0000-0000-0000000000a1' where user_id = '9f0f0000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '9f0f0000-0000-0000-0000-0000000000b1' where user_id = '9f0f0000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('9f0f0000-0000-0000-0000-0000000000a2', '9f0f0000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('9f0f0000-0000-0000-0000-0000000000a2', 'owner', '9f0f0000-0000-0000-0000-0000000000a1'),
  ('9f0f0000-0000-0000-0000-0000000000b2', 'owner', '9f0f0000-0000-0000-0000-0000000000b1');

insert into public.meta_connections(id, company_id) values
  ('9f0f0000-0000-0000-0000-0000000000c1', '9f0f0000-0000-0000-0000-0000000000a1');
insert into public.meta_ad_accounts(id, company_id, meta_connection_id, account_id, currency) values
  ('9f0f0000-0000-0000-0000-0000000000c2', '9f0f0000-0000-0000-0000-0000000000a1', '9f0f0000-0000-0000-0000-0000000000c1', 'act_1', 'DKK');
insert into public.meta_daily_insights(company_id, ad_account_id, insight_date, level, external_object_id, campaign_id, ad_id, spend) values
  ('9f0f0000-0000-0000-0000-0000000000a1', '9f0f0000-0000-0000-0000-0000000000c2', '2027-01-05', 'ad', 'ad1', 'camp1', 'ad1', 400),
  ('9f0f0000-0000-0000-0000-0000000000a1', '9f0f0000-0000-0000-0000-0000000000c2', '2027-01-06', 'ad', 'ad2', 'camp1', 'ad2', 100);

insert into public.customers(id, company_id, name, email, record_type) values
  ('9f0f0000-0000-0000-0000-000000000001', '9f0f0000-0000-0000-0000-0000000000a1', 'Buyer', 'buyer@profit.test', 'customer');
insert into public.workspace_events(company_id, type, source_module, source, correlation_id, entity_type, entity_id, payload, occurred_at) values
  ('9f0f0000-0000-0000-0000-0000000000a1', 'marketing.lead_received', 'meta', 'meta', gen_random_uuid(), 'lead', '9f0f0000-0000-0000-0000-000000000001', '{"ad_id":"ad1"}', '2027-01-05 12:00+00'),
  ('9f0f0000-0000-0000-0000-0000000000a1', 'marketing.lead_received', 'meta', 'meta', gen_random_uuid(), 'lead', '9f0f0000-0000-0000-0000-000000000001', '{"ad_id":"ad2"}', '2027-01-20 12:00+00');
-- external identity makes the buyer a Meta lead for invoice matching
insert into public.external_identities(company_id, provider, external_account_id, external_entity_type, external_entity_id, entity_type, entity_id) values
  ('9f0f0000-0000-0000-0000-0000000000a1', 'meta', 'page', 'lead', '800000000000000001', 'customer', '9f0f0000-0000-0000-0000-000000000001');

insert into public.invoices(id, company_id, customer_id, invoice_number, amount, subtotal, vat_amount, currency, status, paid_at, created_by) values
  ('9f0f0000-0000-0000-0000-0000000000f1', '9f0f0000-0000-0000-0000-0000000000a1', '9f0f0000-0000-0000-0000-000000000001', 'P-1', 1250, 1000, 250, 'DKK', 'paid', '2027-04-10', '9f0f0000-0000-0000-0000-0000000000a2'),
  ('9f0f0000-0000-0000-0000-0000000000f2', '9f0f0000-0000-0000-0000-0000000000a1', '9f0f0000-0000-0000-0000-000000000001', 'P-2', 500, 500, 0, 'EUR', 'paid', '2027-04-11', '9f0f0000-0000-0000-0000-0000000000a2');

select set_config('request.jwt.claims', '{"sub":"9f0f0000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;

create temporary table before_cost on commit drop as select public.get_meta_profit('act_1', '2027-01-01', '2027-01-31') as r;
select is((select r->'rows'->0->>'ad_id' from before_cost), 'ad1', 'the first ad gets the sale, also months later');
select is((select (r->'rows'->0->>'revenue')::numeric from before_cost), 1000::numeric, 'revenue is without VAT');
select is((select (r->'rows'->0->>'missing_costs')::int from before_cost), 1, 'an unknown cost is flagged');
select is((select (r->'rows'->0->>'other_currency')::int from before_cost), 1, 'another currency is not added in');
select is((select (r->'rows'->1->>'revenue')::numeric from before_cost), 0::numeric, 'the later ad gets no second share');

select throws_ok($$ select public.set_invoice_cost('9f0f0000-0000-0000-0000-0000000000f1', 'NaN') $$, '23514', null, 'a cost must be a number');
select throws_ok($$ select public.set_invoice_cost('9f0f0000-0000-0000-0000-0000000000f1', 'Infinity') $$, '23514', null, 'and a finite one');
select public.set_invoice_cost('9f0f0000-0000-0000-0000-0000000000f1', 300);
select is((select (public.get_meta_profit('act_1', '2027-01-01', '2027-01-31')->'rows'->0->>'costs')::numeric), 300::numeric, 'entered costs are counted');
select throws_ok($$ select * from public.invoice_costs $$, '42501', null, 'the table itself is closed to users');

reset role;
select set_config('request.jwt.claims', '{"sub":"9f0f0000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.set_invoice_cost('9f0f0000-0000-0000-0000-0000000000f1', 1) $$, 'P0002', 'Invoice not found', 'another company cannot write a cost');
select throws_ok($$ select public.get_meta_profit('act_1', '2027-01-01', '2027-01-31') $$, 'P0002', 'Unknown ad account', 'nor read the figures');

select * from finish();
rollback;
