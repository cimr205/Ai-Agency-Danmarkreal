-- Business memory provenance: facts start pending, only an owner/admin makes
-- them authoritative, a correction replaces the value with a new version, and
-- tenants stay apart. Every fixture is rolled back.
begin;
select plan(14);

insert into public.companies(id, name) values
  ('85000000-0000-0000-0000-0000000000a1', 'Memory tenant A'),
  ('85000000-0000-0000-0000-0000000000b1', 'Memory tenant B');
insert into auth.users(id, email) values
  ('85000000-0000-0000-0000-0000000000a2', 'memory-owner-a@test.local'),
  ('85000000-0000-0000-0000-0000000000a3', 'memory-member-a@test.local'),
  ('85000000-0000-0000-0000-0000000000b2', 'memory-admin-b@test.local');
update public.profiles set company_id = '85000000-0000-0000-0000-0000000000a1'
  where user_id in ('85000000-0000-0000-0000-0000000000a2', '85000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '85000000-0000-0000-0000-0000000000b1'
  where user_id = '85000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in (
  '85000000-0000-0000-0000-0000000000a2', '85000000-0000-0000-0000-0000000000a3', '85000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('85000000-0000-0000-0000-0000000000a2', 'owner', '85000000-0000-0000-0000-0000000000a1'),
  ('85000000-0000-0000-0000-0000000000a3', 'employee', '85000000-0000-0000-0000-0000000000a1'),
  ('85000000-0000-0000-0000-0000000000b2', 'company_admin', '85000000-0000-0000-0000-0000000000b1');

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

-- Employee answers an interview question.
select pg_temp.act_as('85000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select is(
  (select row(approval_status, memory_class, source_type, version)::text
     from public.propose_business_fact('pricing.list', '{"text":"Timepris 650 kr"}', 'business_fact', 'interview')),
  row('pending', 'business_fact', 'interview', 1)::text,
  'an answer is stored as a pending fact with its source');
select throws_ok(
  $$select public.confirm_business_facts(array(select id from public.ai_company_memory))$$,
  '42501', null, 'an employee cannot make a fact authoritative');
select throws_ok(
  $$select public.propose_business_fact('pricing.list', '{"text":"x"}', 'business_fact', 'interview', null, 1, null, '85000000-0000-0000-0000-0000000000b1')$$,
  '42501', null, 'a member cannot write facts into another tenant');
select throws_ok(
  $$update public.ai_company_memory set approval_status = 'confirmed'$$,
  '42501', null, 'facts cannot be confirmed by a direct update');

-- Tenant B sees nothing.
reset role;
select pg_temp.act_as('85000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.ai_company_memory), 0, 'tenant B cannot read tenant A''s memory');

-- Owner confirms.
reset role;
select pg_temp.act_as('85000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select is(public.confirm_business_facts(array(select id from public.ai_company_memory where memory_key = 'pricing.list')), 1,
  'the owner confirms the summary');
select is(
  (select row(approval_status, version)::text from public.ai_company_memory where memory_key = 'pricing.list'),
  row('confirmed', 1)::text, 'the fact is now confirmed');

-- New evidence does not overwrite a confirmed fact.
select public.propose_business_fact('pricing.list', '{"text":"Timepris 700 kr"}', 'business_fact', 'website', 'https://example.test/priser');
select is(
  (select row(value ->> 'text', pending_value ->> 'text')::text from public.ai_company_memory where memory_key = 'pricing.list'),
  row('Timepris 650 kr', 'Timepris 700 kr')::text, 'a contradicting proposal waits beside the confirmed value');
select public.confirm_business_facts(array(select id from public.ai_company_memory where memory_key = 'pricing.list'));
select is(
  (select row(value ->> 'text', version, source_type, pending_value is null)::text from public.ai_company_memory where memory_key = 'pricing.list'),
  row('Timepris 700 kr', 2, 'website', true)::text, 'confirming the change replaces the value with a new version');

select is(
  (select row(value ->> 'text', version, source_type)::text
     from public.correct_business_fact((select id from public.ai_company_memory where memory_key = 'pricing.list'), '{"text":"Timepris 695 kr"}')),
  row('Timepris 695 kr', 3, 'owner')::text, 'an owner correction updates in place instead of appending');

-- The AI runtime (service role) may propose but never confirm.
reset role;
select pg_temp.act_as_service();
set local role service_role;
select throws_ok(
  $$select public.confirm_business_facts(array(select id from public.ai_company_memory))$$,
  '42501', null, 'the service role cannot confirm facts');
select throws_ok(
  $$select public.propose_business_fact('profile.tone', '{"text":"x"}')$$,
  '22023', null, 'the service role must name the tenant');

-- Erasure and history.
reset role;
select pg_temp.act_as('85000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.forget_business_fact((select id from public.ai_company_memory where memory_key = 'pricing.list'));
select is(
  (select array_agg(change order by created_at)::text from public.ai_company_memory_versions where memory_key = 'pricing.list'),
  '{proposed,confirmed,proposed,confirmed,corrected,forgotten}', 'every step is in the history, including the deletion');
reset role;
select throws_ok(
  $$delete from public.ai_company_memory_versions$$,
  '42501', null, 'memory history is append-only');

select * from finish();
rollback;
