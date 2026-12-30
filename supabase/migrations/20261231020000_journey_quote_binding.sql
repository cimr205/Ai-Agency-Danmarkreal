-- A journey sells one quote and collects one invoice: the ones it is bound to.
--
-- Before, the invoice step took the customer's latest accepted quote, and every
-- trigger found "the" journey by customer. A customer with two quotes (a manual
-- one next to the AI's) could be invoiced for the wrong one, and any invoice or
-- payment for that customer could take over or advance the journey.
--
-- sales_journeys.quote_id and invoice_id already hold the binding; this makes
-- every path respect it:
--  * a new quote binds only while the journey is still selling, never after the
--    customer accepted (a later quote is new business, not this sale);
--  * quote status changes, deliveries and acceptances move the journey only for
--    its bound quote (a journey that has no quote yet takes that one);
--  * an invoice binds only when it was made from the journey's quote; status
--    changes, payment requests and payment failures match by invoice id;
--  * everything refused is logged as a workspace event journey.binding_rejected
--    and changes nothing.
-- The conductor (journey-tick) invoices exactly sales_journeys.quote_id with
-- ai_invoice_from_quote and sends exactly that quote.
--
-- Additive: function bodies only, no table or data changes (0 sales_journeys
-- rows in production on 2026-12-30). Grants as in the migrations they replace.
-- Deploy with the journey-tick from the same commit: a previous worker would
-- still pick the latest accepted quote; its invoice is then refused here
-- (logged, not bound), so it fails safe but leaves the journey waiting.
--
-- Rollback: re-run trg_journey_on_quote, journey_deliver_quote
-- (20261230020000), trg_journey_on_acceptance (20261223100000),
-- trg_journey_on_invoice (20261227141000), mark_invoice_payment_requested and
-- record_invoice_payment_failure (20261223110000); drop
-- journey_binding_rejected. Redeploy the previous journey-tick first.

create or replace function public.journey_binding_rejected(
  _company_id uuid, _journey_id uuid, _kind text, _ref uuid, _detail jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.emit_workspace_event(_company_id, 'journey.binding_rejected', 'sales-journey', 'sales_journey', _journey_id::text,
    jsonb_build_object('kind', _kind, 'ref', _ref) || coalesce(_detail, '{}'::jsonb),
    null::uuid, 'journey-binding-rejected:' || _journey_id || ':' || _kind || ':' || _ref);
end; $$;
revoke all on function public.journey_binding_rejected(uuid,uuid,text,uuid,jsonb) from public, anon, authenticated, service_role;

-- Stages in which the customer has accepted the journey's quote.
create or replace function public.journey_past_acceptance(_stage text) returns boolean
language sql immutable as $$
  select _stage in ('accepted', 'invoiced', 'payment_pending', 'payment_failed', 'paid', 'refunded');
$$;
revoke all on function public.journey_past_acceptance(text) from public, anon, authenticated;
grant execute on function public.journey_past_acceptance(text) to service_role;

create or replace function public.trg_journey_on_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid := coalesce(new.customer_id, new.lead_id); v_id uuid; v_stage text; v_quote uuid;
begin
  if v_customer is null then return new; end if;
  select id, stage, quote_id into v_id, v_stage, v_quote from public.sales_journeys
   where company_id = new.company_id and customer_id = v_customer;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    if public.journey_past_acceptance(v_stage) and v_quote is not null then
      perform public.journey_binding_rejected(new.company_id, v_id, 'quote', new.id,
        jsonb_build_object('reason', 'journey_already_accepted', 'journey_quote_id', v_quote));
      return new;
    end if;
    update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id;
    if public.journey_apply(v_id, 'quote_draft', 'quote.created', 'ai', jsonb_build_object('ref', 'quote:' || new.id)) is null then
      -- A revised quote during negotiation: it still has to be sent.
      update public.sales_journeys set next_action = 'quote.send', next_action_at = now(), updated_at = now()
       where id = v_id and stage in ('negotiating', 'rejected', 'expired');
    end if;
  elsif new.status is distinct from old.status then
    -- Only the quote the journey is selling moves it; a journey without one takes it while still selling.
    if v_quote is null and not public.journey_past_acceptance(v_stage) then
      update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id and quote_id is null;
      select quote_id into v_quote from public.sales_journeys where id = v_id;
    end if;
    if v_quote is distinct from new.id then return new; end if;
    if new.status = 'sent' then
      if coalesce(current_setting('journey.quote_mail_pending', true), '') <> new.id::text then
        perform public.journey_apply_quote_sent(v_id, new.id);
      end if;
    elsif new.status in ('rejected', 'expired') then
      perform public.journey_apply(v_id, new.status, 'quote.' || new.status, 'customer', jsonb_build_object('ref', 'quote:' || new.id));
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.trg_journey_on_quote() from public, anon, authenticated;

-- As in 20261230020000, but the journey follows up only the quote it is bound to.
create or replace function public.journey_deliver_quote(_company_id uuid, _quote_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links; v_id uuid;
begin
  -- Lock order as in accept_quote_by_token: link, then quote.
  select * into v_link from public.quote_acceptance_links
   where quote_id = _quote_id and company_id = _company_id and pending_delivery and revoked_at is null and used_at is null
   order by created_at desc limit 1 for update;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then return; end if;
  if v_q.status = 'draft' and v_link.id is not null
     and v_q.version = v_link.quote_version and public.quote_content_hash(v_q) = v_link.content_hash then
    perform set_config('journey.quote_mail_pending', v_q.id::text, true);
    update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()), version = version + 1, updated_at = now()
     where id = v_q.id returning * into v_q;
    perform set_config('journey.quote_mail_pending', '', true);
    update public.quote_acceptance_links set quote_version = v_q.version, pending_delivery = false where id = v_link.id;
  end if;
  -- Still a draft (changed meanwhile), or accepted or rejected: nothing to follow up.
  if v_q.status <> 'sent' then return; end if;
  -- A journey without a quote takes the delivered one while it is still selling.
  update public.sales_journeys set quote_id = v_q.id, updated_at = now()
   where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id) and quote_id is null
     and not public.journey_past_acceptance(stage);
  select id into v_id from public.sales_journeys
   where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id) and quote_id = v_q.id;
  if v_id is not null then perform public.journey_apply_quote_sent(v_id, v_q.id); end if;
end; $$;
revoke all on function public.journey_deliver_quote(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.trg_journey_on_acceptance() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_customer uuid; v_id uuid; v_quote uuid;
begin
  select * into v_q from public.quotes where id = new.quote_id;
  v_customer := coalesce(v_q.customer_id, v_q.lead_id);
  if v_customer is null then return new; end if;
  v_id := public.journey_for_customer(v_q.company_id, v_customer, 'crm', 'accepted');
  -- A journey without a quote takes the accepted one; atomic, so two acceptances cannot both bind.
  update public.sales_journeys set quote_id = v_q.id, updated_at = now() where id = v_id and quote_id is null;
  select quote_id into v_quote from public.sales_journeys where id = v_id;
  if v_quote is distinct from v_q.id then
    perform public.journey_binding_rejected(v_q.company_id, v_id, 'acceptance', v_q.id,
      jsonb_build_object('reason', 'not_the_journey_quote', 'journey_quote_id', v_quote, 'acceptance_id', new.id));
    return new;
  end if;
  perform public.journey_apply(v_id, 'accepted', 'quote.accepted', 'customer',
    jsonb_build_object('ref', 'acceptance:' || new.id, 'quote_id', new.quote_id));
  return new;
end; $$;
revoke all on function public.trg_journey_on_acceptance() from public, anon, authenticated;

-- A journey takes the invoice made from its quote, and follows that invoice
-- until it is settled or cancelled.
create or replace function public.trg_journey_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_invoice uuid; v_current text; v_stage text; v_other uuid; v_other_quote uuid;
begin
  if tg_op = 'INSERT' then
    if new.quote_id is not null then
      select id, invoice_id, stage into v_id, v_invoice, v_stage from public.sales_journeys
       where company_id = new.company_id and customer_id = new.customer_id and quote_id = new.quote_id for update;
    end if;
    if v_id is null then
      -- Not from the journey's quote: finance only. Logged when the customer has a journey.
      select id, quote_id into v_other, v_other_quote from public.sales_journeys
       where company_id = new.company_id and customer_id = new.customer_id;
      if v_other is not null then
        perform public.journey_binding_rejected(new.company_id, v_other, 'invoice', new.id,
          jsonb_build_object('reason', case when new.quote_id is null then 'invoice_without_quote' else 'not_the_journey_quote' end,
            'invoice_quote_id', new.quote_id, 'journey_quote_id', v_other_quote));
      end if;
      return new;
    end if;
    -- A finished sale keeps the invoice it was about.
    if v_stage in ('paid', 'refunded') and v_invoice is not null then return new; end if;
    if v_invoice is not null then
      select status::text into v_current from public.invoices where id = v_invoice;
      if v_current is not null and v_current not in ('paid', 'cancelled') then return new; end if;
    end if;
    update public.sales_journeys
       set invoice_id = new.id, needs = needs - 'payment_ref' - 'payment_provider' - 'payment_amount' - 'payment_invoice_id', updated_at = now()
     where id = v_id;
    perform public.journey_apply(v_id, 'invoiced', 'invoice.created', 'ai', jsonb_build_object('ref', 'invoice:' || new.id));
  elsif new.status::text is distinct from old.status::text then
    select id into v_id from public.sales_journeys where company_id = new.company_id and invoice_id = new.id for update;
    if v_id is null then return new; end if;
    if new.status::text = 'paid' then
      -- Paid means a completed payment row made the invoice paid; nothing else sets it.
      perform public.journey_apply(v_id, 'paid', 'payment.completed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id, 'amount', new.amount));
    elsif old.status::text = 'paid' then
      perform public.journey_apply(v_id, 'refunded', 'payment.reversed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id));
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.trg_journey_on_invoice() from public, anon, authenticated;

-- A payment link was sent; paid still only comes from a completed payment.
create or replace function public.mark_invoice_payment_requested(_company_id uuid, _invoice_id uuid, _provider text, _provider_ref text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_i public.invoices; v_journey uuid; v_other uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_i from public.invoices where id = _invoice_id and company_id = _company_id;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if v_i.status::text = 'draft' then
    update public.invoices set status = 'sent', updated_at = now(), version = version + 1 where id = v_i.id;
  end if;
  select id into v_journey from public.sales_journeys where company_id = _company_id and invoice_id = _invoice_id;
  if v_journey is not null then
    perform public.journey_apply(v_journey, 'payment_pending', 'payment.requested', 'ai',
      jsonb_build_object('ref', 'payment-request:' || _invoice_id, 'provider', _provider, 'provider_ref', _provider_ref));
  else
    select id into v_other from public.sales_journeys where company_id = _company_id and customer_id = v_i.customer_id;
    if v_other is not null then
      perform public.journey_binding_rejected(_company_id, v_other, 'payment_request', _invoice_id,
        jsonb_build_object('reason', 'not_the_journey_invoice', 'provider', _provider));
    end if;
  end if;
  return jsonb_build_object('requested', true, 'invoice_id', _invoice_id, 'provider', _provider);
end; $$;
revoke all on function public.mark_invoice_payment_requested(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.mark_invoice_payment_requested(uuid,uuid,text,text) to service_role;

create or replace function public.record_invoice_payment_failure(_company_id uuid, _invoice_id uuid, _reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_journey uuid; v_other uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select customer_id into v_customer from public.invoices where id = _invoice_id and company_id = _company_id;
  if v_customer is null then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  select id into v_journey from public.sales_journeys where company_id = _company_id and invoice_id = _invoice_id;
  if v_journey is not null then
    perform public.journey_apply(v_journey, 'payment_failed', 'payment.failed', 'provider',
      jsonb_build_object('ref', 'payment-failed:' || _invoice_id || ':' || now(), 'reason', left(_reason, 300)));
    return;
  end if;
  select id into v_other from public.sales_journeys where company_id = _company_id and customer_id = v_customer;
  if v_other is not null then
    perform public.journey_binding_rejected(_company_id, v_other, 'payment_failure', _invoice_id,
      jsonb_build_object('reason', 'not_the_journey_invoice'));
  end if;
end; $$;
revoke all on function public.record_invoice_payment_failure(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.record_invoice_payment_failure(uuid,uuid,text) to service_role;
