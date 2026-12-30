-- A journey sells one quote and collects one invoice: the ones it is bound to.
--
-- Before, the invoice step took the customer's latest accepted quote, and every
-- trigger found "the" journey by customer. A customer with two quotes (a manual
-- one next to the AI's) could be invoiced for the wrong one, and any invoice or
-- payment for that customer could take over or advance the journey.
--
-- sales_journeys.quote_id and invoice_id already hold the binding; this makes
-- every path respect it.
--
-- The binding rule (sales_journeys.quote_id):
--  * A journey keeps its quote while that quote is sent or accepted: the
--    customer has it, can accept it, and its reminder belongs to it. Another
--    quote for the customer is then refused (logged, nothing changes).
--  * A journey moves on to another quote only while its bound quote is a draft,
--    rejected, expired or cancelled (or it has none), and only while it is
--    still selling: never once the customer has accepted (an accepted journey
--    without a quote takes only an accepted one). The new quote then
--    has to be delivered, so the journey's next action becomes quote.send.
--    (negotiate_quote cancels the old quote before it creates the revision,
--    so a revision always takes over.)
--  * Every decision about the binding is taken with the journey row locked
--    (select ... for update), in the quote insert, quote status change and
--    acceptance paths, so two quotes, or a quote and an acceptance, decide one
--    after the other and an accepted binding is never overwritten.
--  * A sent quote whose valid_until has passed (the acceptance page refuses it,
--    as accept_quote_by_token does) counts as expired: it can be replaced.
--  * Only a draft can move to another customer (customer_id/lead_id); it is
--    unbound from the old customer's journey and its unused acceptance links
--    are revoked (they were minted for the old recipient). Once sent, the
--    customer is fixed (the link is out and the content hash does not cover the
--    customer), except to the customer its lead was converted into or its
--    deal's customer (the paths convert_quote_to_invoice resolves). Both
--    customers' journeys are locked in id order, so opposite moves cannot deadlock.
--  * The conductor passes the journey and customer it checked to
--    ai_prepare_quote_delivery, ai_reissue_quote_link (and ai_send_quote) and
--    ai_invoice_from_quote; they re-check the binding with the quote and the
--    journey locked and refuse ("Journey binding changed") otherwise. The new
--    parameters default to null, so other callers behave as before.
--  * When a new quote binds, a block the binding caused (binding_mismatch:*, or
--    awaiting_owner on only binding requests) is cleared, the journey is
--    replanned, and that journey's open binding requests are expired.
-- Other paths:
--  * quote status changes, deliveries and acceptances move the journey only for
--    its bound quote;
--  * an invoice binds only when it was made from the journey's quote; status
--    changes, payment requests and payment failures match by invoice id;
--  * everything refused is logged as a workspace event journey.binding_rejected
--    and changes nothing.
-- The conductor (journey-tick) invoices exactly sales_journeys.quote_id with
-- ai_invoice_from_quote and sends exactly that quote.
--
-- Additive: function and trigger bodies only, no table or data changes (0
-- sales_journeys rows in production on 2026-12-30). Grants as in the migrations
-- they replace. Deploy with the journey-tick from the same commit: a previous
-- worker would still pick the latest accepted quote; its invoice is then
-- refused here (logged, not bound), so it fails safe but leaves the journey
-- waiting.
--
-- Rollback: drop the new ai_send_quote, ai_prepare_quote_delivery,
-- ai_reissue_quote_link and ai_invoice_from_quote signatures and re-run their
-- previous definitions (20261230020000, 20261223110000, 20261230010000) with
-- their grants; re-run trg_journey_on_quote, journey_deliver_quote,
-- journey_apply_quote_sent (20261230020000), the journey_on_quote trigger and
-- trg_journey_on_acceptance (20261223100000), trg_journey_on_invoice
-- (20261227141000), mark_invoice_payment_requested and
-- record_invoice_payment_failure (20261223110000), protect_quote
-- (20261230010000); drop journey_binding_rejected, journey_past_acceptance and
-- journey_quote_replaceable, journey_binding_resolved, journey_assert_binding and
-- quote_customer_follows.
-- Redeploy the previous journey-tick first.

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

-- The journey's quote can be replaced only while it is not with the customer:
-- not accepted, and not sent unless it has expired. Expired as in
-- accept_quote_by_token: valid_until before today (the quote stays 'sent').
create or replace function public.journey_quote_replaceable(_quote_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select _quote_id is null
      or not exists (select 1 from public.quotes q where q.id = _quote_id
                       and (q.status = 'accepted' or (q.status = 'sent' and (q.valid_until is null or q.valid_until >= current_date))));
$$;

-- A new quote is bound: what the old binding blocked is over. Its open binding
-- requests (and only those, only this journey's) are expired, and a block they
-- caused is lifted. Callers replan the journey.
create or replace function public.journey_binding_resolved(_journey_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  update public.control_room_requests set status = 'expired', decided_at = now()
   where journey_id = _journey_id and status = 'open' and dedupe_key like 'binding:' || _journey_id || ':%';
  get diagnostics v_n = row_count;
  update public.sales_journeys set blocked_reason = null, updated_at = now()
   where id = _journey_id
     and (blocked_reason like 'binding_mismatch:%'
          -- the conductor opened the request but has not recorded its block yet
          or (blocked_reason = 'awaiting_owner' and v_n > 0
              and not exists (select 1 from public.control_room_requests r where r.journey_id = _journey_id and r.status = 'open')));
end; $$;
revoke all on function public.journey_binding_resolved(uuid) from public, anon, authenticated, service_role;

-- The conductor checked the binding, then asked for a side effect: checked again
-- here with the quote (already locked by the caller) and the journey locked, in
-- that order (as the quote trigger takes them). Nothing to check when the
-- caller passes neither.
create or replace function public.journey_assert_binding(_company_id uuid, _journey_id uuid, _customer_id uuid, _q public.quotes)
returns void
language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_quote uuid;
begin
  if _journey_id is not null then
    select customer_id, quote_id into v_customer, v_quote from public.sales_journeys
     where id = _journey_id and company_id = _company_id for update;
    if not found or v_quote is distinct from _q.id or (_customer_id is not null and v_customer is distinct from _customer_id) then
      raise exception 'Journey binding changed: the quote is no longer this journey''s' using errcode = '55000';
    end if;
    _customer_id := coalesce(_customer_id, v_customer);
  end if;
  if _customer_id is not null and coalesce(_q.customer_id, _q.lead_id) is distinct from _customer_id then
    raise exception 'Journey binding changed: the quote belongs to another customer' using errcode = '55000';
  end if;
end; $$;
revoke all on function public.journey_assert_binding(uuid,uuid,uuid,public.quotes) from public, anon, authenticated, service_role;
revoke all on function public.journey_quote_replaceable(uuid) from public, anon, authenticated;

-- As in 20261230020000, and a replacement quote delivered while the journey is
-- already at quote_sent gets its own reminder.
create or replace function public.journey_apply_quote_sent(_journey_id uuid, _quote_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.journey_apply(_journey_id, 'quote_sent', 'quote.sent', 'ai', jsonb_build_object('ref', 'quote:' || _quote_id)) is null then
    update public.sales_journeys set next_action = 'closer.quote_follow_up', next_action_at = now() + interval '3 days', updated_at = now()
     where id = _journey_id and stage in ('negotiating', 'quote_sent') and quote_id = _quote_id;
  end if;
end; $$;
revoke all on function public.journey_apply_quote_sent(uuid,uuid) from public, anon, authenticated, service_role;

-- The same buyer under another record: the customer a lead was converted into,
-- or the quote's deal's customer (the paths convert_quote_to_invoice resolves).
create or replace function public.quote_customer_follows(_old uuid, _new uuid, _deal_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers c where c.id = _old and c.converted_customer_id = _new)
      or exists (select 1 from public.deals d where d.id = _deal_id and d.customer_id = _new);
$$;
revoke all on function public.quote_customer_follows(uuid,uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.trg_journey_on_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_customer uuid := coalesce(new.customer_id, new.lead_id); v_old uuid; v_id uuid; v_stage text; v_quote uuid;
begin
  if tg_op = 'UPDATE' and coalesce(old.customer_id, old.lead_id) is distinct from v_customer then
    -- Both customers' journeys, in id order: opposite moves (A to B, B to A) at
    -- the same time wait for each other instead of deadlocking.
    perform 1 from public.sales_journeys
     where (company_id = old.company_id and customer_id = coalesce(old.customer_id, old.lead_id))
        or (company_id = new.company_id and customer_id = v_customer)
     order by id for update;
    -- A link minted for the old customer must not sell to someone else. The
    -- customer its lead became, or its deal's customer, is the same buyer.
    if not public.quote_customer_follows(coalesce(old.customer_id, old.lead_id), v_customer, old.deal_id) then
      update public.quote_acceptance_links set revoked_at = now() where quote_id = new.id and used_at is null and revoked_at is null;
    end if;
    -- Moved to another customer: no longer the old customer's sale.
    update public.sales_journeys set quote_id = null, updated_at = now()
     where company_id = old.company_id and customer_id = coalesce(old.customer_id, old.lead_id) and quote_id = new.id
    returning id into v_old;
    if v_old is not null then
      perform public.journey_binding_rejected(new.company_id, v_old, 'quote', new.id,
        jsonb_build_object('reason', 'quote_customer_changed', 'customer_id', v_customer));
    end if;
  end if;
  if v_customer is null then return new; end if;
  -- Locked: the binding is decided one quote or acceptance at a time.
  select id, stage, quote_id into v_id, v_stage, v_quote from public.sales_journeys
   where company_id = new.company_id and customer_id = v_customer for update;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    -- After the acceptance only an accepted quote can fill a journey that has none.
    if (public.journey_past_acceptance(v_stage) and (v_quote is not null or new.status is distinct from 'accepted'))
       or not public.journey_quote_replaceable(v_quote) then
      perform public.journey_binding_rejected(new.company_id, v_id, 'quote', new.id,
        jsonb_build_object('reason', case when public.journey_past_acceptance(v_stage) then 'journey_already_accepted' else 'journey_quote_open' end,
          'journey_quote_id', v_quote));
      return new;
    end if;
    update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id;
    perform public.journey_binding_resolved(v_id);
    if public.journey_apply(v_id, 'quote_draft', 'quote.created', 'ai', jsonb_build_object('ref', 'quote:' || new.id)) is null then
      -- A replacement (a revision, a draft after the old one went missing or was
      -- cancelled, or after the old quote was rejected or expired): it still has
      -- to be sent, and the old one's reminder is void. An accepted journey that
      -- had no quote is invoiced.
      update public.sales_journeys
         set next_action = case when stage = 'accepted' then 'invoice.create' else 'quote.send' end, next_action_at = now(), updated_at = now()
       where id = v_id and stage in ('quote_draft', 'quote_sent', 'negotiating', 'rejected', 'expired', 'accepted');
    end if;
  elsif new.status is distinct from old.status then
    -- Only the quote the journey is selling moves it. While still selling, a quote
    -- that reaches the customer takes over from one that has not (or from none).
    if v_quote is distinct from new.id and not public.journey_past_acceptance(v_stage)
       and (v_quote is null or (new.status = 'sent' and public.journey_quote_replaceable(v_quote))) then
      update public.sales_journeys set quote_id = new.id, updated_at = now() where id = v_id;
      perform public.journey_binding_resolved(v_id);
      v_quote := new.id;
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
drop trigger if exists journey_on_quote on public.quotes;
create trigger journey_on_quote after insert or update of status, customer_id, lead_id on public.quotes
  for each row execute function public.trg_journey_on_quote();

-- As in 20261230010000, and a quote keeps its customer once it is sent (its
-- acceptance link is out, and the content hash does not cover the customer):
-- only the customer its lead became, or its deal's customer, may be filled in.
create or replace function public.protect_quote()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_old uuid := coalesce(old.customer_id, old.lead_id); v_new uuid := coalesce(new.customer_id, new.lead_id);
begin
  if old.status <> 'draft' and new.currency is distinct from old.currency then
    raise exception 'The currency of a sent quote cannot be changed' using errcode = '55000';
  end if;
  if old.status = 'accepted' and row(new.status, new.company_id, new.title, new.lines, new.subtotal, new.vat_rate,
         new.vat_amount, new.total, new.valid_until, new.accepted_at)
     is distinct from row(old.status, old.company_id, old.title, old.lines, old.subtotal, old.vat_rate,
         old.vat_amount, old.total, old.valid_until, old.accepted_at) then
    raise exception 'The terms of an accepted quote cannot be changed' using errcode = '55000';
  end if;
  if old.status <> 'draft' and v_old is not null and v_new is distinct from v_old
     and not public.quote_customer_follows(v_old, v_new, old.deal_id) then
    if old.status = 'accepted' then
      raise exception 'The customer of an accepted quote cannot be changed' using errcode = '55000';
    end if;
    raise exception 'The customer of a sent quote cannot be changed' using errcode = '55000';
  end if;
  return new;
end; $$;
revoke all on function public.protect_quote() from public, anon, authenticated;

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
     and not public.journey_past_acceptance(stage)
  returning id into v_id;
  if v_id is not null then perform public.journey_binding_resolved(v_id); end if;
  select id into v_id from public.sales_journeys
   where company_id = _company_id and customer_id = coalesce(v_q.customer_id, v_q.lead_id) and quote_id = v_q.id;
  if v_id is not null then perform public.journey_apply_quote_sent(v_id, v_q.id); end if;
end; $$;
revoke all on function public.journey_deliver_quote(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.trg_journey_on_acceptance() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_customer uuid; v_id uuid; v_stage text; v_quote uuid;
begin
  select * into v_q from public.quotes where id = new.quote_id;
  v_customer := coalesce(v_q.customer_id, v_q.lead_id);
  if v_customer is null then return new; end if;
  v_id := public.journey_for_customer(v_q.company_id, v_customer, 'crm', 'accepted');
  -- Locked, so a concurrent quote cannot take the journey between this check and the bind.
  select stage, quote_id into v_stage, v_quote from public.sales_journeys where id = v_id for update;
  -- A journey without a quote, or still selling one the customer never got, takes the accepted one.
  if v_quote is null or (v_quote <> v_q.id and not public.journey_past_acceptance(v_stage) and public.journey_quote_replaceable(v_quote)) then
    update public.sales_journeys set quote_id = v_q.id, updated_at = now() where id = v_id;
    perform public.journey_binding_resolved(v_id);
    v_quote := v_q.id;
  end if;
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

-- The side effects the conductor asks for, re-checked under lock. Each keeps its
-- previous body and result; _journey_id and _customer_id are new, default to
-- null (nothing extra checked), and come last so positional callers still work.
-- The old signatures are dropped so no call can be ambiguous.
drop function if exists public.ai_send_quote(uuid,uuid,text,uuid,integer);
create function public.ai_send_quote(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30,
  _journey_id uuid default null, _customer_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  perform public.journey_assert_binding(_company_id, _journey_id, _customer_id, v_q);
  if v_q.status = 'sent' then
    return jsonb_build_object('sent', true, 'replay', true, 'quote_id', v_q.id);
  end if;
  if v_q.status <> 'draft' then raise exception 'Only a draft quote can be sent' using errcode = '55000'; end if;
  if v_q.valid_until is not null and v_q.valid_until < current_date then raise exception 'The quote has expired' using errcode = '55000'; end if;
  -- Transaction-local: the journey waits for journey_quote_delivered.
  perform set_config('journey.quote_mail_pending', v_q.id::text, true);
  update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()), version = version + 1, updated_at = now()
   where id = v_q.id returning * into v_q;
  perform set_config('journey.quote_mail_pending', '', true);
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  return jsonb_build_object('sent', true, 'quote_id', v_q.id, 'total', v_q.total, 'link_id', v_link.id, 'expires_at', v_link.expires_at);
end; $$;
revoke all on function public.ai_send_quote(uuid,uuid,text,uuid,integer,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_send_quote(uuid,uuid,text,uuid,integer,uuid,uuid) to service_role;

drop function if exists public.ai_prepare_quote_delivery(uuid,uuid,text,uuid,integer);
create function public.ai_prepare_quote_delivery(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30,
  _journey_id uuid default null, _customer_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  perform public.journey_assert_binding(_company_id, _journey_id, _customer_id, v_q);
  if v_q.status <> 'draft' then raise exception 'Only a draft quote can be prepared' using errcode = '55000'; end if;
  if v_q.valid_until is not null and v_q.valid_until < current_date then raise exception 'The quote has expired' using errcode = '55000'; end if;
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  update public.quote_acceptance_links set pending_delivery = true where id = v_link.id;
  return jsonb_build_object('quote_id', v_q.id, 'total', v_q.total, 'link_id', v_link.id, 'expires_at', v_link.expires_at);
end; $$;
revoke all on function public.ai_prepare_quote_delivery(uuid,uuid,text,uuid,integer,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_prepare_quote_delivery(uuid,uuid,text,uuid,integer,uuid,uuid) to service_role;

drop function if exists public.ai_reissue_quote_link(uuid,uuid,text,uuid,integer);
create function public.ai_reissue_quote_link(_company_id uuid, _quote_id uuid, _token_hash text, _actor uuid, _valid_days integer default 30,
  _journey_id uuid default null, _customer_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_link public.quote_acceptance_links;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Token hash must be sha256 hex' using errcode = '22023'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  perform public.journey_assert_binding(_company_id, _journey_id, _customer_id, v_q);
  if v_q.status <> 'sent' then raise exception 'Only a sent quote gets a new link' using errcode = '55000'; end if;
  v_link := public.issue_quote_link_internal(v_q, _token_hash, _valid_days, _actor);
  return jsonb_build_object('link_id', v_link.id, 'quote_id', v_q.id);
end; $$;
revoke all on function public.ai_reissue_quote_link(uuid,uuid,text,uuid,integer,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_reissue_quote_link(uuid,uuid,text,uuid,integer,uuid,uuid) to service_role;

-- As in 20261230010000; a replay still returns the quote's invoice. With a
-- journey given, the binding is checked first, also for a replay.
drop function if exists public.ai_invoice_from_quote(uuid,uuid,uuid,integer);
create function public.ai_invoice_from_quote(_company_id uuid, _quote_id uuid, _actor uuid, _due_days integer default 14,
  _journey_id uuid default null, _customer_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_customer uuid; v_invoice uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  perform public.journey_assert_binding(_company_id, _journey_id, _customer_id, v_q);
  if v_q.converted_invoice_id is not null then
    return jsonb_build_object('invoice_id', v_q.converted_invoice_id, 'replay', true);
  end if;
  if v_q.status <> 'accepted' or not exists (select 1 from public.quote_acceptances a where a.quote_id = v_q.id) then
    raise exception 'Only a documented acceptance creates an invoice' using errcode = '55000';
  end if;
  v_customer := coalesce(v_q.customer_id, v_q.lead_id);
  -- A blank number is assigned by trg_assign_invoice_number.
  insert into public.invoices(company_id, customer_id, invoice_number, amount, currency, status, due_date, notes, created_by, lines,
                              subtotal, vat_rate, vat_amount, quote_id)
  values (_company_id, v_customer, '', v_q.total, v_q.currency, 'draft',
          current_date + greatest(1, least(coalesce(_due_days, 14), 90)), v_q.notes, _actor, v_q.lines,
          v_q.subtotal, v_q.vat_rate, v_q.vat_amount, v_q.id)
  returning id into v_invoice;
  update public.quotes set converted_invoice_id = v_invoice, customer_id = v_customer, version = version + 1, updated_at = now()
   where id = v_q.id;
  return jsonb_build_object('invoice_id', v_invoice, 'amount', v_q.total);
end; $$;
revoke all on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer,uuid,uuid) to service_role;
