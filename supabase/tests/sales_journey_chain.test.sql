-- The whole revenue path in the database, driven by the same records the
-- product writes: inbound lead → needs → meeting → quote → negotiation within
-- policy → acceptance → invoice → payment. Plus the Control Room loop, fair
-- claiming across tenants and tenant isolation.
begin;
select plan(41);

insert into public.companies(id, name) values
  ('8e000000-0000-0000-0000-0000000000a1', 'Journey tenant A'),
  ('8e000000-0000-0000-0000-0000000000b1', 'Journey tenant B');
-- The engine only works for companies with access. Billing fields are server-owned.
do $$ begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.companies set trial_ends_at = now() + interval '30 days'
   where id in ('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000b1');
  perform set_config('request.jwt.claim.role', '', true);
end $$;
insert into auth.users(id, email) values
  ('8e000000-0000-0000-0000-0000000000a2', 'journey-owner-a@test.local'),
  ('8e000000-0000-0000-0000-0000000000b2', 'journey-owner-b@test.local');
update public.profiles set company_id = '8e000000-0000-0000-0000-0000000000a1' where user_id = '8e000000-0000-0000-0000-0000000000a2';
update public.profiles set company_id = '8e000000-0000-0000-0000-0000000000b1' where user_id = '8e000000-0000-0000-0000-0000000000b2';
delete from public.user_roles where user_id in ('8e000000-0000-0000-0000-0000000000a2', '8e000000-0000-0000-0000-0000000000b2');
insert into public.user_roles(user_id, role, company_id) values
  ('8e000000-0000-0000-0000-0000000000a2', 'owner', '8e000000-0000-0000-0000-0000000000a1'),
  ('8e000000-0000-0000-0000-0000000000b2', 'owner', '8e000000-0000-0000-0000-0000000000b1');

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
create or replace function pg_temp.h(_t text) returns text language sql as $$ select encode(extensions.digest(_t, 'sha256'), 'hex') $$;
create or replace function pg_temp.deliver(_quote uuid) returns void language plpgsql as $$
declare v_id uuid;
begin
  insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
    execution_function, execution_payload, payload, connector)
  values ('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000a2', gen_random_uuid()::text, gen_random_uuid()::text,
    'email.send', 'email', 'Quote', 'executing', 'email.send', jsonb_build_object('key', 'quote.send.' || _quote, 'quote_id', _quote), '{}', 'journey')
  returning id into v_id;
  perform public.journey_finish_action(v_id, true, '{}', null);
end $$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role;
grant execute on function pg_temp.act_as_service() to authenticated, service_role;
grant execute on function pg_temp.h(text) to authenticated, service_role;

-- Owner A: an approved offer that needs a site visit, and a bounded quote permission.
select pg_temp.act_as('8e000000-0000-0000-0000-0000000000a2');
set local role authenticated;
insert into public.tenant_offers(id, company_id, name, description, status, unit_price, min_unit_price, price_unit, requires_meeting, required_needs)
values ('8e000000-0000-0000-0000-0000000000f1', '8e000000-0000-0000-0000-0000000000a1', 'Badeværelse', 'Renovering af badeværelse',
        'approved', 100000, 88000, 'stk', true, '{location,timing}');
select public.grant_ai_action_policy('quote.create', 'Tilbud på badeværelser', array['8e000000-0000-0000-0000-0000000000f1'], null, null, 10, 10);

reset role;
select pg_temp.act_as_service();
set local role service_role;

-- 1. Inbound lead opens a journey in dialogue.
insert into public.customers(id, company_id, name, email, record_type, status, acquisition_source)
values ('8e000000-0000-0000-0000-0000000000c1', '8e000000-0000-0000-0000-0000000000a1', 'Mette Kunde', 'mette@kunde.test', 'lead', 'new', 'website_form');
create temporary table j as select id from public.sales_journeys where customer_id = '8e000000-0000-0000-0000-0000000000c1';
grant select on j to service_role, authenticated;
select is((select stage from public.sales_journeys where id = (select id from j)), 'responded', 'an inbound lead starts in dialogue');
select is((select next_action from public.sales_journeys where id = (select id from j)), 'closer.reply', 'the closer answers first');
select is((select count(*)::int from public.sales_journeys where customer_id = '8e000000-0000-0000-0000-0000000000c1'), 1,
  'one journey per lead');

-- 2. Needs come in over two messages; the offer needs a visit, so booking is next.
select is(public.record_journey_needs((select id from j), '{"location":"Aarhus"}', 'email:1', '8e000000-0000-0000-0000-0000000000f1') -> 'missing',
  '["timing"]'::jsonb, 'missing needs are known exactly');
select public.record_journey_needs((select id from j), '{"timing":"februar"}', 'email:2');
select is((select stage from public.sales_journeys where id = (select id from j)), 'needs_known', 'all required needs known');
select is((select next_action from public.sales_journeys where id = (select id from j)), 'booking.propose', 'a site visit comes before a quote');

-- 3. Booking: real slots, no double booking, reschedule, held meeting.
create temporary table slots as select * from public.meeting_slots('8e000000-0000-0000-0000-0000000000a1', now(), now() + interval '10 days', 5);
grant select on slots to service_role;
select ok((select count(*) from slots) >= 2, 'free slots exist inside working hours');
create temporary table b1 as select public.book_meeting('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000c1',
  (select min(starts_at) from slots), 'Besigtigelse', 'book-1') as r;
grant select on b1 to service_role;
select is((select (r ->> 'booked')::boolean from b1), true, 'the first booking succeeds');
select is((select stage from public.sales_journeys where id = (select id from j)), 'meeting_booked', 'the journey records the meeting');
insert into public.customers(id, company_id, name, email, record_type, status, acquisition_source)
values ('8e000000-0000-0000-0000-0000000000c2', '8e000000-0000-0000-0000-0000000000a1', 'Anden Kunde', 'anden@kunde.test', 'lead', 'new', 'website_form');
select is(public.book_meeting('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000c2',
  (select min(starts_at) from slots), 'Besigtigelse', 'book-2') ->> 'reason', 'slot_unavailable', 'the same slot cannot be booked twice');
select is(public.book_meeting('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000c1',
  (select min(starts_at) from slots), 'Besigtigelse', 'book-1') ->> 'replay', 'true', 'a repeated booking request is a replay');
create temporary table b2 as select public.reschedule_meeting((select (r ->> 'meeting_id')::uuid from b1),
  (select max(starts_at) from slots), 'move-1') as r;
grant select on b2 to service_role;
select is((select status from public.meetings where id = (select (r ->> 'meeting_id')::uuid from b1)), 'cancelled', 'the old time is released');
select is((select (r ->> 'booked')::boolean from b2), true, 'the new time is booked');
select public.complete_meeting((select (r ->> 'meeting_id')::uuid from b2), 'held', 'Målt op');
select is((select stage from public.sales_journeys where id = (select id from j)), 'opportunity', 'a held meeting is an opportunity');

-- 4. Quote from the approved offer, sent with an acceptance link.
create temporary table q1 as select public.ai_create_quote('8e000000-0000-0000-0000-0000000000a1', '8e000000-0000-0000-0000-0000000000a2',
  '8e000000-0000-0000-0000-0000000000f1', 1, 0, '8e000000-0000-0000-0000-0000000000c1') as r;
grant select on q1 to service_role;
select is((select stage from public.sales_journeys where id = (select id from j)), 'quote_draft', 'a draft quote is recorded');
select public.ai_send_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from q1), pg_temp.h('tok-1'),
  '8e000000-0000-0000-0000-0000000000a2');
select is((select stage from public.sales_journeys where id = (select id from j)), 'quote_draft', 'the journey waits for the quote mail');
reset role;
select pg_temp.deliver((select (r ->> 'quote_id')::uuid from q1));
set local role service_role;
select is((select stage from public.sales_journeys where id = (select id from j)), 'quote_sent', 'the quote is sent');

-- 5. Negotiation: 15 % asked, 10 % allowed by the owner → counter at 10 %.
create temporary table n1 as select public.negotiate_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from q1),
  15, '8e000000-0000-0000-0000-0000000000a2') as r;
grant select on n1 to service_role;
select is((select r ->> 'outcome' from n1), 'counter', 'an ask above the permission gets the best allowed counter');
select is((select (r ->> 'discount_pct')::numeric from n1), 10::numeric, 'the counter is exactly the permitted discount');
select is((select (r ->> 'total')::numeric from n1), 112500::numeric, 'the total is computed by the server (90000 + 25 % VAT)');
select is((select stage from public.sales_journeys where id = (select id from j)), 'negotiating', 'the journey is negotiating');
select is((select next_action from public.sales_journeys where id = (select id from j)), 'quote.send', 'the revised quote has to be sent');
select is(public.negotiate_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from n1), 20,
  '8e000000-0000-0000-0000-0000000000a2') ->> 'outcome', 'at_limit', 'nothing beyond the limit is offered');
select is(public.accept_quote_by_token(pg_temp.h('tok-1'), 'Mette Kunde', null, null) ->> 'status', 'replaced',
  'the old link cannot accept the replaced quote');

-- 6. Acceptance of exactly the sent version, then invoice and payment.
select public.ai_send_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from n1), pg_temp.h('tok-2'),
  '8e000000-0000-0000-0000-0000000000a2');
reset role;
select pg_temp.deliver((select (r ->> 'quote_id')::uuid from n1));
set local role service_role;
select throws_ok($$select public.ai_invoice_from_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from n1),
  '8e000000-0000-0000-0000-0000000000a2')$$, '55000', null, 'no invoice before a documented acceptance');
select is(public.accept_quote_by_token(pg_temp.h('tok-2'), 'Mette Kunde', null, null) ->> 'status', 'accepted', 'the customer accepts');
select is((select stage from public.sales_journeys where id = (select id from j)), 'accepted', 'the journey is accepted');
create temporary table inv as select public.ai_invoice_from_quote('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'quote_id')::uuid from n1),
  '8e000000-0000-0000-0000-0000000000a2') as r;
grant select on inv to service_role;
select public.mark_invoice_payment_requested('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv), 'simulated', 'cs_test_1');
select is((select stage from public.sales_journeys where id = (select id from j)), 'payment_pending', 'a payment link is not payment');
select public.register_invoice_payment_service('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv),
  112500, 'card', now(), 'pi_test_1', 'pi_test_1');
select is(public.register_invoice_payment_service('8e000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv),
  112500, 'card', now(), 'pi_test_1', 'pi_test_1') ->> 'idempotent_replay', 'true', 'a duplicate payment webhook changes nothing');
select is((select stage from public.sales_journeys where id = (select id from j)), 'paid', 'paid only after a completed payment');
select is((select count(*)::int from public.sales_journey_steps where journey_id = (select id from j)), 11,
  'every transition is logged once');

-- 7. Control Room: no permission → concrete request; approve once → goes; same action not asked again.
create temporary table g1 as select public.journey_gate_action((select id from j), 'email.send',
  '{"to":"mette@kunde.test","subject":"Tak","body":"Tak for handlen"}', 'Tak efter betaling',
  '{"title":"Send tak til Mette","why":"Ordren er betalt","recipient":"mette@kunde.test"}') as r;
grant select on g1 to service_role, authenticated;
select is((select (r ->> 'awaiting_owner')::boolean from g1), true, 'without a policy the action waits for the owner');
reset role;
select pg_temp.act_as('8e000000-0000-0000-0000-0000000000b2');
set local role authenticated;
select throws_ok($$select public.decide_control_room_request((select (r ->> 'request_id')::uuid from g1), 'approved_once')$$,
  'P0002', null, 'another tenant cannot decide the request');
select is((select count(*)::int from public.sales_journeys), 0, 'another tenant sees no journeys');
reset role;
select pg_temp.act_as('8e000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select public.decide_control_room_request((select (r ->> 'request_id')::uuid from g1), 'approved_once');
reset role;
select pg_temp.act_as_service();
set local role service_role;
create temporary table g2 as select public.journey_gate_action((select id from j), 'email.send',
  '{"to":"mette@kunde.test","subject":"Tak","body":"Tak for handlen"}', 'Tak efter betaling') as r;
grant select on g2 to service_role;
select is((select r ->> 'by' from g2), 'owner', 'the approved action goes once');
select public.journey_finish_action((select (r ->> 'action_id')::uuid from g2), true, '{"provider_message_id":"m1"}');
select is(public.journey_gate_action((select id from j), 'email.send',
  '{"to":"mette@kunde.test","subject":"Tak","body":"Tak for handlen"}', 'Tak efter betaling') ->> 'replay', 'true',
  'the same action is not executed or asked again');

-- 7b. Owner correction: a missing fact becomes confirmed knowledge, and the journey resumes.
create temporary table cr as select public.open_control_room_request('8e000000-0000-0000-0000-0000000000a1', jsonb_build_object(
  'journey_id', (select id from j), 'kind', 'missing_fact', 'title', 'Giver I garanti?', 'why', 'Ingen bekræftet viden', 'fact_key', 'warranty.bathroom',
  'dedupe_key', 'chain-correction')) as id;
grant select on cr to service_role, authenticated;
select is((select blocked_reason from public.sales_journeys where id = (select id from j)), 'awaiting_owner', 'a missing fact blocks the journey');
reset role;
select pg_temp.act_as('8e000000-0000-0000-0000-0000000000a2');
set local role authenticated;
select is((public.decide_control_room_request((select id from cr), 'corrected', '{"value":"5 års garanti på badeværelser"}')).status, 'corrected',
  'the owner answers the question with a correction');
reset role;
select pg_temp.act_as_service();
set local role service_role;
select ok(exists(select 1 from public.ai_company_memory where company_id = '8e000000-0000-0000-0000-0000000000a1' and memory_key = 'warranty.bathroom'
  and approval_status = 'confirmed' and source_type = 'owner' and source_ref = 'control_room:' || (select id from cr)),
  'the correction is confirmed knowledge with its source');
select is((select blocked_reason from public.sales_journeys where id = (select id from j)), null, 'the journey resumes after the correction');

-- 8. Fair claiming: one per tenant per call even when tenant A has more due.
insert into public.customers(id, company_id, name, email, record_type, status, acquisition_source)
values ('8e000000-0000-0000-0000-0000000000d1', '8e000000-0000-0000-0000-0000000000b1', 'B Kunde', 'b@kunde.test', 'lead', 'new', 'website_form');
create temporary table claim as select public.claim_due_journeys('w-test', 10, 1, 60) as r;
grant select on claim to service_role;
select is((select count(distinct e -> 'journey' ->> 'company_id')::int from claim, jsonb_array_elements(r) e), 2,
  'both tenants get work in the same round');

select * from finish();
rollback;
