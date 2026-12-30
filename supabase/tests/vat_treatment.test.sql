-- The chosen VAT treatment: rate follows the choice, both conversion paths keep
-- it, issued and accepted records keep it, reverse charge needs a VAT number.
begin;
select plan(16);

insert into public.companies(id, name) values ('7a000000-0000-0000-0000-0000000000a1', 'VAT tenant');
insert into auth.users(id, email) values ('7a000000-0000-0000-0000-0000000000a2', 'vat-owner@test.local');
update public.profiles set company_id = '7a000000-0000-0000-0000-0000000000a1' where user_id = '7a000000-0000-0000-0000-0000000000a2';
delete from public.user_roles where user_id = '7a000000-0000-0000-0000-0000000000a2';
insert into public.user_roles(user_id, role, company_id) values
  ('7a000000-0000-0000-0000-0000000000a2', 'owner', '7a000000-0000-0000-0000-0000000000a1');
insert into public.customers(id, company_id, name, email, record_type, status, country, vat_number) values
  ('7a000000-0000-0000-0000-0000000000c1', '7a000000-0000-0000-0000-0000000000a1', 'With VAT', 'a@eu.test', 'customer', 'new', 'DE', 'DE123456789'),
  ('7a000000-0000-0000-0000-0000000000c2', '7a000000-0000-0000-0000-0000000000a1', 'No VAT', 'b@eu.test', 'customer', 'new', 'DE', null);

select throws_ok($$ insert into public.quotes(company_id, created_by, title, lines, subtotal, vat_rate, vat_amount, total, vat_treatment)
  values ('7a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-0000000000a2', 'Bad', '[]', 100, 25, 25, 125, 'reverse_charge') $$,
  '23514', null, 'reverse charge cannot carry 25 %');

insert into public.quotes(id, company_id, created_by, customer_id, title, status, lines, subtotal, vat_rate, vat_amount, total, vat_treatment, vat_note)
values ('7a000000-0000-0000-0000-0000000000d1', '7a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-0000000000a2',
        '7a000000-0000-0000-0000-0000000000c1', 'Q-VAT', 'draft', '[]', 100, 0, 0, 100, 'reverse_charge', 'Reverse charge');

select isnt(public.quote_content_hash(q), public.quote_content_hash(jsonb_populate_record(q, '{"vat_note": "Other"}')),
  'acceptance evidence covers the VAT text') from public.quotes q where id = '7a000000-0000-0000-0000-0000000000d1';
select isnt(public.quote_content_hash(q), public.quote_content_hash(jsonb_populate_record(q, '{"vat_rate": 12}')),
  'and the rate') from public.quotes q where id = '7a000000-0000-0000-0000-0000000000d1';
select is(public.quote_content_hash(jsonb_populate_record(q, '{"vat_treatment": null, "vat_note": null}')),
  encode(extensions.digest(q.lines::text || '|' || q.subtotal::text || '|' || q.vat_amount::text || '|' || q.total::text || '||Q-VAT', 'sha256'), 'hex'),
  'a quote without a choice hashes as before') from public.quotes q where id = '7a000000-0000-0000-0000-0000000000d1';

update public.quotes set status = 'accepted', accepted_at = now() where id = '7a000000-0000-0000-0000-0000000000d1';
select throws_ok($$ update public.quotes set vat_note = 'Changed' where id = '7a000000-0000-0000-0000-0000000000d1' $$,
  '55000', null, 'the VAT text of an accepted quote is fixed');

insert into public.invoices(id, company_id, customer_id, invoice_number, amount, status, created_by, subtotal, vat_rate, vat_amount, quote_id)
values ('7a000000-0000-0000-0000-0000000000e1', '7a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-0000000000c1', '', 100, 'draft',
        '7a000000-0000-0000-0000-0000000000a2', 100, 0, 0, '7a000000-0000-0000-0000-0000000000d1');
select is((select vat_treatment from public.invoices where id = '7a000000-0000-0000-0000-0000000000e1'), 'reverse_charge', 'the invoice keeps the quote treatment');
select is((select vat_note from public.invoices where id = '7a000000-0000-0000-0000-0000000000e1'), 'Reverse charge', 'and its VAT text');

insert into public.invoices(id, company_id, customer_id, invoice_number, amount, status, created_by, subtotal, vat_rate, vat_amount, vat_treatment)
values ('7a000000-0000-0000-0000-0000000000e2', '7a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-0000000000c2', '', 100, 'draft',
        '7a000000-0000-0000-0000-0000000000a2', 100, 0, 0, 'reverse_charge');
select is((select vat_note from public.invoices where id = '7a000000-0000-0000-0000-0000000000e2'),
  'Omvendt betalingspligt / Reverse charge', 'reverse charge always carries its wording');
update public.invoices set vat_note = 'Our ref 7' where id = '7a000000-0000-0000-0000-0000000000e2';
select is((select vat_note from public.invoices where id = '7a000000-0000-0000-0000-0000000000e2'),
  'Omvendt betalingspligt / Reverse charge. Our ref 7', 'and own text cannot replace it');
select throws_ok($$ update public.invoices set status = 'sent' where id = '7a000000-0000-0000-0000-0000000000e2' $$,
  '23514', null, 'reverse charge cannot be issued without the VAT number');
select lives_ok($$ update public.invoices set status = 'sent' where id = '7a000000-0000-0000-0000-0000000000e1' $$,
  'and can with it');
select throws_ok($$ update public.invoices set vat_treatment = 'export' where id = '7a000000-0000-0000-0000-0000000000e1' $$,
  '55000', null, 'an issued invoice keeps its treatment');
select lives_ok($$ update public.invoices set vat_treatment = 'export' where id = '7a000000-0000-0000-0000-0000000000e2' $$,
  'a draft can still change it');

select throws_ok($$ update public.invoices set vat_treatment = 'custom', vat_rate = -1 where id = '7a000000-0000-0000-0000-0000000000e2' $$,
  null, null, 'a chosen custom rate stays between 0 and 100');
select throws_ok($$ update public.invoices set vat_note = repeat('x', 601) where id = '7a000000-0000-0000-0000-0000000000e2' $$,
  '23514', null, 'the VAT text is bounded');
update public.customers set vat_number = E'\t ' where id = '7a000000-0000-0000-0000-0000000000c2';
insert into public.invoices(id, company_id, customer_id, invoice_number, amount, status, created_by, subtotal, vat_rate, vat_amount, vat_treatment)
values ('7a000000-0000-0000-0000-0000000000e3', '7a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-0000000000c2', '', 100, 'draft',
        '7a000000-0000-0000-0000-0000000000a2', 100, 0, 0, 'reverse_charge');
select throws_ok($$ update public.invoices set status = 'sent' where id = '7a000000-0000-0000-0000-0000000000e3' $$,
  '23514', null, 'a blank VAT number does not count');

select * from finish();
rollback;
