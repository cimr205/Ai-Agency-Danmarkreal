-- AI usage ledger: the worker records usage per company, agent, mission and
-- channel; the owner sets a monthly budget and sees spend; tenants are
-- isolated; only the service role writes.
begin;
select plan(11);

insert into public.companies(id, name) values
  ('a1000000-0000-0000-0000-0000000000a1', 'Usage tenant A'),
  ('a1000000-0000-0000-0000-0000000000b1', 'Usage tenant B');
insert into auth.users(id, email) values
  ('a1000000-0000-0000-0000-0000000000a2', 'usage-a@test.local'),
  ('a1000000-0000-0000-0000-0000000000b2', 'usage-b@test.local'),
  ('a1000000-0000-0000-0000-0000000000a3', 'usage-a-employee@test.local');
update public.profiles set company_id = 'a1000000-0000-0000-0000-0000000000a1' where user_id in ('a1000000-0000-0000-0000-0000000000a2', 'a1000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = 'a1000000-0000-0000-0000-0000000000b1' where user_id = 'a1000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('a1000000-0000-0000-0000-0000000000a2', 'a1000000-0000-0000-0000-0000000000a3', 'a1000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('a1000000-0000-0000-0000-0000000000a2', 'owner', 'a1000000-0000-0000-0000-0000000000a1'),
  ('a1000000-0000-0000-0000-0000000000a3', 'employee', 'a1000000-0000-0000-0000-0000000000a1'),
  ('a1000000-0000-0000-0000-0000000000b2', 'owner', 'a1000000-0000-0000-0000-0000000000b1');
insert into public.growth_missions(id, company_id, title, goal_type, target_value, deadline, status, created_by)
values ('a1000000-0000-0000-0000-0000000000c1', 'a1000000-0000-0000-0000-0000000000a1', 'Leads', 'qualified_leads', 10, now() + interval '30 days', 'active', 'a1000000-0000-0000-0000-0000000000a2');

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
select isnt(public.record_ai_usage(jsonb_build_object('company_id', 'a1000000-0000-0000-0000-0000000000a1', 'agent', 'ai-closer', 'model', 'm1',
  'mission_id', 'a1000000-0000-0000-0000-0000000000c1', 'channel', 'email', 'input_tokens', 2000, 'output_tokens', 300, 'cost_dkk', 0.6)), null,
  'the worker records a priced model call');
select isnt(public.record_ai_usage(jsonb_build_object('company_id', 'a1000000-0000-0000-0000-0000000000a1', 'agent', 'lead-qualifier', 'model', 'm1',
  'channel', 'research', 'input_tokens', 900, 'output_tokens', 100)), null, 'an unpriced call is recorded too');
select throws_ok($$ select public.record_ai_usage(jsonb_build_object('company_id', 'a1000000-0000-0000-0000-0000000000b1', 'agent', 'ai-closer',
  'mission_id', 'a1000000-0000-0000-0000-0000000000c1')) $$, '42501', null, 'usage cannot be booked on another company''s mission');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok($$ select public.record_ai_usage(jsonb_build_object('company_id', 'a1000000-0000-0000-0000-0000000000a1', 'agent', 'ai-closer')) $$,
  '42501', null, 'a user cannot write usage');
select is((public.ai_budget_status('a1000000-0000-0000-0000-0000000000a1') ->> 'allowed')::boolean, true, 'no budget set: allowed');
select is((public.set_ai_budget(0.5) ->> 'allowed')::boolean, false, 'a budget below what is used stops model calls');
select is((public.ai_budget_status('a1000000-0000-0000-0000-0000000000a1') ->> 'unpriced_calls')::int, 1, 'unpriced calls are reported, not counted as free');
select is((public.ai_usage_summary() #>> '{by_agent,ai-closer,tokens}')::int, 2300, 'the owner sees usage per agent');
select is((public.ai_usage_summary() #>> '{by_mission,a1000000-0000-0000-0000-0000000000c1,cost_dkk}')::numeric, 0.60, 'and per mission');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select throws_ok($$ select public.set_ai_budget(100) $$, '42501', null, 'an employee cannot change the AI budget');
reset role;

select pg_temp.act_as('a1000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.ai_usage_events), 0, 'tenant B sees none of tenant A''s usage');
reset role;

select * from finish();
rollback;
