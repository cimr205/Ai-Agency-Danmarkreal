begin;
select plan(12);

insert into auth.users(id, email) values
  ('86000000-0000-0000-0000-0000000000a1', 'gone@example.test'),
  ('86000000-0000-0000-0000-0000000000b1', 'stays@example.test'),
  ('86000000-0000-0000-0000-0000000000c1', 'boss@example.test');
insert into public.companies(id, name) values ('86000000-0000-0000-0000-00000000000a', 'Leavers');
update public.profiles set company_id = '86000000-0000-0000-0000-00000000000a'
 where user_id in ('86000000-0000-0000-0000-0000000000a1', '86000000-0000-0000-0000-0000000000b1', '86000000-0000-0000-0000-0000000000c1');
insert into public.user_roles(user_id, company_id, role) values
  ('86000000-0000-0000-0000-0000000000c1', '86000000-0000-0000-0000-00000000000a', 'company_admin');
insert into public.employee_profiles(user_id, company_id, employee_id, full_name, email, is_active) values
  ('86000000-0000-0000-0000-0000000000a1', '86000000-0000-0000-0000-00000000000a', 'L-1', 'Gone', 'gone@example.test', true);
insert into public.email_accounts(user_id, company_id, email_address, access_token) values
  ('86000000-0000-0000-0000-0000000000a1', '86000000-0000-0000-0000-00000000000a', 'gone@example.test', 'synthetic');
insert into public.mcp_tokens(company_id, user_id, token_hash, token_prefix) values
  ('86000000-0000-0000-0000-00000000000a', '86000000-0000-0000-0000-0000000000a1', 'hash', 'pre');

select is(public.user_is_deactivated('86000000-0000-0000-0000-0000000000a1'), false, 'active while employed');
-- Only an administrator may change employment status.
set local request.jwt.claims to '{"sub":"86000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
update public.employee_profiles set is_active = false where employee_id = 'L-1';
select is(public.user_is_deactivated('86000000-0000-0000-0000-0000000000a1'), true, 'deactivated');
select is(public.user_is_deactivated('86000000-0000-0000-0000-0000000000b1'), false, 'no employee record is not deactivated');
select is((select status from public.email_accounts where user_id = '86000000-0000-0000-0000-0000000000a1'),
  'disconnected', 'the mailbox is disconnected');
select ok((select revoked_at is not null from public.mcp_tokens where user_id = '86000000-0000-0000-0000-0000000000a1'),
  'the API token is revoked');
select throws_ok($$ update public.email_accounts set status = 'connected'
  where user_id = '86000000-0000-0000-0000-0000000000a1' $$, '42501', 'Account deactivated', 'the mailbox cannot be connected again');
select ok(not has_function_privilege('authenticated', 'public.user_is_deactivated(uuid)', 'execute'),
  'users cannot probe other users');
select ok(exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
  where r.rolname = 'authenticator' and c = 'pgrst.db_pre_request=public.reject_deactivated_user'),
  'the API runs the check before every request');

set local role authenticated;
set local request.jwt.claims to '{"sub":"86000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok('select public.reject_deactivated_user()', '42501', 'Account deactivated', 'the old login is refused');
set local request.jwt.claims to '{"sub":"86000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok('select public.reject_deactivated_user()', 'a colleague is not affected');

reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select lives_ok('select public.reject_deactivated_user()', 'public requests still work');

reset role;
set local request.jwt.claims to '{"sub":"86000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
update public.employee_profiles set is_active = true where employee_id = 'L-1';
select is(public.user_is_deactivated('86000000-0000-0000-0000-0000000000a1'), false, 'reactivation restores access');

select * from finish();
rollback;
