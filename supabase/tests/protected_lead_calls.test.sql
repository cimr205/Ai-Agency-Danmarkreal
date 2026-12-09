-- The paired-phone relay refuses calls to leads tagged reklamebeskyttet, and
-- to numbers that belong to such a lead. Every fixture is rolled back.
begin;
select plan(5);

insert into public.companies(id, name) values ('83000000-0000-0000-0000-0000000000a1', 'Protected calls tenant');
insert into auth.users(id, email) values ('83000000-0000-0000-0000-0000000000a2', 'protected-calls@test.local');
update public.profiles set company_id = '83000000-0000-0000-0000-0000000000a1' where user_id = '83000000-0000-0000-0000-0000000000a2';

insert into public.customers(id, company_id, created_by, record_type, name, email, phone, tags) values
  ('83000000-0000-0000-0000-0000000000c1', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
   'lead', 'TEST Beskyttet ApS', '', '+4520304050', array['lead-gen', 'reklamebeskyttet']),
  ('83000000-0000-0000-0000-0000000000c2', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
   'lead', 'TEST Almindelig ApS', '', '+4560708090', array['lead-gen']);

insert into public.phone_devices (
  id, company_id, user_id, display_name, platform, device_token_hash, status, capabilities, last_heartbeat_at, last_seen_at
) values (
  '83000000-0000-0000-0000-0000000000d1', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
  'TEST Android', 'android', md5('protected-calls-device'), 'online', '{"direct_carrier_call":true}'::jsonb, now(), now()
);

select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-0000000000a2', true);
select set_config('request.jwt.claims', '{"sub":"83000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
  $$select public.create_phone_call_command('83000000-0000-0000-0000-0000000000d1', '20304050',
    '83000000-0000-0000-0000-0000000000c1', 'x', 'protected-1', '{}'::jsonb)$$,
  '42501', null, 'a lead tagged reklamebeskyttet cannot be called');
select throws_ok(
  $$select public.create_phone_call_command('83000000-0000-0000-0000-0000000000d1', '+45 20 30 40 50',
    null, 'x', 'protected-2', '{}'::jsonb)$$,
  '42501', null, 'its number cannot be called without the lead either');
select throws_ok(
  $$select public.create_phone_call_command('83000000-0000-0000-0000-0000000000d1', '20304050',
    '83000000-0000-0000-0000-0000000000c2', 'x', 'protected-3', '{}'::jsonb)$$,
  '42501', null, 'another lead cannot be used to call a protected number');
select lives_ok(
  $$select public.create_phone_call_command('83000000-0000-0000-0000-0000000000d1', '60708090',
    '83000000-0000-0000-0000-0000000000c2', 'x', 'normal-1', '{}'::jsonb)$$,
  'an ordinary lead can still be called');
reset role;
select is(
  (select count(*) from public.phone_call_commands where company_id = '83000000-0000-0000-0000-0000000000a1'),
  1::bigint, 'only the ordinary call was queued');

select * from finish();
rollback;
