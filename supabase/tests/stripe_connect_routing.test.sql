-- Stripe Connect: one connected account per company, activated only by
-- Stripe's confirmation for that same company; tenants cannot write or read
-- each other's merchant account.
begin;
select plan(12);

insert into public.companies(id, name) values
  ('5c000000-0000-0000-0000-0000000000a1', 'Connect tenant A'),
  ('5c000000-0000-0000-0000-0000000000b1', 'Connect tenant B');
insert into auth.users(id, email) values
  ('5c000000-0000-0000-0000-0000000000a2', 'connect-owner-a@test.local'),
  ('5c000000-0000-0000-0000-0000000000b2', 'connect-owner-b@test.local'),
  ('5c000000-0000-0000-0000-0000000000a3', 'connect-employee-a@test.local');
update public.profiles set company_id = '5c000000-0000-0000-0000-0000000000a1' where user_id in ('5c000000-0000-0000-0000-0000000000a2', '5c000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '5c000000-0000-0000-0000-0000000000b1' where user_id = '5c000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('5c000000-0000-0000-0000-0000000000a2', '5c000000-0000-0000-0000-0000000000b2', '5c000000-0000-0000-0000-0000000000a3');
insert into public.user_roles(user_id, role, company_id) values
  ('5c000000-0000-0000-0000-0000000000a2', 'owner', '5c000000-0000-0000-0000-0000000000a1'),
  ('5c000000-0000-0000-0000-0000000000b2', 'owner', '5c000000-0000-0000-0000-0000000000b1'),
  ('5c000000-0000-0000-0000-0000000000a3', 'employee', '5c000000-0000-0000-0000-0000000000a1');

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

select pg_temp.act_as_service();
set local role service_role;
select throws_ok($$ select public.register_merchant_account('5c000000-0000-0000-0000-0000000000a1', 'acct_A1', '5c000000-0000-0000-0000-0000000000a3') $$,
  '42501', null, 'an employee cannot connect the company''s payments');
select is((public.register_merchant_account('5c000000-0000-0000-0000-0000000000a1', 'acct_A1', '5c000000-0000-0000-0000-0000000000a2')).status, 'pending',
  'the owner connects: the account starts pending');
select throws_ok($$ select public.register_merchant_account('5c000000-0000-0000-0000-0000000000b1', 'acct_A1', '5c000000-0000-0000-0000-0000000000b2') $$,
  '23505', null, 'one Stripe account cannot belong to two companies');
select throws_ok($$ select public.register_merchant_account('5c000000-0000-0000-0000-0000000000a1', 'acct_A2', '5c000000-0000-0000-0000-0000000000a2') $$,
  '23505', null, 'a second account is refused while one is connected');
select throws_ok($$ select public.apply_merchant_account_update('acct_A1', '5c000000-0000-0000-0000-0000000000b1', true, true, 'evt_x') $$,
  '42501', null, 'Stripe metadata for another company does not activate the account');
select is((public.apply_merchant_account_update('acct_A1', '5c000000-0000-0000-0000-0000000000a1', false, true, 'evt_1')).status, 'restricted',
  'details submitted but charges disabled is restricted, not active');
select is((public.apply_merchant_account_update('acct_A1', '5c000000-0000-0000-0000-0000000000a1', true, true, 'evt_2')).status, 'active',
  'Stripe''s confirmation for the same company activates it');

reset role;
select pg_temp.act_as('5c000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok($$ select public.register_merchant_account('5c000000-0000-0000-0000-0000000000a1', 'acct_X', '5c000000-0000-0000-0000-0000000000a2') $$,
  '42501', null, 'a browser session cannot register an account directly');
select throws_ok($$ update public.payment_merchant_accounts set stripe_account_id = 'acct_EVIL' $$, '42501', null,
  'a tenant cannot rewrite its merchant account');
select is((select count(*)::int from public.payment_merchant_accounts), 1, 'the owner sees the own merchant account');

reset role;
select pg_temp.act_as('5c000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.payment_merchant_accounts), 0, 'tenant B cannot see tenant A''s merchant account');

reset role;
select pg_temp.act_as('5c000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select is((public.disconnect_merchant_account()).status, 'disconnected', 'the owner can stop online payments at once');

select * from finish();
rollback;
