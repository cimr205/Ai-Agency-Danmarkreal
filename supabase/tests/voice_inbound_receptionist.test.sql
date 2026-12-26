-- AI receptionist: tenant from the called number, fail closed on unknown and
-- ambiguous numbers, one row per CallSid, one task per call.
begin;
select plan(23);

insert into public.companies(id, name) values
  ('8f000000-0000-0000-0000-0000000000a1', 'Voice tenant A'),
  ('8f000000-0000-0000-0000-0000000000b1', 'Voice tenant B');
-- Billing columns are guarded: only the service role may set them.
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);
update public.companies set trial_ends_at = now() + interval '7 days', subscription_status = 'trialing'
  where id in ('8f000000-0000-0000-0000-0000000000a1', '8f000000-0000-0000-0000-0000000000b1');
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true);
insert into auth.users(id, email) values
  ('8f000000-0000-0000-0000-0000000000a2', 'voice-owner-a@test.local'),
  ('8f000000-0000-0000-0000-0000000000a3', 'voice-employee-a@test.local'),
  ('8f000000-0000-0000-0000-0000000000b2', 'voice-owner-b@test.local');
update public.profiles set company_id = '8f000000-0000-0000-0000-0000000000a1'
  where user_id in ('8f000000-0000-0000-0000-0000000000a2', '8f000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '8f000000-0000-0000-0000-0000000000b1' where user_id = '8f000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in
  ('8f000000-0000-0000-0000-0000000000a2', '8f000000-0000-0000-0000-0000000000a3', '8f000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('8f000000-0000-0000-0000-0000000000a2', 'owner', '8f000000-0000-0000-0000-0000000000a1'),
  ('8f000000-0000-0000-0000-0000000000a3', 'employee', '8f000000-0000-0000-0000-0000000000a1'),
  ('8f000000-0000-0000-0000-0000000000b2', 'owner', '8f000000-0000-0000-0000-0000000000b1');
insert into public.voice_agents(id, company_id, name, language, system_prompt) values
  ('8f000000-0000-0000-0000-0000000000a4', '8f000000-0000-0000-0000-0000000000a1', 'Reception A', 'da', 'Du er receptionist.'),
  ('8f000000-0000-0000-0000-0000000000b4', '8f000000-0000-0000-0000-0000000000b1', 'Reception B', 'da', 'Du er receptionist.');
insert into public.phone_provisions(company_id, phone_number) values
  ('8f000000-0000-0000-0000-0000000000a1', '+4589000001'),
  ('8f000000-0000-0000-0000-0000000000a1', '+4589000002'),
  ('8f000000-0000-0000-0000-0000000000b1', '+4589000002');
insert into public.customers(id, company_id, name, email, phone) values
  ('8f000000-0000-0000-0000-0000000000a5', '8f000000-0000-0000-0000-0000000000a1', 'Anne', 'voice-anne@test.local', '20304050'),
  ('8f000000-0000-0000-0000-0000000000b5', '8f000000-0000-0000-0000-0000000000b1', 'Anne', 'voice-anne@test.local', '20304050');

create or replace function pg_temp.act_as(_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', _user::text, true),
         set_config('request.jwt.claims', json_build_object('sub', _user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create or replace function pg_temp.act_as_service() returns void language sql as $$
  select set_config('request.jwt.claim.sub', '', true),
         set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
         set_config('request.jwt.claim.role', 'service_role', true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;

-- Settings
select pg_temp.act_as('8f000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000001', '8f000000-0000-0000-0000-0000000000a4', true)$$,
  '42501', null, 'an employee cannot switch the receptionist on');
select throws_ok(
  $$insert into public.phone_provisions(company_id, phone_number) values ('8f000000-0000-0000-0000-0000000000a1', '+4589000009')$$,
  '42501', null, 'a browser cannot claim a phone number');

select pg_temp.act_as('8f000000-0000-0000-0000-0000000000a2');
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000009', '8f000000-0000-0000-0000-0000000000a4', true)$$,
  '42501', null, 'a number the workspace does not own is refused');
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000001', '8f000000-0000-0000-0000-0000000000b4', true)$$,
  'P0002', null, 'another workspace''s agent is refused');
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000002', '8f000000-0000-0000-0000-0000000000a4', true)$$,
  '23505', null, 'a number registered to two workspaces cannot be switched on');
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000001', '8f000000-0000-0000-0000-0000000000a4', true, '89 00 00 01')$$,
  '22023', null, 'the number cannot transfer to itself');
select throws_ok(
  $$select public.save_voice_inbound_number('+4589000001', '8f000000-0000-0000-0000-0000000000a4', true, 'abc')$$,
  '22023', null, 'an invalid transfer number is refused, not dropped');
select is(
  (select row(phone_number, enabled, transfer_number)::text
     from public.save_voice_inbound_number('89 00 00 01', '8f000000-0000-0000-0000-0000000000a4', true, '70 10 20 30')),
  row('+4589000001'::text, true, '+4570102030'::text)::text, 'the owner switches the receptionist on');
select throws_ok(
  $$update public.voice_inbound_numbers set transfer_number = '+4570000000'$$, '42501', null, 'settings are only written through the function');
select throws_ok(
  $$select public.start_inbound_voice_call('+4589000001', '+4520304050', 'CA00000000000000000000000000000001')$$,
  '42501', null, 'a browser cannot start an inbound call');

-- Tenant resolution
reset role;
select pg_temp.act_as_service();
set local role service_role;
create temporary table c as
  select public.start_inbound_voice_call('+4589000001', '+4520304050', 'CA00000000000000000000000000000001') as r;
select is((select r ->> 'status' from c), 'accepted', 'a known number is answered');
select is((select r ->> 'company_id' from c), '8f000000-0000-0000-0000-0000000000a1', 'by the company that owns it');
select is(
  public.start_inbound_voice_call('+4589000001', '+4520304050', 'CA00000000000000000000000000000001') ->> 'call_id',
  (select r ->> 'call_id' from c), 'the same CallSid is the same call');
select is(
  (select count(*)::int from public.voice_calls where twilio_call_sid = 'CA00000000000000000000000000000001'), 1, 'with one row');
select is(public.start_inbound_voice_call('+4589000009', '+4520304050', 'CA00000000000000000000000000000002') ->> 'status',
  'unknown_number', 'an unknown number is refused');
select is(public.start_inbound_voice_call('+4589000002', '+4520304050', 'CA00000000000000000000000000000003') ->> 'status',
  'ambiguous_number', 'a number with two owners is refused');
update public.voice_agents set is_active = false where id = '8f000000-0000-0000-0000-0000000000a4';
select is(public.start_inbound_voice_call('+4589000001', '+4520304050', 'CA00000000000000000000000000000004') ->> 'status',
  'agent_unavailable', 'an inactive agent does not answer');
update public.voice_agents set is_active = true where id = '8f000000-0000-0000-0000-0000000000a4';

-- Message
create temporary table m as
  select public.record_voice_message((select (r ->> 'call_id')::uuid from c), 'Anne. Tag', 'Telefonbesked fra Anne', 'Tag', '20304050') as r;
select is(
  (select row(company_id, lead_id, priority)::text from public.tasks where id = (select (r ->> 'task_id')::uuid from m)),
  row('8f000000-0000-0000-0000-0000000000a1'::uuid, '8f000000-0000-0000-0000-0000000000a5'::uuid, 'high'::text)::text,
  'the message becomes a task linked to the customer in the same workspace');
select is((select summary from public.voice_calls where id = (select (r ->> 'call_id')::uuid from c)), 'Anne. Tag', 'the call has a summary');
select is(
  public.record_voice_message((select (r ->> 'call_id')::uuid from c), 'x', 'x', 'x') ->> 'duplicate', 'true', 'a second save changes nothing');
select is((select count(*)::int from public.tasks where company_id = '8f000000-0000-0000-0000-0000000000a1'), 1, 'one task per call');

-- Isolation
reset role;
select pg_temp.act_as('8f000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.voice_inbound_numbers), 0, 'tenant B sees none of tenant A''s settings');
select is((select count(*)::int from public.voice_calls), 0, 'tenant B sees none of tenant A''s calls');

select * from finish();
rollback;
