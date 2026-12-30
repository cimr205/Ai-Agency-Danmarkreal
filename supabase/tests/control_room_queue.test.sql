-- One owner inbox (20261231010000): what get_control_room_queue lists, what it
-- hides, and that one company never sees another's items.
begin;
select plan(36);

insert into public.companies(id, name) values
  ('c7000000-0000-0000-0000-0000000000a1', 'Queue tenant A'),
  ('c7000000-0000-0000-0000-0000000000b1', 'Queue tenant B');
insert into auth.users(id, email) values
  ('c7000000-0000-0000-0000-0000000000a2', 'queue-owner-a@test.local'),
  ('c7000000-0000-0000-0000-0000000000b2', 'queue-owner-b@test.local'),
  ('c7000000-0000-0000-0000-0000000000a3', 'queue-employee-free@test.local'),
  ('c7000000-0000-0000-0000-0000000000a4', 'queue-employee-nofinance@test.local');
update public.profiles set company_id = 'c7000000-0000-0000-0000-0000000000a1' where user_id = 'c7000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = 'c7000000-0000-0000-0000-0000000000b1' where user_id = 'c7000000-0000-0000-0000-0000000000b2';
update public.profiles set company_id = 'c7000000-0000-0000-0000-0000000000a1'
 where user_id in ('c7000000-0000-0000-0000-0000000000a3', 'c7000000-0000-0000-0000-0000000000a4');
delete from public.user_roles where user_id in ('c7000000-0000-0000-0000-0000000000a2', 'c7000000-0000-0000-0000-0000000000b2',
  'c7000000-0000-0000-0000-0000000000a3', 'c7000000-0000-0000-0000-0000000000a4');
insert into public.user_roles(user_id, role, company_id) values
  ('c7000000-0000-0000-0000-0000000000a2', 'owner', 'c7000000-0000-0000-0000-0000000000a1'),
  ('c7000000-0000-0000-0000-0000000000b2', 'owner', 'c7000000-0000-0000-0000-0000000000b1'),
  ('c7000000-0000-0000-0000-0000000000a3', 'manager', 'c7000000-0000-0000-0000-0000000000a1'),
  ('c7000000-0000-0000-0000-0000000000a4', 'manager', 'c7000000-0000-0000-0000-0000000000a1');
-- Finance is blocked for one manager, and (to no effect) for the owner.
insert into public.module_restrictions(company_id, user_id, module, created_by) values
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a4', 'finance', 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'finance', 'c7000000-0000-0000-0000-0000000000a2');

create or replace function pg_temp.act_as(_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(_user::text, ''), true),
         set_config('request.jwt.claims', json_build_object('sub', _user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, anon;

insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
  ('c7000000-0000-0000-0000-0000000000c1', 'c7000000-0000-0000-0000-0000000000a1', 'Kunde Et', 'q-c1@test.local', 'customer', 'customer', 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-0000000000c2', 'c7000000-0000-0000-0000-0000000000a1', 'Kunde To', 'q-c2@test.local', 'customer', 'customer', 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-0000000000c3', 'c7000000-0000-0000-0000-0000000000a1', 'Kunde Tre', 'q-c3@test.local', 'customer', 'customer', 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-0000000000c9', 'c7000000-0000-0000-0000-0000000000b1', 'Kunde B', 'q-c9@test.local', 'customer', 'customer', 'c7000000-0000-0000-0000-0000000000b2');

-- AI actions: one waiting alone, one covered by a sales-engine request, one done, one legacy 'proposed',
-- one 'pending' (the Operating Manager cannot decide it).
insert into public.autopilot_actions(id, company_id, user_id, action_id, action_type, category, headline, status, payload, risk_level) values
  ('c7000000-0000-0000-0000-00000000a001', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q-a1', 'email.send', 'email', 'Send follow-up', 'awaiting_approval', '{"secret":"x"}', 'medium'),
  ('c7000000-0000-0000-0000-00000000a002', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q-a2', 'quote.send', 'quote', 'Send quote', 'awaiting_approval', '{}', 'high'),
  ('c7000000-0000-0000-0000-00000000a003', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q-a3', 'email.send', 'email', 'Done already', 'executed', '{}', 'low'),
  ('c7000000-0000-0000-0000-00000000a004', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q-a4', 'task.create', 'task', 'Legacy proposal', 'proposed', '{}', 'low'),
  ('c7000000-0000-0000-0000-00000000a005', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q-a5', 'task.create', 'task', 'Pending elsewhere', 'pending', '{}', 'low'),
  ('c7000000-0000-0000-0000-00000000b001', 'c7000000-0000-0000-0000-0000000000b1', 'c7000000-0000-0000-0000-0000000000b2', 'q-b1', 'email.send', 'email', 'B action', 'awaiting_approval', '{}', 'medium');

-- Journeys: one dead-lettered with an open request, one blocked without, one blocked but lost.
insert into public.sales_journeys(id, company_id, customer_id, channel, stage, blocked_reason) values
  ('c7000000-0000-0000-0000-00000000e001', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'email', 'attempted', 'dead_letter'),
  ('c7000000-0000-0000-0000-00000000e002', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c2', 'email', 'responded', 'blocked'),
  ('c7000000-0000-0000-0000-00000000e003', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c3', 'email', 'lost', 'blocked');

insert into public.control_room_requests(id, company_id, journey_id, autopilot_action_id, kind, title, why, amount, currency, dedupe_key, status) values
  ('c7000000-0000-0000-0000-00000000f001', 'c7000000-0000-0000-0000-0000000000a1', null, 'c7000000-0000-0000-0000-00000000a002', 'permission', 'Send quote to Kunde', 'why', 5000, 'EUR', 'q-req-1', 'open'),
  ('c7000000-0000-0000-0000-00000000f002', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-00000000e001', null, 'dead_letter', 'Handlingen fejlede', 'why', null, null, 'q-req-2', 'open'),
  ('c7000000-0000-0000-0000-00000000f003', 'c7000000-0000-0000-0000-0000000000a1', null, null, 'escalation', 'Already decided', 'why', null, null, 'q-req-3', 'rejected');

insert into public.growth_approval_requests(id, company_id, agent_id, action, level, payload, payload_hash, summary, status, expires_at) values
  ('c7000000-0000-0000-0000-00000000d001', 'c7000000-0000-0000-0000-0000000000a1', 'seo-agent', 'seo.publish', 2, '{"x":1}', repeat('a', 64), 'Publish page', 'pending', now() + interval '1 day'),
  ('c7000000-0000-0000-0000-00000000d002', 'c7000000-0000-0000-0000-0000000000a1', 'seo-agent', 'seo.publish', 2, '{"x":2}', repeat('b', 64), 'Expired page', 'pending', now() - interval '1 minute'),
  ('c7000000-0000-0000-0000-00000000d003', 'c7000000-0000-0000-0000-0000000000a1', 'seo-agent', 'seo.publish', 2, '{"x":3}', repeat('c', 64), 'Approved page', 'approved', now() + interval '1 day');

-- Invoices around the due-date boundary (Danish calendar).
insert into public.invoices(id, company_id, customer_id, invoice_number, amount, currency, status, due_date, created_by) values
  ('c7000000-0000-0000-0000-000000001001', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'Q-PART', 1000, 'DKK', 'sent', (now() at time zone 'Europe/Copenhagen')::date - 40, 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-000000001002', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'Q-TODAY', 70, 'DKK', 'sent', (now() at time zone 'Europe/Copenhagen')::date, 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-000000001003', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'Q-YDAY', 50, 'EUR', 'sent', (now() at time zone 'Europe/Copenhagen')::date - 1, 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-000000001004', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'Q-DRAFT', 80, 'DKK', 'draft', (now() at time zone 'Europe/Copenhagen')::date - 9, 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-000000001005', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000c1', 'Q-FULL', 200, 'DKK', 'sent', (now() at time zone 'Europe/Copenhagen')::date - 9, 'c7000000-0000-0000-0000-0000000000a2'),
  ('c7000000-0000-0000-0000-000000001009', 'c7000000-0000-0000-0000-0000000000b1', 'c7000000-0000-0000-0000-0000000000c9', 'Q-B', 300, 'DKK', 'sent', (now() at time zone 'Europe/Copenhagen')::date - 3, 'c7000000-0000-0000-0000-0000000000b2');
insert into public.payments(company_id, invoice_id, amount, status, payment_method, created_by, idempotency_key, reversed_at) values
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000001001', 400, 'completed', 'manual', 'c7000000-0000-0000-0000-0000000000a2', 'q-p1', null),
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000001001', 300, 'completed', 'manual', 'c7000000-0000-0000-0000-0000000000a2', 'q-p2', now()),
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000001001', 100, 'pending', 'manual', 'c7000000-0000-0000-0000-0000000000a2', 'q-p3', null),
  ('c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000001005', 200, 'completed', 'manual', 'c7000000-0000-0000-0000-0000000000a2', 'q-p4', null);

-- Workflow steps: one needing attention on a dead-lettered run, one on a cancelled run.
insert into public.workflows(id, company_id, created_by, trigger_event, action_type, description) values
  ('c7000000-0000-0000-0000-000000002001', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-0000000000a2', 'q.unused', 'test', 'queue');
insert into public.workflow_runs(id, company_id, workflow_id, workflow_version, event_id, correlation_id, status) values
  ('c7000000-0000-0000-0000-000000002002', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000002001', 1,
    public.emit_workspace_event('c7000000-0000-0000-0000-0000000000a1', 'q.event', 'test'), gen_random_uuid(), 'dead_letter'),
  ('c7000000-0000-0000-0000-000000002003', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000002001', 1,
    public.emit_workspace_event('c7000000-0000-0000-0000-0000000000a1', 'q.event2', 'test'), gen_random_uuid(), 'cancelled');
insert into public.workflow_step_runs(id, company_id, workflow_run_id, step_index, step_type, idempotency_key, status) values
  ('c7000000-0000-0000-0000-000000002004', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000002002', 0, 'send_email', 'q-step-1', 'needs_attention'),
  ('c7000000-0000-0000-0000-000000002005', 'c7000000-0000-0000-0000-0000000000a1', 'c7000000-0000-0000-0000-000000002003', 0, 'send_email', 'q-step-2', 'dead_letter');

-- ── grants ────────────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.get_control_room_queue(integer, integer)', 'execute'), 'anon cannot call the queue');
select ok(has_function_privilege('authenticated', 'public.get_control_room_queue(integer, integer)', 'execute'), 'signed-in users can');
select is((select prosecdef from pg_proc where oid = 'public.get_control_room_queue(integer, integer)'::regprocedure), false,
  'the queue runs as the caller, under RLS');

-- ── owner A ───────────────────────────────────────────────────────────────
select pg_temp.act_as('c7000000-0000-0000-0000-0000000000a2');
set local role authenticated;
create temporary table qa on commit drop as select * from public.get_control_room_queue(200, 0);

select is((select count(*)::int from qa), 9, 'A sees nine items');
select is((select string_agg(kind || '=' || n, ',' order by kind) from (select kind, count(*) n from qa group by kind) k),
  'ai_action=2,blocked_journey=1,growth_approval=1,overdue_invoice=2,sales_request=2,workflow_failure=1', 'counts per kind');
select ok((select bool_and(total_count = 9) from qa), 'every row carries the total');

select ok(not exists (select 1 from qa where kind = 'ai_action' and source_id = 'c7000000-0000-0000-0000-00000000a002'),
  'an action covered by a request is not listed twice');
select is((select action_id from qa where source_id = 'c7000000-0000-0000-0000-00000000f001'), 'c7000000-0000-0000-0000-00000000a002'::uuid,
  'the request carries the action it decides');
select ok(exists (select 1 from qa where kind = 'ai_action' and source_id = 'c7000000-0000-0000-0000-00000000a004'), 'legacy proposed actions still show');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000a003'), 'executed actions do not');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000a005'), 'pending actions, which the Operating Manager cannot decide, do not');
select is((select href from qa where source_id = 'c7000000-0000-0000-0000-00000000a001'),
  'workspace/operating-manager?action=c7000000-0000-0000-0000-00000000a001', 'an AI action links to itself by id');
select ok((select bool_and(kind_count = (select count(*) from qa q2 where q2.kind = qa.kind)) from qa), 'every row carries its kind''s count');
select ok(exists (select 1 from qa where kind = 'overdue_invoice'), 'an owner with a finance restriction row still sees finance (owners are not restricted)');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000f003'), 'decided requests do not');

select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000e001'),
  'a dead-lettered journey is shown as its open request only');
select ok(exists (select 1 from qa where kind = 'blocked_journey' and source_id = 'c7000000-0000-0000-0000-00000000e002' and title = 'Kunde To'),
  'a blocked journey without a request shows');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000e003'), 'a lost journey does not');

select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000d002'), 'an expired growth approval is left out');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-00000000d003'), 'a decided growth approval is left out');

select is((select amount || ' ' || currency || ' ' || severity from qa where source_id = 'c7000000-0000-0000-0000-000000001001'), '600.00 DKK high',
  'a part-paid invoice shows what is still owed (reversed and pending payments do not count)');
select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-000000001002'), 'due today is not overdue yet');
select is((select amount || ' ' || currency from qa where source_id = 'c7000000-0000-0000-0000-000000001003'), '50.00 EUR',
  'due yesterday is overdue, in its own currency');
select ok(not exists (select 1 from qa where source_id in ('c7000000-0000-0000-0000-000000001004', 'c7000000-0000-0000-0000-000000001005')),
  'drafts and fully paid invoices are not overdue');

select ok(not exists (select 1 from qa where source_id = 'c7000000-0000-0000-0000-000000002005'), 'a step of a cancelled run is not listed');
select ok(not exists (select 1 from qa where source_id in ('c7000000-0000-0000-0000-00000000b001', 'c7000000-0000-0000-0000-000000001009')),
  'nothing from company B');

select is((select count(*)::int || '/' || max(total_count) from public.get_control_room_queue(2, 8)), '1/9', 'paging keeps the total');
select is((select kind || '=' || kind_count from public.get_control_room_queue(1, 8)),
  (select kind || '=' || count(*) over (partition by kind) from qa order by case severity when 'high' then 0 when 'medium' then 1 else 2 end, created_at desc, source_id offset 8 limit 1),
  'a one-row page still has the full count of its kind');

-- ── managers of A: one free, one without finance ──────────────────────────
select pg_temp.act_as('c7000000-0000-0000-0000-0000000000a3');
create temporary table qm on commit drop as select * from public.get_control_room_queue(200, 0);
select ok(exists (select 1 from qm where kind = 'overdue_invoice'), 'a manager without restrictions sees overdue invoices');
select pg_temp.act_as('c7000000-0000-0000-0000-0000000000a4');
create temporary table qf on commit drop as select * from public.get_control_room_queue(200, 0);
select ok(not exists (select 1 from qf where kind = 'overdue_invoice'), 'a manager with Finance blocked gets no finance rows');
select is((select count(*)::int from qf), (select count(*)::int from qm where kind <> 'overdue_invoice'), 'and everything else as before');
select ok((select bool_and(total_count = (select count(*) from qf)) from qf), 'the total leaves the blocked rows out');
select ok(not exists (select 1 from qf where kind_count <> (select count(*) from qf q2 where q2.kind = qf.kind)), 'so do the per-kind counts');

-- ── owner B ───────────────────────────────────────────────────────────────
select pg_temp.act_as('c7000000-0000-0000-0000-0000000000b2');
select is((select string_agg(source_id::text, ',' order by source_id) from public.get_control_room_queue()),
  'c7000000-0000-0000-0000-000000001009,c7000000-0000-0000-0000-00000000b001', 'B sees only its own two items');

-- ── no session ────────────────────────────────────────────────────────────
select pg_temp.act_as(null);
select is((select count(*)::int from public.get_control_room_queue()), 0, 'a caller without a workspace sees nothing');
reset role;
set local role anon;
select throws_ok('select * from public.get_control_room_queue()', '42501', null, 'anon is refused');
reset role;

select * from finish();
rollback;
