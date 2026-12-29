-- Audit fixes: unpriced AI calls count against the budget, a playbook
-- experiment is decided once, one e-mail address leads to one customer, a
-- human answer and a new web form stop the engine, an unsynced calendar offers
-- no times, one holder per background lease, and log redaction is guarded.
begin;
select plan(17);

insert into public.companies(id, name) values ('9a000000-0000-0000-0000-0000000000a1', 'Audit tenant');
insert into auth.users(id, email) values ('9a000000-0000-0000-0000-0000000000a2', 'audit-owner@test.local');
update public.profiles set company_id = '9a000000-0000-0000-0000-0000000000a1' where user_id = '9a000000-0000-0000-0000-0000000000a2';
insert into public.email_accounts(id, user_id, company_id, email_address, access_token) values
  ('9a000000-0000-0000-0000-0000000000e1', '9a000000-0000-0000-0000-0000000000a2', '9a000000-0000-0000-0000-0000000000a1', 'info@firma.test', 'synthetic');

select set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true),
       set_config('request.jwt.claim.role', 'service_role', true);

-- AI-3
insert into public.ai_budgets(company_id, monthly_limit_dkk) values ('9a000000-0000-0000-0000-0000000000a1', 10);
select public.record_ai_usage(jsonb_build_object('company_id', '9a000000-0000-0000-0000-0000000000a1', 'agent', 'ai-closer', 'model', 'm',
  'channel', 'email', 'input_tokens', 400000, 'output_tokens', 10000));
select is((public.ai_budget_status('9a000000-0000-0000-0000-0000000000a1') ->> 'allowed')::boolean, false,
  'a call without a price is estimated and can use up the budget');

-- ARCH-4: the same address on an old record and on the one we are selling to.
insert into public.customers(id, company_id, name, email, record_type, status, created_at) values
  ('9a000000-0000-0000-0000-0000000000c1', '9a000000-0000-0000-0000-0000000000a1', 'Old', 'kunde@firma.test', 'lead', 'new', now() - interval '2 days'),
  ('9a000000-0000-0000-0000-0000000000c2', '9a000000-0000-0000-0000-0000000000a1', 'Current', 'Kunde@firma.test', 'lead', 'new', now() - interval '3 days');
insert into public.sales_journeys(company_id, customer_id, channel, stage) values ('9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000c2', 'email', 'attempted')
  on conflict (company_id, customer_id) do nothing;
update public.sales_journeys set last_outbound_at = now() - interval '1 day', next_action = 'closer.reply'
 where customer_id = '9a000000-0000-0000-0000-0000000000c2';
insert into public.emails(email_account_id, company_id, user_id, gmail_id, thread_id, from_address, direction, received_at) values
  ('9a000000-0000-0000-0000-0000000000e1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2',
   'in-1', 't-1', 'kunde@firma.test', 'inbound', now() - interval '5 minutes');
select is((select customer_id from public.emails where gmail_id = 'in-1'), '9a000000-0000-0000-0000-0000000000c2'::uuid,
  'a duplicate address resolves to the record with the sales dialogue');
update public.sales_journeys set next_action = 'closer.reply' where customer_id = '9a000000-0000-0000-0000-0000000000c2';

-- A reply written by a person in the app carries only contact_id.
insert into public.emails(email_account_id, company_id, user_id, gmail_id, thread_id, from_address, to_addresses, contact_id, direction, received_at) values
  ('9a000000-0000-0000-0000-0000000000e1', '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2',
   'out-1', 't-1', 'info@firma.test', '["Kunde <kunde@firma.test>"]', '9a000000-0000-0000-0000-0000000000c2', 'outbound', now());
select is((select customer_id from public.emails where gmail_id = 'out-1'), '9a000000-0000-0000-0000-0000000000c2'::uuid,
  'the human reply is visible on the customer');
select is((select next_action from public.sales_journeys where customer_id = '9a000000-0000-0000-0000-0000000000c2'), null,
  'the closer does not answer a message a person already answered');

-- ARCH-5
update public.sales_journeys set next_action = 'outreach.follow_up', created_at = now() - interval '1 hour'
 where customer_id = '9a000000-0000-0000-0000-0000000000c2';
insert into public.inbound_forms(id, company_id, name, public_key, allowed_origins, consent_version, consent_text, created_by)
values ('9a000000-0000-0000-0000-0000000000f1', '9a000000-0000-0000-0000-0000000000a1', 'Kontakt', 'frm_auditauditauditauditaudit0000',
  array['https://firma.test'], 'v1', 'Vi kontakter dig om din henvendelse.', '9a000000-0000-0000-0000-0000000000a2');
select public.ingest_web_form_submission('frm_auditauditauditauditaudit0000', 'https://firma.test', 'ip', 'audit-sub-0001',
  '{"name":"Kunde","email":"kunde@firma.test","message":"Hej igen"}', '{"contact":true}', null, 5000);
select is((select count(*)::int from public.sales_journeys where company_id = '9a000000-0000-0000-0000-0000000000a1'
            and next_action = 'outreach.follow_up'), 0, 'a new form from a known person stops the pending follow-up');

-- INT-4
insert into public.booking_settings(company_id, provider, min_notice_hours) values ('9a000000-0000-0000-0000-0000000000a1', 'google', 0);
select is((select count(*)::int from public.meeting_slots('9a000000-0000-0000-0000-0000000000a1', now(), now() + interval '10 days')), 0,
  'a calendar that was never read offers no times');
select public.save_calendar_busy('9a000000-0000-0000-0000-0000000000a1', now(), now() + interval '30 days', '[]');
select ok((select count(*) from public.meeting_slots('9a000000-0000-0000-0000-0000000000a1', now(), now() + interval '10 days')) > 0,
  'a freshly read calendar does');
update public.booking_settings set calendar_synced_at = now() - interval '3 hours' where company_id = '9a000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.meeting_slots('9a000000-0000-0000-0000-0000000000a1', now(), now() + interval '10 days')), 0,
  'a stale calendar offers no times');

-- ARCH-7
select is(public.claim_background_lease('audit-loop', 'worker-1', 60), true, 'the first worker gets the lease');
select is(public.claim_background_lease('audit-loop', 'worker-2', 60), false, 'the second does not');

-- SRE-11
insert into public.provider_webhook_receipts(provider, external_event_id, company_id, status, payload, received_at) values
  ('meta', 'audit-old', '9a000000-0000-0000-0000-0000000000a1', 'processed', '{"a":1}', now() - interval '400 days'),
  ('stripe', 'audit-old', '9a000000-0000-0000-0000-0000000000a1', 'processed', '{"a":1}', now() - interval '400 days');
select throws_ok($$ select public.redact_operational_log_payloads(30) $$, '22023', null, 'a period under 90 days is refused');
select public.redact_operational_log_payloads(365);
select is((select payload from public.provider_webhook_receipts where external_event_id = 'audit-old' and provider = 'meta'), '{"a":1}'::jsonb,
  'the default is a dry run');
select public.redact_operational_log_payloads(365, false);
select is((select string_agg(provider || ':' || payload::text, ' ' order by provider) from public.provider_webhook_receipts
            where external_event_id = 'audit-old'), 'meta:{} stripe:{"a": 1}', 'old payloads are blanked, Stripe evidence stays');
select ok(not has_function_privilege('authenticated', 'public.redact_operational_log_payloads(integer,boolean,integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.claim_background_lease(text,text,integer)', 'execute'),
  'users can neither redact logs nor take leases');

-- AI-4: an experiment with no difference is closed at its one planned look.
create temporary table e as select public.propose_strategy_change('9a000000-0000-0000-0000-0000000000a1', 'sales.playbook',
  '{"opener":"value"}', 'No difference', 'reply_rate', null, 5, 30) as r;
insert into public.customers(company_id, name, email, record_type, status, acquisition_source)
select '9a000000-0000-0000-0000-0000000000a1', 'Lead ' || g, 'peek' || g || '@firma.test', 'lead', 'new', 'research'
  from generate_series(1, 40) g;
select public.journey_apply(id, 'attempted', 'outreach.sent', 'ai', '{}') from public.sales_journeys
 where company_id = '9a000000-0000-0000-0000-0000000000a1' and strategy_arm is not null;
select is(public.evaluate_strategy_experiment((select (r ->> 'experiment_id')::uuid from e)) ->> 'status', 'inconclusive',
  'no second look once both arms reached the sample');
select is((select count(*)::int from public.sales_journeys where company_id = '9a000000-0000-0000-0000-0000000000a1'
            and strategy_arm = 'candidate' and strategy_version <> 1), 0, 'running journeys leave the withdrawn version');
select ok((select count(*) from public.sales_journeys where company_id = '9a000000-0000-0000-0000-0000000000a1'
            and strategy_origin_version = 2) > 0, 'their results stay attributed to it');

select * from finish();
rollback;
