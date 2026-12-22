-- Learning that changes behaviour: a candidate playbook is tested on part of
-- the new journeys, promoted on evidence, rolled back when it later does worse,
-- and it can never carry prices, discounts or permissions.
begin;
select plan(9);

insert into public.companies(id, name) values ('8f000000-0000-0000-0000-0000000000a1', 'Learning tenant');
insert into auth.users(id, email) values ('8f000000-0000-0000-0000-0000000000a2', 'learning-owner@test.local');
update public.profiles set company_id = '8f000000-0000-0000-0000-0000000000a1' where user_id = '8f000000-0000-0000-0000-0000000000a2';

create or replace function pg_temp.act_as_service() returns void language sql as $$
  select set_config('request.jwt.claim.sub', '', true),
         set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
         set_config('request.jwt.claim.role', 'service_role', true);
$$;
grant execute on function pg_temp.act_as_service() to service_role;
select pg_temp.act_as_service();
set local role service_role;

select throws_ok($$select public.propose_strategy_change('8f000000-0000-0000-0000-0000000000a1', 'sales.playbook', '{"max_discount":50}', 'x')$$,
  '22023', null, 'a strategy can never carry discounts or other limits');
create temporary table e as select public.propose_strategy_change('8f000000-0000-0000-0000-0000000000a1', 'sales.playbook',
  '{"opener":"value"}', 'Test value opener', 'reply_rate', null, 5, 30) as r;
grant select on e to service_role;
select is((select (r ->> 'candidate_version')::int from e), 2, 'the candidate is a new version');

-- 40 researched leads under the running experiment.
insert into public.customers(company_id, name, email, record_type, status, acquisition_source)
select '8f000000-0000-0000-0000-0000000000a1', 'Lead ' || g, 'lead' || g || '@firma.test', 'lead', 'new', 'research'
  from generate_series(1, 40) g;
select ok((select count(*) from public.sales_journeys where company_id = '8f000000-0000-0000-0000-0000000000a1' and strategy_arm = 'control') >= 5
      and (select count(*) from public.sales_journeys where company_id = '8f000000-0000-0000-0000-0000000000a1' and strategy_arm = 'candidate') >= 5,
  'new journeys are split between control and candidate');

-- Everyone is contacted; all candidate leads answer, half of the control leads do.
select public.journey_apply(id, 'attempted', 'outreach.sent', 'ai', '{}') from public.sales_journeys where company_id = '8f000000-0000-0000-0000-0000000000a1';
select public.journey_apply(id, 'responded', 'customer.replied', 'customer', '{}') from public.sales_journeys
 where company_id = '8f000000-0000-0000-0000-0000000000a1'
   and (strategy_arm = 'candidate' or id in (
     -- Exactly every second control journey: a hash of random ids made the control rate drift between runs.
     select id from (select id, row_number() over (order by created_at, id) as rn from public.sales_journeys
                      where company_id = '8f000000-0000-0000-0000-0000000000a1' and strategy_arm = 'control') x where rn % 2 = 0));

create temporary table d as select public.evaluate_strategy_experiment((select (r ->> 'experiment_id')::uuid from e)) as r;
grant select on d to service_role;
select is((select r ->> 'status' from d), 'promoted', 'a clearly better candidate is promoted');
select is((select version from public.growth_strategies where company_id = '8f000000-0000-0000-0000-0000000000a1' and status = 'active'), 2,
  'the promoted version is now the active playbook');
select is((select count(*)::int from public.growth_learning_records where company_id = '8f000000-0000-0000-0000-0000000000a1'
            and evidence ->> 'experiment_id' = (select r ->> 'experiment_id' from e)), 1, 'the decision is a learning record with evidence');

-- After promotion the new version stops working: it is rolled back automatically.
insert into public.customers(company_id, name, email, record_type, status, acquisition_source)
select '8f000000-0000-0000-0000-0000000000a1', 'Ny ' || g, 'ny' || g || '@firma.test', 'lead', 'new', 'research'
  from generate_series(1, 12) g;
select public.journey_apply(id, 'attempted', 'outreach.sent', 'ai', '{}') from public.sales_journeys
 where company_id = '8f000000-0000-0000-0000-0000000000a1' and stage = 'qualified';
select is((select strategy_version from public.sales_journeys where company_id = '8f000000-0000-0000-0000-0000000000a1' and customer_id =
  (select id from public.customers where email = 'ny1@firma.test')), 2, 'new leads use the promoted playbook');
select is(public.monitor_promoted_strategy((select (r ->> 'experiment_id')::uuid from e)) ->> 'status', 'rolled_back_after_promotion',
  'a promoted version that does worse is rolled back');
select is((select version from public.growth_strategies where company_id = '8f000000-0000-0000-0000-0000000000a1' and status = 'active'), 1,
  'the previous playbook is active again');

select * from finish();
rollback;
