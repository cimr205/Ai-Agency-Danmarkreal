-- Who the background queues work for, and how they end (20261230010100, 20261230010200).
begin;
select plan(16);

insert into public.companies(id, name) values
  ('91000000-0000-0000-0000-0000000000a1', 'Paying'), ('91000000-0000-0000-0000-0000000000b1', 'Not paying');
insert into auth.users(id, email) values
  ('91000000-0000-0000-0000-0000000000a2', 'bw-a@test.local'), ('91000000-0000-0000-0000-0000000000b2', 'bw-b@test.local');
update public.profiles set company_id = '91000000-0000-0000-0000-0000000000a1' where user_id = '91000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '91000000-0000-0000-0000-0000000000b1' where user_id = '91000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('91000000-0000-0000-0000-0000000000a2', '91000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('91000000-0000-0000-0000-0000000000a2', 'owner', '91000000-0000-0000-0000-0000000000a1');
select set_config('request.jwt.claim.role', 'service_role', true);
update public.companies set subscription_status = 'active' where id = '91000000-0000-0000-0000-0000000000a1';

insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
  ('91000000-0000-0000-0000-0000000000c1', '91000000-0000-0000-0000-0000000000a1', 'A', 'bw-ca@test.local', 'customer', 'customer', '91000000-0000-0000-0000-0000000000a2'),
  ('91000000-0000-0000-0000-0000000000c2', '91000000-0000-0000-0000-0000000000b1', 'B', 'bw-cb@test.local', 'customer', 'customer', '91000000-0000-0000-0000-0000000000b2');
select public.journey_for_customer('91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000c1', 'crm', 'accepted');
select public.journey_for_customer('91000000-0000-0000-0000-0000000000b1', '91000000-0000-0000-0000-0000000000c2', 'crm', 'accepted');
update public.sales_journeys set next_action = 'invoice.create', next_action_at = now() - interval '1 minute', blocked_reason = null, lease_owner = null, lease_until = null
 where company_id in ('91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000b1');

create temporary table c as select public.claim_due_journeys('bw-worker', 200, 200) as r;
select ok(exists (select 1 from c, jsonb_array_elements(c.r) e where e #>> '{journey,company_id}' = '91000000-0000-0000-0000-0000000000a1'),
  'a paying company''s journey is claimed');
select ok(not exists (select 1 from c, jsonb_array_elements(c.r) e where e #>> '{journey,company_id}' = '91000000-0000-0000-0000-0000000000b1'),
  'a company without access is left alone');

-- The worker dies five times.
update public.sales_journeys set attempts = 5, lease_until = now() - interval '1 second'
 where company_id = '91000000-0000-0000-0000-0000000000a1';
select public.claim_due_journeys('bw-worker-2', 200, 200);
select is((select blocked_reason from public.sales_journeys where company_id = '91000000-0000-0000-0000-0000000000a1'),
  'dead_letter', 'a journey that keeps killing its worker is parked');
select is((select count(*)::int from public.control_room_requests where company_id = '91000000-0000-0000-0000-0000000000a1' and kind = 'dead_letter'),
  1, 'the owner is told once');

-- A workflow step that dies on its last attempt.
insert into public.workflows(id, company_id, created_by, trigger_event, action_type, description)
  values ('91000000-0000-0000-0000-0000000000d1', '91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000a2', 'test.event', 'test', 'bw');
insert into public.workflow_runs(id, company_id, workflow_id, workflow_version, event_id, correlation_id, status)
  values ('91000000-0000-0000-0000-0000000000d2', '91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000d1', 1,
    public.emit_workspace_event('91000000-0000-0000-0000-0000000000a1', 'bw.event', 'test'), gen_random_uuid(), 'running');
insert into public.workflow_step_runs(id, company_id, workflow_run_id, step_index, step_type, idempotency_key, status, attempt_count, max_attempts, locked_by, lease_expires_at)
  values ('91000000-0000-0000-0000-0000000000d3', '91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000d2', 0, 'send', 'bw-step', 'running', 5, 5, 'dead-worker', now() - interval '1 minute');
select public.claim_workflow_steps('bw-worker', 1, 60);
select is((select status from public.workflow_step_runs where id = '91000000-0000-0000-0000-0000000000d3'), 'needs_attention',
  'a step that died on its last attempt does not stay running');

-- The evaluation leaves the mission order alone.
select ok(position('where status = ''active'';' in pg_get_functiondef('public.evaluate_growth_missions(timestamptz)'::regprocedure)) = 0,
  'evaluation no longer stamps every mission');

-- MCP tokens follow membership and access.
insert into public.mcp_tokens(company_id, user_id, name, token_hash, token_prefix) values
  ('91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000a2', 't', encode(extensions.digest('mcp_bw', 'sha256'), 'hex'), 'mcp_bw');
select is((select count(*)::int from public.resolve_mcp_token('mcp_bw')), 1, 'a member of a paying company is let in');
update public.companies set subscription_status = 'canceled' where id = '91000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.resolve_mcp_token('mcp_bw')), 0, 'not behind the paywall');
update public.companies set subscription_status = 'active' where id = '91000000-0000-0000-0000-0000000000a1';
update public.profiles set company_id = '91000000-0000-0000-0000-0000000000b1' where user_id = '91000000-0000-0000-0000-0000000000a2';
select is((select count(*)::int from public.resolve_mcp_token('mcp_bw')), 0, 'not after leaving the company');

-- Access-code attempts and caps.
select isnt(public.claim_access_code_attempt('91000000-0000-0000-0000-0000000000a2', '91000000-0000-0000-0000-0000000000a1', 2), null, 'first attempt');
select isnt(public.claim_access_code_attempt('91000000-0000-0000-0000-0000000000a2', '91000000-0000-0000-0000-0000000000a1', 2), null, 'second attempt');
select is(public.claim_access_code_attempt('91000000-0000-0000-0000-0000000000a2', '91000000-0000-0000-0000-0000000000a1', 2), null, 'the limit holds');
select ok(public.record_access_code_redemption('91000000-0000-0000-0000-0000000000a1', '91000000-0000-0000-0000-0000000000a2', 'bwfinger', 1), 'within the cap');
select ok(not public.record_access_code_redemption('91000000-0000-0000-0000-0000000000b1', '91000000-0000-0000-0000-0000000000b2', 'bwfinger', 1), 'over the cap');

select has_index('public', 'payments', 'payments_invoice_id_idx', 'payments are indexed by invoice');
select has_index('public', 'email_delivery_jobs', 'email_delivery_jobs_campaign_status_idx', 'delivery jobs are indexed by campaign');

select * from finish();
rollback;
