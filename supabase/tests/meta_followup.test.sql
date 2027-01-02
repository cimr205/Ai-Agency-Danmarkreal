-- Replies to new Meta leads (20270101030000): off until switched on, one message
-- per lead and channel, asked again before sending, closed to other companies.
begin;
select plan(14);

insert into public.companies(id, name) values
  ('9a0f0000-0000-0000-0000-0000000000a1', 'Followup tenant A'),
  ('9a0f0000-0000-0000-0000-0000000000b1', 'Followup tenant B');
insert into auth.users(id, email) values
  ('9a0f0000-0000-0000-0000-0000000000a2', 'followup-a@test.local'),
  ('9a0f0000-0000-0000-0000-0000000000b2', 'followup-b@test.local');
update public.profiles set company_id = '9a0f0000-0000-0000-0000-0000000000a1' where user_id = '9a0f0000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '9a0f0000-0000-0000-0000-0000000000b1' where user_id = '9a0f0000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('9a0f0000-0000-0000-0000-0000000000a2', '9a0f0000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('9a0f0000-0000-0000-0000-0000000000a2', 'owner', '9a0f0000-0000-0000-0000-0000000000a1'),
  ('9a0f0000-0000-0000-0000-0000000000b2', 'owner', '9a0f0000-0000-0000-0000-0000000000b1');

insert into public.customers(id, company_id, name, email, record_type) values
  ('9a0f0000-0000-0000-0000-000000000001', '9a0f0000-0000-0000-0000-0000000000a1', 'Mette', 'mette@followup.test', 'lead'),
  ('9a0f0000-0000-0000-0000-000000000002', '9a0f0000-0000-0000-0000-0000000000a1', 'Stop', 'stop@followup.test', 'lead');

create function pg_temp.lead(p_customer uuid, p_lead text, p_email text, p_at timestamptz default now()) returns void language sql as $f$
  insert into public.external_identities(company_id, provider, external_account_id, external_entity_type, external_entity_id, entity_type, entity_id, identity_data)
  values ('9a0f0000-0000-0000-0000-0000000000a1', 'meta', 'page', 'lead', p_lead, 'lead', p_customer,
    jsonb_build_object('created_time', p_at, 'field_data', jsonb_build_array(jsonb_build_object('name', 'email', 'values', jsonb_build_array(p_email)))))
  on conflict do nothing;
$f$;

select pg_temp.lead('9a0f0000-0000-0000-0000-000000000001', '700000000000000000', 'mette@followup.test');
select is((select count(*)::int from public.meta_followups), 0, 'nothing is queued before it is switched on');

select set_config('request.jwt.claims', '{"sub":"9a0f0000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.save_meta_followup('{"enabled":true,"email_enabled":true}') $$, '22023', 'EMAIL_INCOMPLETE', 'email needs a sender and a text');
select throws_ok($$ select public.save_meta_followup('{"enabled":true,"email_enabled":true,"email_subject":"Tak","email_body":"Hej","salesperson_id":"9a0f0000-0000-0000-0000-0000000000a2"}') $$, '22023', 'CONFIRM_SERVICE_ONLY', 'the owner must confirm it is only a reply');
select lives_ok($$ select public.save_meta_followup('{"service_only":true,"enabled":true,"email_enabled":true,"email_subject":"Tak","email_body":"Hej","salesperson_id":"9a0f0000-0000-0000-0000-0000000000a2"}') $$, 'the owner switches it on');
select throws_ok($$ select * from public.meta_followups $$, '42501', null, 'the queue is closed to users');
select throws_ok($$ select * from public.meta_followup_claim() $$, '42501', null, 'only the server hands out messages');
reset role;

select pg_temp.lead('9a0f0000-0000-0000-0000-000000000001', '700000000000000001', 'mette@followup.test', now() - interval '2 days');
select is((select count(*)::int from public.meta_followups), 0, 'an old lead from a sync is not answered');
select pg_temp.lead('9a0f0000-0000-0000-0000-000000000001', '700000000000000002', 'form@followup.test');
select pg_temp.lead('9a0f0000-0000-0000-0000-000000000001', '700000000000000002', 'form@followup.test');
select is((select count(*)::int from public.meta_followups), 1, 'one message per lead and channel');
select is((select address from public.meta_followups), 'form@followup.test', 'the reply goes to the address typed in the form');
select cmp_ok((select count(*)::int from public.tasks where assigned_to = '9a0f0000-0000-0000-0000-0000000000a2'), '>=', 1, 'the salesperson gets a task');

insert into public.email_suppression_list(company_id, email, reason, source)
values ('9a0f0000-0000-0000-0000-0000000000a1', 'stop@followup.test', 'unsubscribe', 'test');
select pg_temp.lead('9a0f0000-0000-0000-0000-000000000002', '700000000000000003', 'stop@followup.test');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from public.meta_followup_claim()), 1, 'only the person who may be contacted is handed out');
select is((select count(*)::int from public.meta_followup_claim()), 0, 'a claimed message is not handed out twice');
select is((select reason from public.meta_followups where meta_lead_id = '700000000000000003'), 'suppressed_unsubscribe', 'an opt-out blocks the reply');

select set_config('request.jwt.claims', '{"sub":"9a0f0000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
set local role authenticated;
select is((public.get_meta_followup()->'stats'->>'leads')::int, 0, 'another company sees nothing');

select * from finish();
rollback;
