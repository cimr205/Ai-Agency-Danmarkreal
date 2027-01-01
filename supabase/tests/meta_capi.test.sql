-- Conversions API queue (20270101010000): off by default, own Meta leads only,
-- once per stage, and never in the way of the CRM write.
begin;
select plan(20);

insert into public.companies(id, name) values
  ('ca910000-0000-0000-0000-0000000000a1', 'CAPI tenant A'),
  ('ca910000-0000-0000-0000-0000000000b1', 'CAPI tenant B');
insert into auth.users(id, email) values ('ca910000-0000-0000-0000-0000000000a2', 'capi-owner@test.local');

insert into public.customers(id, company_id, name, email, phone, record_type, status) values
  ('ca910000-0000-0000-0000-000000000001', 'ca910000-0000-0000-0000-0000000000a1', 'Meta lead', 'Mette@Kunde.test', '12345678', 'lead', 'new'),
  ('ca910000-0000-0000-0000-000000000002', 'ca910000-0000-0000-0000-0000000000a1', 'Organic lead', 'organic@kunde.test', null, 'lead', 'new'),
  ('ca910000-0000-0000-0000-000000000003', 'ca910000-0000-0000-0000-0000000000a1', 'Customer', 'mette.kunde@kunde.test', null, 'customer', 'customer'),
  ('ca910000-0000-0000-0000-000000000004', 'ca910000-0000-0000-0000-0000000000b1', 'Other tenant', 'b@kunde.test', null, 'lead', 'new');
insert into public.external_identities(company_id, provider, external_account_id, external_entity_type, external_entity_id, entity_type, entity_id) values
  ('ca910000-0000-0000-0000-0000000000a1', 'meta', 'page', 'lead', '900000000000000001', 'lead', 'ca910000-0000-0000-0000-000000000001'),
  ('ca910000-0000-0000-0000-0000000000b1', 'meta', 'page', 'lead', '900000000000000004', 'lead', 'ca910000-0000-0000-0000-000000000004');

update public.customers set status = 'qualified' where id = 'ca910000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.meta_capi_outbox), 0, 'nothing is queued before a company opts in');
update public.customers set status = 'contacted' where id = 'ca910000-0000-0000-0000-000000000001';

select ok(not has_table_privilege('authenticated', 'public.meta_capi_settings', 'select'), 'the token is not readable by users');
select ok(not has_table_privilege('anon', 'public.meta_capi_outbox', 'select'), 'the queue is not readable anonymously');
select ok(not has_function_privilege('authenticated', 'public.meta_capi_claim(text,integer)', 'execute'), 'users cannot claim jobs');

select public.meta_capi_configure('ca910000-0000-0000-0000-0000000000a1', 'ca910000-0000-0000-0000-0000000000a2', '123456789', 'cipher', 'iv', true, 'v1');

update public.customers set status = 'qualified' where id in
  ('ca910000-0000-0000-0000-000000000001', 'ca910000-0000-0000-0000-000000000002', 'ca910000-0000-0000-0000-000000000004');
select is((select string_agg(meta_lead_id || ':' || event_name, ',') from public.meta_capi_outbox), '900000000000000001:QualifiedLead',
  'only the opted-in company''s own Meta lead is queued');

update public.customers set status = 'contacted' where id = 'ca910000-0000-0000-0000-000000000001';
update public.customers set status = 'qualified' where id = 'ca910000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.meta_capi_outbox), 1, 'a stage is reported once');

insert into public.deals(id, company_id, customer_id, title, value, stage, created_by) values
  ('ca910000-0000-0000-0000-0000000000d1', 'ca910000-0000-0000-0000-0000000000a1', 'ca910000-0000-0000-0000-000000000003', 'Deal', 1000, 'discovery', 'ca910000-0000-0000-0000-0000000000a2');
update public.customers set converted_deal_id = 'ca910000-0000-0000-0000-0000000000d1', converted_customer_id = 'ca910000-0000-0000-0000-000000000003', converted_at = now()
  where id = 'ca910000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.meta_capi_outbox where event_name = 'Won'), 0, 'a conversion is not a win');
update public.deals set stage = 'won' where id = 'ca910000-0000-0000-0000-0000000000d1';
select is((select meta_lead_id from public.meta_capi_outbox where event_name = 'Won'), '900000000000000001', 'a won deal reports the original lead');

insert into public.invoices(id, company_id, customer_id, invoice_number, amount, status, created_by) values
  ('ca910000-0000-0000-0000-0000000000f1', 'ca910000-0000-0000-0000-0000000000a1', 'ca910000-0000-0000-0000-000000000003', 'CAPI-1', 1000, 'draft', 'ca910000-0000-0000-0000-0000000000a2');
select is((select count(*)::int from public.meta_capi_outbox where event_name = 'Paid'), 0, 'an unpaid invoice is not reported');
update public.invoices set status = 'paid' where id = 'ca910000-0000-0000-0000-0000000000f1';
select is((select meta_lead_id from public.meta_capi_outbox where event_name = 'Paid'), '900000000000000001', 'a paid invoice reports the original lead');

create temporary table claimed on commit drop as select * from public.meta_capi_claim('w1', 25);
select is((select count(*)::int from claimed), 3, 'a worker claims what is due');
select is((select count(*)::int from public.meta_capi_claim('w2', 25)), 0, 'and no one else gets it while leased');
select public.meta_capi_finish((select id from claimed where event_name = 'Won'), 'w2', 'sent');
select is((select status from public.meta_capi_outbox where event_name = 'Won'), 'sending', 'only the lease holder can finish a job');
select public.meta_capi_finish((select id from claimed where event_name = 'Won'), 'w1', 'sent');
select public.meta_capi_finish((select id from claimed where event_name = 'Paid'), 'w1', 'pause', 'expired', null, 'an-older-iv');
select is((select paused_reason from public.meta_capi_settings where company_id = 'ca910000-0000-0000-0000-0000000000a1'), null, 'a replaced token cannot pause the new one');
select is((select count(*)::int from public.meta_capi_checkout((select id from claimed where event_name = 'QualifiedLead'), 'w1')), 1, 'a held job gets the current credentials');
select public.meta_capi_configure('ca910000-0000-0000-0000-0000000000a1', 'ca910000-0000-0000-0000-0000000000a2', '123456789', null, null, false, 'v1');
select is((select string_agg(status, ',' order by status) from public.meta_capi_outbox), 'cancelled,cancelled,sent', 'turning it off drops what was not sent');
select is((select count(*)::int from public.meta_capi_checkout((select id from claimed where event_name = 'QualifiedLead'), 'w1')), 0, 'and a job already claimed is not sent');

-- A deal can be created as won before the conversion link exists.
select public.meta_capi_configure('ca910000-0000-0000-0000-0000000000a1', 'ca910000-0000-0000-0000-0000000000a2', '123456789', null, null, true, 'v1');
delete from public.meta_capi_outbox;
insert into public.deals(id, company_id, title, value, stage, created_by) values
  ('ca910000-0000-0000-0000-0000000000d2', 'ca910000-0000-0000-0000-0000000000a1', 'Won at once', 500, 'won', 'ca910000-0000-0000-0000-0000000000a2');
update public.customers set converted_deal_id = 'ca910000-0000-0000-0000-0000000000d2' where id = 'ca910000-0000-0000-0000-000000000001';
select is((select event_name from public.meta_capi_outbox), 'Won', 'the win is reported when the link is made');

-- A broken queue must not stop the CRM.
select public.meta_capi_configure('ca910000-0000-0000-0000-0000000000b1', 'ca910000-0000-0000-0000-0000000000a2', '987654321', 'cipher', 'iv', true, 'v1');
alter table public.meta_capi_outbox add constraint capi_test_break check (false) not valid;
update public.customers set status = 'new' where id = 'ca910000-0000-0000-0000-000000000004';
select lives_ok($$ update public.customers set status = 'qualified' where id = 'ca910000-0000-0000-0000-000000000004' $$, 'a queue failure does not block the CRM write');
select is((select status::text from public.customers where id = 'ca910000-0000-0000-0000-000000000004'), 'qualified', 'and the change is kept');

select * from finish();
rollback;
