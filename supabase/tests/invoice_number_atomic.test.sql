-- Invoice numbers are assigned atomically and are unique per company.
-- Guards the fix for the generate-then-insert race (no lock, no unique index)
-- that could produce two invoices sharing a number — illegal under
-- bogføringsloven. See 20261208210000_invoice_number_atomic_unique.sql.
begin;
select plan(9);

insert into auth.users (id, email) values
  ('8a000000-0000-0000-0000-000000000009', 'invnum@test.local');
insert into public.companies(id, name) values
  ('8a000000-0000-0000-0000-000000000001', 'Invoice numbers A'),
  ('8a000000-0000-0000-0000-000000000002', 'Invoice numbers B');
insert into public.customers(id, company_id, name, email, created_by) values
  ('8a000000-0000-0000-0000-0000000000c1', '8a000000-0000-0000-0000-000000000001', 'Cust A', 'ca@test.local', '8a000000-0000-0000-0000-000000000009'),
  ('8a000000-0000-0000-0000-0000000000c2', '8a000000-0000-0000-0000-000000000002', 'Cust B', 'cb@test.local', '8a000000-0000-0000-0000-000000000009');

-- The unique index is the hard backstop.
select has_index('public', 'invoices', 'invoices_company_invoice_number_key',
  'invoices has a unique (company_id, invoice_number) index');

-- A blank invoice_number is filled by the trigger, sequentially per company.
insert into public.invoices (company_id, customer_id, invoice_number, amount, created_by)
  values ('8a000000-0000-0000-0000-000000000001', '8a000000-0000-0000-0000-0000000000c1', '', 100, '8a000000-0000-0000-0000-000000000009');
insert into public.invoices (company_id, customer_id, invoice_number, amount, created_by)
  values ('8a000000-0000-0000-0000-000000000001', '8a000000-0000-0000-0000-0000000000c1', '', 200, '8a000000-0000-0000-0000-000000000009');

select is(
  (select count(distinct invoice_number)::int from public.invoices where company_id = '8a000000-0000-0000-0000-000000000001'),
  2, 'two blank-numbered invoices get two distinct numbers');

select ok(
  (select min(invoice_number) from public.invoices where company_id = '8a000000-0000-0000-0000-000000000001')
    like to_char(now() at time zone 'Europe/Copenhagen','YYYY') || '-%',
  'the assigned number is prefixed with the current year');

select is(
  (select invoice_number from public.invoices where company_id = '8a000000-0000-0000-0000-000000000001' and amount = 200),
  (select to_char(now() at time zone 'Europe/Copenhagen','YYYY') || '-' || lpad((max(substring(invoice_number from '\d+$')::int))::text, 4, '0')
     from public.invoices where company_id = '8a000000-0000-0000-0000-000000000001'),
  'numbers increase (the second is the max)');

-- Two companies can hold the same number.
select lives_ok(
  $$insert into public.invoices (company_id, customer_id, invoice_number, amount, created_by)
    values ('8a000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-0000000000c2', '2026-0001', 300, '8a000000-0000-0000-0000-000000000009')$$,
  'a different company can reuse a number');

-- One company cannot hold the same explicit number twice.
insert into public.invoices (company_id, customer_id, invoice_number, amount, created_by)
  values ('8a000000-0000-0000-0000-000000000001', '8a000000-0000-0000-0000-0000000000c1', '2099-0001', 400, '8a000000-0000-0000-0000-000000000009');
select throws_ok(
  $$insert into public.invoices (company_id, customer_id, invoice_number, amount, created_by)
    values ('8a000000-0000-0000-0000-000000000001', '8a000000-0000-0000-0000-0000000000c1', '2099-0001', 500, '8a000000-0000-0000-0000-000000000009')$$,
  '23505', null, 'one company cannot use the same number twice');

-- An explicitly supplied number is kept, not overwritten by the trigger.
select is(
  (select invoice_number from public.invoices where amount = 400),
  '2099-0001', 'an explicit number is honoured');

-- The year is the Danish one, not the database server's UTC year.
select is(public.invoice_year('2026-12-31 23:30:00+00'), '2027',
  '00:30 on New Year''s Day in Denmark belongs to the new year');
select is(public.invoice_year('2026-12-31 22:59:59+00'), '2026',
  '23:59 on New Year''s Eve in Denmark belongs to the old year');

select * from finish();
rollback;
