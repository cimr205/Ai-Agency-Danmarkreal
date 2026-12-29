begin;
select plan(3);

select ok(not has_function_privilege('anon','public.get_company_for_user(uuid)','EXECUTE'),'anon cannot read company details');
select ok(not has_function_privilege('anon','public.increment_usage_quota(uuid,text,integer)','EXECUTE'),'anon cannot change usage quotas');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}';
select throws_ok(
  $$ select * from public.get_company_for_user('00000000-0000-0000-0000-0000000000bb') $$,
  'P0001', 'Not authorized', 'a caller without a company cannot read company details');

select * from finish();
rollback;
