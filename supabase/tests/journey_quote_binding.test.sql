-- A journey invoices and collects exactly the quote it sold (20261231020000).
-- Customer C has two accepted quotes: the journey's and a later manual one. The
-- journey's invoice comes from its own quote, a replay returns that invoice, and
-- an invoice made from the other quote, paid in full, does not advance the journey.
-- Customer D accepts a stale manual quote while the journey sells another one.
begin;
select plan(43);

insert into public.companies(id, name) values ('9b000000-0000-0000-0000-0000000000a1', 'Binding tenant');
do $$ begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.companies set trial_ends_at = now() + interval '30 days' where id = '9b000000-0000-0000-0000-0000000000a1';
  perform set_config('request.jwt.claim.role', '', true);
end $$;
insert into auth.users(id, email) values ('9b000000-0000-0000-0000-0000000000a2', 'binding-owner@test.local');
update public.profiles set company_id = '9b000000-0000-0000-0000-0000000000a1' where user_id = '9b000000-0000-0000-0000-0000000000a2';
delete from public.user_roles where user_id = '9b000000-0000-0000-0000-0000000000a2';
insert into public.user_roles(user_id, role, company_id) values ('9b000000-0000-0000-0000-0000000000a2', 'owner', '9b000000-0000-0000-0000-0000000000a1');
insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
  ('9b000000-0000-0000-0000-0000000000c1', '9b000000-0000-0000-0000-0000000000a1', 'Kunde C', 'c@binding.test', 'customer', 'customer', '9b000000-0000-0000-0000-0000000000a2'),
  ('9b000000-0000-0000-0000-0000000000d1', '9b000000-0000-0000-0000-0000000000a1', 'Kunde D', 'd@binding.test', 'customer', 'customer', '9b000000-0000-0000-0000-0000000000a2');

create or replace function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"service_role"}', true),
         set_config('request.jwt.claim.role', 'service_role', true);
$$;
create or replace function pg_temp.h(_t text) returns text language sql as $$ select encode(extensions.digest(_t, 'sha256'), 'hex') $$;
create or replace function pg_temp.quote(_id uuid, _customer uuid, _total numeric) returns uuid language sql as $$
  insert into public.quotes(id, company_id, created_by, title, status, customer_id, lines, subtotal, vat_rate, vat_amount, total)
  values (_id, '9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a2', 'Tilbud ' || _total, 'draft', _customer,
          jsonb_build_array(jsonb_build_object('description', 'Arbejde', 'quantity', 1, 'unit_price', _total * 0.8, 'total', _total * 0.8)),
          _total * 0.8, 25, _total * 0.2, _total)
  returning id;
$$;
-- Sends the quote with an acceptance link and lets the customer accept it.
create or replace function pg_temp.send_and_accept(_quote uuid, _token text) returns text language plpgsql as $$
begin
  perform public.ai_send_quote('9b000000-0000-0000-0000-0000000000a1', _quote, pg_temp.h(_token), '9b000000-0000-0000-0000-0000000000a2');
  return public.accept_quote_by_token(pg_temp.h(_token), 'Kunde Navn', null, null) ->> 'status';
end $$;
create or replace function pg_temp.j(_customer uuid) returns public.sales_journeys language sql as $$
  select * from public.sales_journeys where customer_id = _customer;
$$;
create or replace function pg_temp.rejected(_kind text) returns integer language sql as $$
  select count(*)::int from public.workspace_events
   where company_id = '9b000000-0000-0000-0000-0000000000a1' and type = 'journey.binding_rejected' and payload ->> 'kind' = _kind;
$$;
select pg_temp.svc();

-- ── Customer C: the journey's quote Q1, then a manual quote Q2, both accepted.
select public.journey_for_customer('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000c1', 'crm', 'opportunity');
select pg_temp.quote('9b000000-0000-0000-0000-0000000000e1', '9b000000-0000-0000-0000-0000000000c1', 1000);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).quote_id, '9b000000-0000-0000-0000-0000000000e1'::uuid, 'the journey takes the quote it is selling');
select is(pg_temp.send_and_accept('9b000000-0000-0000-0000-0000000000e1', 'tok-c1'), 'accepted', 'the customer accepts the journey''s quote');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'accepted', 'the journey is accepted');

select pg_temp.quote('9b000000-0000-0000-0000-0000000000e2', '9b000000-0000-0000-0000-0000000000c1', 5000);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).quote_id, '9b000000-0000-0000-0000-0000000000e1'::uuid,
  'a quote made after the acceptance does not take over the journey');
select is(pg_temp.rejected('quote'), 1, 'the refused quote binding is logged');
select is(pg_temp.send_and_accept('9b000000-0000-0000-0000-0000000000e2', 'tok-c2'), 'accepted', 'the customer also accepts the manual quote');
select ok((select accepted_at from public.quotes where id = '9b000000-0000-0000-0000-0000000000e2')
       >= (select accepted_at from public.quotes where id = '9b000000-0000-0000-0000-0000000000e1'),
  'the manual quote is the latest accepted one');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).quote_id, '9b000000-0000-0000-0000-0000000000e1'::uuid,
  'the second acceptance does not rebind the journey');
select is(pg_temp.rejected('acceptance'), 1, 'the unrelated acceptance is logged');

-- The journey's invoice: from Q1, with Q1's amount, currency and lines; a replay returns it.
create temporary table inv1 as select public.ai_invoice_from_quote('9b000000-0000-0000-0000-0000000000a1',
  (pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).quote_id, '9b000000-0000-0000-0000-0000000000a2') as r;
select is((select quote_id from public.invoices where id = (select (r ->> 'invoice_id')::uuid from inv1)), '9b000000-0000-0000-0000-0000000000e1'::uuid,
  'the invoice is made from the journey''s quote');
select is((select amount from public.invoices where id = (select (r ->> 'invoice_id')::uuid from inv1)), 1000::numeric,
  'the invoice has the journey quote''s amount, not the later quote''s');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).invoice_id, (select (r ->> 'invoice_id')::uuid from inv1), 'the journey follows that invoice');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'invoiced', 'the journey is invoiced');
select is(public.ai_invoice_from_quote('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000e1',
  '9b000000-0000-0000-0000-0000000000a2'), jsonb_build_object('invoice_id', (select r ->> 'invoice_id' from inv1), 'replay', true),
  'a replay returns the same invoice');
select is((select count(*)::int from public.invoices where quote_id = '9b000000-0000-0000-0000-0000000000e1'), 1, 'a replay makes no second invoice');

-- An invoice from the other quote, requested, failed and finally paid in full: the journey does not move.
create temporary table inv2 as select public.ai_invoice_from_quote('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000e2',
  '9b000000-0000-0000-0000-0000000000a2') as r;
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).invoice_id, (select (r ->> 'invoice_id')::uuid from inv1),
  'an invoice from another quote does not take over the journey');
select public.mark_invoice_payment_requested('9b000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv2), 'simulated', 'cs_other');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'invoiced', 'a payment request for the other invoice does not advance the journey');
select public.record_invoice_payment_failure('9b000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv2), 'declined');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'invoiced', 'a failed payment on the other invoice does not move the journey');
select public.register_invoice_payment_service('9b000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv2),
  5000, 'card', now(), 'pi_other', 'pi_other');
select is((select status::text from public.invoices where id = (select (r ->> 'invoice_id')::uuid from inv2)), 'paid', 'the other invoice is paid');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'invoiced', 'paying an unrelated invoice does not advance the journey');
select is(pg_temp.rejected('invoice') + pg_temp.rejected('payment_request') + pg_temp.rejected('payment_failure'), 3,
  'the unrelated invoice, request and failure are logged');

-- A manual invoice without a quote is finance only.
insert into public.invoices(company_id, customer_id, invoice_number, amount, status, created_by)
values ('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000c1', 'MAN-1', 250, 'sent', '9b000000-0000-0000-0000-0000000000a2');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).invoice_id, (select (r ->> 'invoice_id')::uuid from inv1),
  'an invoice without a quote does not take over the journey');

-- The journey's own invoice paid: now it is paid.
select public.mark_invoice_payment_requested('9b000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv1), 'simulated', 'cs_own');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'payment_pending', 'the journey''s invoice is requested');
select public.register_invoice_payment_service('9b000000-0000-0000-0000-0000000000a1', (select (r ->> 'invoice_id')::uuid from inv1),
  1000, 'card', now(), 'pi_own', 'pi_own');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000c1')).stage, 'paid', 'paying the journey''s invoice completes the sale');

-- ── Customer D: the journey's quote is sent; a second quote does not replace it, so
-- the customer's acceptance of the sent quote completes this sale.
select public.journey_for_customer('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000d1', 'crm', 'opportunity');
select pg_temp.quote('9b000000-0000-0000-0000-0000000000f1', '9b000000-0000-0000-0000-0000000000d1', 700);
select public.ai_send_quote('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000f1', pg_temp.h('tok-d1'), '9b000000-0000-0000-0000-0000000000a2');
select pg_temp.quote('9b000000-0000-0000-0000-0000000000f2', '9b000000-0000-0000-0000-0000000000d1', 900);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000d1')).quote_id, '9b000000-0000-0000-0000-0000000000f1'::uuid,
  'a sent quote stays the journey''s quote when another one is made');
select is((select payload ->> 'reason' from public.workspace_events where type = 'journey.binding_rejected'
            and payload ->> 'ref' = '9b000000-0000-0000-0000-0000000000f2'), 'journey_quote_open', 'the second quote is refused and logged');
select is(public.accept_quote_by_token(pg_temp.h('tok-d1'), 'Kunde D', null, null) ->> 'status', 'accepted', 'the customer accepts the sent quote');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000d1')).stage, 'accepted', 'accepting the sent quote advances the journey');

-- ── Customer E: replacing a quote only once the old one is off the table.
insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
  ('9b000000-0000-0000-0000-0000000000e9', '9b000000-0000-0000-0000-0000000000a1', 'Kunde E', 'e@binding.test', 'customer', 'customer', '9b000000-0000-0000-0000-0000000000a2'),
  ('9b000000-0000-0000-0000-0000000000f9', '9b000000-0000-0000-0000-0000000000a1', 'Kunde F', 'f@binding.test', 'customer', 'customer', '9b000000-0000-0000-0000-0000000000a2');
select public.journey_for_customer('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000e9', 'crm', 'opportunity');
select pg_temp.quote('9b000000-0000-0000-0000-00000000e001', '9b000000-0000-0000-0000-0000000000e9', 400);
select pg_temp.quote('9b000000-0000-0000-0000-00000000e002', '9b000000-0000-0000-0000-0000000000e9', 450);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).quote_id, '9b000000-0000-0000-0000-00000000e002'::uuid,
  'a draft is replaced by a newer quote');
update public.quotes set status = 'sent', sent_at = now() where id = '9b000000-0000-0000-0000-00000000e002';
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).stage || ':' || (pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).next_action,
  'quote_sent:closer.quote_follow_up', 'the sent quote gets its reminder');
select pg_temp.quote('9b000000-0000-0000-0000-00000000e003', '9b000000-0000-0000-0000-0000000000e9', 500);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).quote_id || ':' || (pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).next_action,
  '9b000000-0000-0000-0000-00000000e002:closer.quote_follow_up', 'while it is sent, a new quote neither binds nor cancels its reminder');
update public.quotes set status = 'sent', sent_at = now() where id = '9b000000-0000-0000-0000-00000000e003';
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).quote_id, '9b000000-0000-0000-0000-00000000e002'::uuid,
  'sending the other quote does not take the journey from the sent one');
update public.quotes set status = 'cancelled' where id in ('9b000000-0000-0000-0000-00000000e002', '9b000000-0000-0000-0000-00000000e003');
select pg_temp.quote('9b000000-0000-0000-0000-00000000e004', '9b000000-0000-0000-0000-0000000000e9', 550);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).quote_id || ':' || (pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).next_action,
  '9b000000-0000-0000-0000-00000000e004:quote.send', 'once it is cancelled, the new quote binds and is scheduled for delivery');
update public.quotes set status = 'sent', sent_at = now() where id = '9b000000-0000-0000-0000-00000000e004';
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).next_action, 'closer.quote_follow_up', 'the replacement gets its own reminder');

-- A quote moved to another customer leaves the old journey.
update public.quotes set customer_id = '9b000000-0000-0000-0000-0000000000f9' where id = '9b000000-0000-0000-0000-00000000e004';
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000e9')).quote_id, null::uuid, 'a quote moved to another customer is unbound');
select is((select payload ->> 'reason' from public.workspace_events where type = 'journey.binding_rejected'
            and payload ->> 'ref' = '9b000000-0000-0000-0000-00000000e004'), 'quote_customer_changed', 'and the unbinding is logged');

-- An accepted quote keeps its customer.
select throws_ok($$update public.quotes set customer_id = '9b000000-0000-0000-0000-0000000000f9' where id = '9b000000-0000-0000-0000-0000000000f1'$$,
  '55000', 'The customer of an accepted quote cannot be changed', 'an accepted quote cannot be moved to another customer');
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000d1')).quote_id, '9b000000-0000-0000-0000-0000000000f1'::uuid, 'its journey keeps it');
-- …except to the customer its lead was converted into.
update public.customers set converted_customer_id = '9b000000-0000-0000-0000-0000000000f9' where id = '9b000000-0000-0000-0000-0000000000d1';
select lives_ok($$update public.quotes set customer_id = '9b000000-0000-0000-0000-0000000000f9' where id = '9b000000-0000-0000-0000-0000000000f1'$$,
  'a lead''s accepted quote may follow it to the converted customer');

-- An accepted journey without a quote takes only an accepted one, never a draft.
insert into public.customers(id, company_id, name, email, record_type, status, created_by) values
  ('9b000000-0000-0000-0000-0000000000a9', '9b000000-0000-0000-0000-0000000000a1', 'Kunde G', 'g@binding.test', 'customer', 'customer', '9b000000-0000-0000-0000-0000000000a2');
select public.journey_for_customer('9b000000-0000-0000-0000-0000000000a1', '9b000000-0000-0000-0000-0000000000a9', 'crm', 'accepted');
select pg_temp.quote('9b000000-0000-0000-0000-00000000a901', '9b000000-0000-0000-0000-0000000000a9', 300);
select is((pg_temp.j('9b000000-0000-0000-0000-0000000000a9')).quote_id, null::uuid, 'a draft does not fill an accepted journey');

-- Every binding decision locks the journey row first, so concurrent quotes and
-- acceptances decide one after the other (PGlite has one connection, so the
-- interleaving itself is exercised in CI's Postgres only by the sequential cases above).
select ok((select prosrc from pg_proc where oid = 'public.trg_journey_on_quote()'::regprocedure)
  ~ 'from public\.sales_journeys\s+where company_id = new\.company_id and customer_id = v_customer for update', 'the quote trigger locks the journey');
select ok((select prosrc from pg_proc where oid = 'public.trg_journey_on_acceptance()'::regprocedure)
  ~ 'from public\.sales_journeys where id = v_id for update', 'the acceptance trigger locks the journey');
select ok(position('for update' in (select prosrc from pg_proc where oid = 'public.trg_journey_on_quote()'::regprocedure))
        < position('journey_quote_replaceable' in (select prosrc from pg_proc where oid = 'public.trg_journey_on_quote()'::regprocedure)),
  'the lock is taken before the binding is evaluated');

select * from finish();
rollback;
