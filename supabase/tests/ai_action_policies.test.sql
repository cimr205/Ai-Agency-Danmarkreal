-- Policy-based autonomy: who may grant, how the server evaluates, and that a
-- queued action re-checks its policy at claim time. Every fixture is rolled back.
begin;
select plan(24);

insert into public.companies(id, name) values
  ('83000000-0000-0000-0000-0000000000a1', 'Policy tenant A'),
  ('83000000-0000-0000-0000-0000000000b1', 'Policy tenant B');
insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-0000000000a2', 'policy-owner-a@test.local'),
  ('83000000-0000-0000-0000-0000000000a3', 'policy-member-a@test.local'),
  ('83000000-0000-0000-0000-0000000000b2', 'policy-admin-b@test.local');
update public.profiles set company_id = '83000000-0000-0000-0000-0000000000a1'
  where user_id in ('83000000-0000-0000-0000-0000000000a2', '83000000-0000-0000-0000-0000000000a3');
update public.profiles set company_id = '83000000-0000-0000-0000-0000000000b1'
  where user_id = '83000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in (
  '83000000-0000-0000-0000-0000000000a2', '83000000-0000-0000-0000-0000000000a3', '83000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('83000000-0000-0000-0000-0000000000a2', 'owner', '83000000-0000-0000-0000-0000000000a1'),
  ('83000000-0000-0000-0000-0000000000a3', 'employee', '83000000-0000-0000-0000-0000000000a1'),
  ('83000000-0000-0000-0000-0000000000b2', 'company_admin', '83000000-0000-0000-0000-0000000000b1');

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

-- Employee cannot grant.
select pg_temp.act_as('83000000-0000-0000-0000-0000000000a3');
set local role authenticated;
select throws_ok(
  $$select public.grant_ai_action_policy('tasks.create', 'Opret opgaver selv')$$,
  '42501', null, 'an employee cannot grant AI permissions');
select throws_ok(
  $$insert into public.ai_action_policies(company_id, action_name, purpose, granted_by)
    values ('83000000-0000-0000-0000-0000000000a1', 'tasks.create', 'direct', '83000000-0000-0000-0000-0000000000a3')$$,
  '42501', null, 'nobody writes policies directly');

-- Owner of tenant A.
reset role;
select pg_temp.act_as('83000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select throws_ok(
  $$select public.grant_ai_action_policy('hr.leave.review', 'Godkend ferie', '{}', null, null, 5)$$,
  '42501', null, 'a prohibited action cannot be granted by a UI toggle');
select throws_ok(
  $$select public.grant_ai_action_policy('email.send', 'Svar på henvendelser')$$,
  '22023', null, 'email.send needs a daily cap');
select throws_ok(
  $$select public.grant_ai_action_policy('invoice.create', 'Fakturakladder', '{}', null, null, 3)$$,
  '22023', null, 'an amount action needs a maximum amount and currency');

select is(
  (select row(status, version, company_id)::text from public.grant_ai_action_policy('tasks.create', 'Opret opgaver selv')),
  row('active', 1, '83000000-0000-0000-0000-0000000000a1'::uuid)::text,
  'the owner grants a policy for their own tenant');
select is(
  (select version from public.grant_ai_action_policy('tasks.create', 'Opret opgaver selv, også fra mail')),
  2, 'changing a policy bumps its version');
select is(
  (select count(*)::int from public.ai_action_policy_revisions r
     join public.ai_action_policies p on p.id = r.policy_id where p.action_name = 'tasks.create'),
  2, 'every grant and change is recorded as a revision');

select public.grant_ai_action_policy('email.send', 'Svar på henvendelser fra kunder', array['Kunde.dk'], null, null, 1);
select public.grant_ai_action_policy('invoice.create', 'Fakturakladder op til 1000 kr', '{}', 1000, 'dkk', 5);

select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'tasks.create', '{"title":"x"}') ->> 'decision',
  'allow', 'a granted action is allowed without asking again');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'email.send', '{"to":"anne@kunde.dk"}') ->> 'decision',
  'allow', 'a recipient on an allowed domain is allowed');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'email.send', '{"to":"anne@andet.dk"}') ->> 'reason',
  'resource_not_allowed', 'a recipient outside the scope falls back to approval');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'invoice.create', '{"customer_id":"x","amount":1500}') ->> 'reason',
  'amount_over_limit', 'an amount above the cap falls back to approval');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'invoice.create', '{"customer_id":"x"}') ->> 'reason',
  'amount_unknown', 'an unknown amount is never auto-approved');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'tasks.create', '{}', now() - interval '1 day') ->> 'reason',
  'policy_not_valid_now', 'a policy does not apply before it was granted');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000a1', 'nope.action', '{}') ->> 'decision',
  'deny', 'an unregistered action is denied');
select throws_ok(
  $$select public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000b1', 'tasks.create', '{}')$$,
  '42501', null, 'a user cannot evaluate another tenant''s policies');

-- Tenant B sees nothing of A and has no policy of its own.
reset role;
select pg_temp.act_as('83000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.ai_action_policies), 0, 'tenant B cannot read tenant A''s policies');
select is(
  public.evaluate_ai_action_policy('83000000-0000-0000-0000-0000000000b1', 'tasks.create', '{}') ->> 'reason',
  'no_policy', 'tenant A''s grant does not apply to tenant B');

-- The service role (the AI runtime) cannot widen its own permissions.
reset role;
select pg_temp.act_as_service();
set local role service_role;
select throws_ok(
  $$select public.grant_ai_action_policy('crm.lead.create', 'Selvgodkendt', '{}', null, null, 10)$$,
  '42501', null, 'the service role cannot grant a policy');

-- Claim: a daily cap of 1 lets exactly one queued email through.
insert into public.autopilot_actions(id, company_id, user_id, action_id, action_type, category, headline, status, execution_function, execution_payload, idempotency_key)
values
  ('83000000-0000-0000-0000-0000000000e1', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
   'pol-e1', 'email.send', 'email', 'Svar', 'awaiting_approval', 'email.send', '{"to":"anne@kunde.dk","subject":"s","body":"b"}', 'pol-e1'),
  ('83000000-0000-0000-0000-0000000000e2', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
   'pol-e2', 'email.send', 'email', 'Svar', 'awaiting_approval', 'email.send', '{"to":"bo@kunde.dk","subject":"s","body":"b"}', 'pol-e2'),
  ('83000000-0000-0000-0000-0000000000e3', '83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-0000000000a2',
   'pol-e3', 'tasks.create', 'tasks', 'Opgave', 'awaiting_approval', 'tasks.create', '{"title":"t"}', 'pol-e3');

create temporary table claim1 as
  select public.claim_ai_action_by_policy('83000000-0000-0000-0000-0000000000e1', '83000000-0000-0000-0000-0000000000a1') as p;
select is(
  (select row(c.p ->> 'claimed', a.status, a.executed_by_policy, a.policy_version)::text
     from claim1 c, public.autopilot_actions a where a.id = '83000000-0000-0000-0000-0000000000e1'),
  row('true', 'executing', true, 1)::text,
  'an allowed action is claimed for execution and records the policy version');
select is(
  public.claim_ai_action_by_policy('83000000-0000-0000-0000-0000000000e2', '83000000-0000-0000-0000-0000000000a1') ->> 'reason',
  'frequency_limit_reached', 'the daily cap stops the second email');
select is(
  (select status from public.autopilot_actions where id = '83000000-0000-0000-0000-0000000000e2'),
  'awaiting_approval', 'an action over the cap stays waiting for a human');

-- Revoke while an action is queued: the claim re-checks and refuses.
reset role;
select pg_temp.act_as('83000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.revoke_ai_action_policy(
  (select id from public.ai_action_policies where action_name = 'tasks.create' and status = 'active'), 'Stop');
reset role;
select pg_temp.act_as_service();
set local role service_role;
select is(
  public.claim_ai_action_by_policy('83000000-0000-0000-0000-0000000000e3', '83000000-0000-0000-0000-0000000000a1') ->> 'reason',
  'no_policy', 'a policy revoked after proposal stops the queued action');

reset role;
select throws_ok(
  $$update public.ai_action_policy_revisions set reason = 'rewritten'$$,
  '42501', null, 'policy revisions are append-only');

select * from finish();
rollback;
