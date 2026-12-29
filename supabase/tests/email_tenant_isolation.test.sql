-- A signed-in user cannot write mail into another workspace, or point a row at
-- another workspace's mailbox or CRM records (20261230040003). The triggers on
-- emails run as definer and trust the row's company_id.
begin;
select plan(13);

insert into public.companies(id, name) values
  ('9b000000-0000-0000-0000-0000000000a1', 'Tenant A'), ('9b000000-0000-0000-0000-0000000000b1', 'Tenant B');
insert into auth.users(id, email) values
  ('9b000000-0000-0000-0000-0000000000a2', 'iso-a@test.local'), ('9b000000-0000-0000-0000-0000000000b2', 'iso-b@test.local');
update public.profiles set company_id = '9b000000-0000-0000-0000-0000000000a1' where user_id = '9b000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '9b000000-0000-0000-0000-0000000000b1' where user_id = '9b000000-0000-0000-0000-0000000000b2';
insert into public.email_accounts(id, user_id, company_id, email_address, access_token) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000a2', '9b000000-0000-0000-0000-0000000000a1', 'info@a.test', 'synthetic'),
  ('9b000000-0000-0000-0000-0000000000b3', '9b000000-0000-0000-0000-0000000000b2', '9b000000-0000-0000-0000-0000000000b1', 'info@b.test', 'synthetic');
insert into public.customers(id, company_id, name, email, record_type, status) values
  ('9b000000-0000-0000-0000-0000000000a4', '9b000000-0000-0000-0000-0000000000a1', 'A kunde', 'kunde@firma.test', 'lead', 'new'),
  ('9b000000-0000-0000-0000-0000000000b4', '9b000000-0000-0000-0000-0000000000b1', 'B kunde', 'kunde@firma.test', 'lead', 'new'),
  -- Without a sales journey nothing else happens to stop the write.
  ('9b000000-0000-0000-0000-0000000000b6', '9b000000-0000-0000-0000-0000000000b1', 'B quiet', 'stille@firma.test', 'lead', 'new');
insert into public.deals(id, company_id, title, stage, created_by) values
  ('9b000000-0000-0000-0000-0000000000b5', '9b000000-0000-0000-0000-0000000000b1', 'B deal', 'lead', '9b000000-0000-0000-0000-0000000000b2');
insert into public.sales_journeys(company_id, customer_id, channel, stage) values
  ('9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000b4', 'email', 'attempted')
  on conflict (company_id, customer_id) do nothing;
update public.sales_journeys set next_action = 'closer.reply' where customer_id = '9b000000-0000-0000-0000-0000000000b4';

delete from public.sales_journeys where customer_id = '9b000000-0000-0000-0000-0000000000b6';

set local role authenticated;
set local request.jwt.claim.sub = '9b000000-0000-0000-0000-0000000000a2';
set local request.jwt.claim.role = 'authenticated';

select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, to_addresses, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000a2',
   'x1', 'info@a.test', '["stille@firma.test"]', 'outbound', now()) returning customer_id $$, '42501', null,
  'no mail into another workspace through the own mailbox');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, to_addresses, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000b3', '9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000a2',
   'x2', 'info@b.test', '["stille@firma.test"]', 'outbound', now()) returning customer_id $$, '42501', null,
  'nor through the other workspace''s mailbox');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000b3', '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2',
   'x3', 'kunde@firma.test', 'inbound', now()) $$, '42501', null, 'the own workspace cannot use a foreign mailbox');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, customer_id, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2',
   'x4', 'kunde@firma.test', '9b000000-0000-0000-0000-0000000000b4', 'inbound', now()) $$, '42501', null, 'foreign customer_id is refused');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, contact_id, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2',
   'x5', 'kunde@firma.test', '9b000000-0000-0000-0000-0000000000b4', 'inbound', now()) $$, '42501', null, 'foreign contact_id is refused');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, deal_id, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2',
   'x6', 'kunde@firma.test', '9b000000-0000-0000-0000-0000000000b5', 'inbound', now()) $$, '42501', null, 'foreign deal_id is refused');

insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, to_addresses, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2',
   'own', 'info@a.test', '["kunde@firma.test"]', 'outbound', now());
select is((select customer_id from public.emails where gmail_id = 'own'), '9b000000-0000-0000-0000-0000000000a4'::uuid,
  'own mail resolves to the own customer');
select throws_ok($$ update public.emails set customer_id = '9b000000-0000-0000-0000-0000000000b4' where gmail_id = 'own' $$,
  '42501', null, 'an update cannot point at a foreign customer');
select throws_ok($$ update public.emails set company_id = '9b000000-0000-0000-0000-0000000000b1' where gmail_id = 'own' $$,
  '42501', null, 'an update cannot move mail to another workspace');
select lives_ok($$ update public.emails set is_read = true where gmail_id = 'own' $$, 'marking own mail read still works');

reset role;
set local request.jwt.claim.sub = '';
set local request.jwt.claim.role = 'service_role';
select is((select next_action from public.sales_journeys where customer_id = '9b000000-0000-0000-0000-0000000000b4'),
  'closer.reply', 'the other tenant''s pending reply is untouched');
select throws_ok($$ insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000a3', '9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000b2',
   'svc-x', 'kunde@firma.test', 'inbound', now()) $$, '42501', null, 'a mismatched mailbox is refused for the service role too');
insert into public.emails(email_account_id, company_id, user_id, gmail_id, from_address, direction, received_at) values
  ('9b000000-0000-0000-0000-0000000000b3', '9b000000-0000-0000-0000-0000000000b1', '9b000000-0000-0000-0000-0000000000b2',
   'svc-ok', 'kunde@firma.test', 'inbound', now())
  on conflict (email_account_id, gmail_id) do update set is_read = true;
select is((select customer_id from public.emails where gmail_id = 'svc-ok'), '9b000000-0000-0000-0000-0000000000b4'::uuid,
  'the service-role sync still stores and links mail');

select * from finish();
rollback;
