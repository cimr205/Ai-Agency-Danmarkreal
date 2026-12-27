-- Missions: who can start them, idempotent progress, budget guard, honest
-- partial results at the deadline and tenant isolation. Rolled back.
begin;
select plan(13);

insert into public.companies(id, name) values
  ('86000000-0000-0000-0000-0000000000a1', 'Mission tenant A'),
  ('86000000-0000-0000-0000-0000000000b1', 'Mission tenant B');
insert into auth.users(id, email) values
  ('86000000-0000-0000-0000-0000000000a2', 'mission-owner-a@test.local'),
  ('86000000-0000-0000-0000-0000000000a3', 'mission-member-a@test.local'),
  ('86000000-0000-0000-0000-0000000000b2', 'mission-admin-b@test.local');
update public.profiles set company_id = '86000000-0000-0000-0000-0000000000a1'
  where user_id in ('86000000-0000-0000-0000-0000000000a2', '86000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '86000000-0000-0000-0000-0000000000b1'
  where user_id = '86000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in (
  '86000000-0000-0000-0000-0000000000a2', '86000000-0000-0000-0000-0000000000a3', '86000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('86000000-0000-0000-0000-0000000000a2', 'owner', '86000000-0000-0000-0000-0000000000a1'),
  ('86000000-0000-0000-0000-0000000000a3', 'employee', '86000000-0000-0000-0000-0000000000a1'),
  ('86000000-0000-0000-0000-0000000000b2', 'company_admin', '86000000-0000-0000-0000-0000000000b1');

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

select pg_temp.act_as('86000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select is(
  (select status from public.create_growth_mission('Find kunder', 'qualified_leads', 10, now() + interval '1 day')),
  'draft', 'a member can only propose a draft mission');
select throws_ok(
  $$select public.set_growth_mission_status((select id from public.growth_missions limit 1), 'active')$$,
  '42501', null, 'a member cannot activate a mission');

reset role;
select pg_temp.act_as('86000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok(
  $$select public.create_growth_mission('For sent', 'meetings', 5, now() - interval '1 minute')$$,
  '22023', null, 'a deadline in the past is rejected');
create temporary table m as
  select id from public.create_growth_mission('500 leads', 'qualified_leads', 500, now() + interval '1 day', 'count', 100, 'DKK');
grant select on m to service_role, authenticated;
select is((select status from public.growth_missions where id = (select id from m)), 'active', 'an owner starts an active mission');

reset role;
select pg_temp.act_as('86000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.growth_missions), 0, 'tenant B cannot see tenant A''s missions');

reset role;
select pg_temp.act_as_service();
set local role service_role;
select public.record_mission_progress((select id from m), '86000000-0000-0000-0000-0000000000a1', 200, 'batch-1');
select public.record_mission_progress((select id from m), '86000000-0000-0000-0000-0000000000a1', 200, 'batch-1');
select is((select progress_value from public.growth_missions where id = (select id from m)), 200::numeric(14,2),
  'reporting the same batch twice counts once');
select throws_ok(
  $$select public.record_mission_progress((select id from m), '86000000-0000-0000-0000-0000000000b1', 10, 'wrong-tenant')$$,
  'P0002', null, 'progress cannot be written through another tenant');

select is(public.reserve_mission_budget((select id from m), '86000000-0000-0000-0000-0000000000a1', 80, 'scrape-1'), true,
  'spend within the budget is reserved');
select is(public.reserve_mission_budget((select id from m), '86000000-0000-0000-0000-0000000000a1', 30, 'scrape-2'), false,
  'spend above the budget is refused');
select is((select spent_amount from public.growth_missions where id = (select id from m)), 80::numeric(14,2),
  'a refused reservation spends nothing');

-- Pause stops progress.
reset role;
select pg_temp.act_as('86000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.set_growth_mission_status((select id from m), 'paused', 'Vent');
reset role;
select pg_temp.act_as_service();
set local role service_role;
select throws_ok(
  $$select public.record_mission_progress((select id from m), '86000000-0000-0000-0000-0000000000a1', 10, 'batch-2')$$,
  '55000', null, 'a paused mission does not move');

-- Resume, then the deadline passes with 200 of 500: reported as failed with 200.
reset role;
select pg_temp.act_as('86000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.set_growth_mission_status((select id from m), 'active');
reset role;
select pg_temp.act_as_service();
set local role service_role;
select is(public.evaluate_growth_missions(now() + interval '2 days') >= 1, true, 'evaluation closes missions past their deadline');
select is(
  (select row(status, status_reason, progress_value)::text from public.growth_missions where id = (select id from m)),
  row('failed', 'deadline_passed', 200::numeric(14,2))::text,
  'the partial result is kept and reported honestly');

select * from finish();
rollback;
