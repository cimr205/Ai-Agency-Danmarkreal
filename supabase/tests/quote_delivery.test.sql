-- ARCH-1: a quote and its journey move when the mail is delivered, atomically
-- with completing the send, for current workers and for previous ones.
begin;
select plan(14);

insert into public.companies(id, name) values ('9a000000-0000-0000-0000-0000000000a1', 'Quote delivery');
insert into auth.users(id, email) values ('9a000000-0000-0000-0000-0000000000a2', 'quote-delivery@test.local');
update public.profiles set company_id = '9a000000-0000-0000-0000-0000000000a1' where user_id = '9a000000-0000-0000-0000-0000000000a2';
insert into public.customers(id, company_id, name, email)
select ('9a000000-0000-0000-0000-0000000000c' || n)::uuid, '9a000000-0000-0000-0000-0000000000a1', 'Kunde ' || n, 'kunde' || n || '@test.local'
  from generate_series(1, 3) n;

create or replace function pg_temp.h(_t text) returns text language sql as $$ select encode(extensions.digest(_t, 'sha256'), 'hex') $$;
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);

insert into public.quotes(id, company_id, created_by, customer_id, title, status, lines, subtotal, vat_amount, total)
select ('9a000000-0000-0000-0000-0000000000d' || n)::uuid, '9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2',
       ('9a000000-0000-0000-0000-0000000000c' || n)::uuid, 'Tilbud ' || n, 'draft', '[]', 100, 25, 125
  from generate_series(1, 3) n;
insert into public.sales_journeys(company_id, customer_id, channel, stage, next_action)
select company_id, id, 'email', 'quote_draft', 'quote.send' from public.customers where company_id = '9a000000-0000-0000-0000-0000000000a1'
on conflict (company_id, customer_id) do update set stage = 'quote_draft', next_action = 'quote.send';

create or replace function pg_temp.send_action(_n integer) returns uuid language sql as $$
  insert into public.autopilot_actions(company_id, user_id, action_id, idempotency_key, action_type, category, headline, status,
    execution_function, execution_payload, payload, connector)
  values ('9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000a2', 'q' || _n, 'q' || _n, 'email.send', 'email', 'Quote', 'executing',
    'email.send', jsonb_build_object('key', 'quote.send.9a000000-0000-0000-0000-0000000000d' || _n, 'quote_id', '9a000000-0000-0000-0000-0000000000d' || _n),
    '{}', 'journey')
  returning id
$$;
create or replace function pg_temp.stage(_n integer) returns text language sql as $$
  select stage from public.sales_journeys where customer_id = ('9a000000-0000-0000-0000-0000000000c' || _n)::uuid
$$;
create or replace function pg_temp.status(_n integer) returns text language sql as $$
  select status from public.quotes where id = ('9a000000-0000-0000-0000-0000000000d' || _n)::uuid
$$;

-- Current worker.
select public.ai_prepare_quote_delivery('9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000d1', pg_temp.h('one'), '9a000000-0000-0000-0000-0000000000a2');
select is(pg_temp.status(1), 'draft', 'a prepared quote is not sent yet');
select is(pg_temp.stage(1), 'quote_draft', 'and the journey waits');
create temporary table a1 as select pg_temp.send_action(1) as id;
select public.journey_finish_action((select id from a1), false, null, 'gmail 503');
select is(pg_temp.status(1), 'draft', 'a failed mail leaves the draft');
update public.autopilot_actions set status = 'executing' where id = (select id from a1);
select public.journey_finish_action((select id from a1), true, '{}', null);
select is(pg_temp.status(1), 'sent', 'completing the send marks the quote sent');
select is(pg_temp.stage(1), 'quote_sent', 'and moves the journey in the same transaction');
select is((select next_action from public.sales_journeys where customer_id = '9a000000-0000-0000-0000-0000000000c1'),
  'closer.quote_follow_up', 'the follow-up is planned');
select is(public.get_quote_by_token(pg_temp.h('one')) ->> 'state', 'open', 'the mailed link stays valid');

-- Previous worker: same RPCs as before this migration, no separate delivery call.
select public.ai_send_quote('9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000d2', pg_temp.h('two'), '9a000000-0000-0000-0000-0000000000a2');
select is(pg_temp.stage(2), 'quote_draft', 'previous worker: the journey waits for the mail');
select public.journey_finish_action(pg_temp.send_action(2), true, '{}', null);
select is(pg_temp.stage(2), 'quote_sent', 'previous worker: completing the send moves the journey');

-- The customer is faster than the worker.
select public.ai_prepare_quote_delivery('9a000000-0000-0000-0000-0000000000a1', '9a000000-0000-0000-0000-0000000000d3', pg_temp.h('three'), '9a000000-0000-0000-0000-0000000000a2');
select is(public.get_quote_by_token(pg_temp.h('other')) ->> 'state', 'not_found', 'an unknown token confirms nothing');
select is(pg_temp.status(3), 'draft', 'still a draft');
select is(public.get_quote_by_token(pg_temp.h('three')) ->> 'state', 'open', 'opening the mailed link works before the worker recorded it');
select is(pg_temp.stage(3), 'quote_sent', 'and counts as delivered');
select is(public.accept_quote_by_token(pg_temp.h('three'), 'Kunde Tre', null, null) ->> 'status', 'accepted', 'the quote can be accepted');

select * from finish();
rollback;
