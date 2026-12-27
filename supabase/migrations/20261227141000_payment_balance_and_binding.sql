-- 1. Payment links ask for what is still owed, not the invoice total.
-- 2. A reversed payment reopens the invoice; restoring one is checked again.
-- 3. A second invoice no longer takes over a journey's open payment.
--
-- Rollback: recreate create_invoice_payment_reference and
-- resolve_invoice_payment_reference (20260913000001), the payment trigger
-- functions (20261227121000), trg_journey_on_invoice and
-- journey_transition_allowed (20261223100000);
-- drop trigger reopen_invoice_on_payment_change on payments; drop functions
-- reopen_invoice_on_payment_change() and invoice_outstanding(uuid); drop
-- column invoice_payment_references.amount.

create or replace function public.invoice_outstanding(_invoice_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when i.status::text = 'cancelled' or i.voided_at is not null then 0 else
         greatest(i.amount - coalesce((select sum(p.amount) from public.payments p
           where p.invoice_id = i.id and p.status = 'completed' and p.reversed_at is null), 0), 0) end
    from public.invoices i where i.id = _invoice_id;
$$;
revoke all on function public.invoice_outstanding(uuid) from public, anon, authenticated;
grant execute on function public.invoice_outstanding(uuid) to service_role;

alter table public.invoice_payment_references add column if not exists amount numeric;

create or replace function public.create_invoice_payment_reference(
  p_invoice_id uuid,p_token_hash text,p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_company uuid:=public.get_user_company_id(auth.uid()); v_invoice public.invoices%rowtype; v_id uuid; v_due numeric;
begin
  if auth.uid() is null or v_company is null then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_expires_at<=now() or p_expires_at>now()+interval '25 hours' then raise exception 'Invalid reference lifetime' using errcode='22023'; end if;
  select * into v_invoice from public.invoices where id=p_invoice_id and company_id=v_company for update;
  if not found then raise exception 'Invoice not found' using errcode='P0002'; end if;
  if v_invoice.status::text in ('paid','cancelled') or v_invoice.voided_at is not null then raise exception 'Invoice is not payable' using errcode='55000'; end if;
  v_due := public.invoice_outstanding(p_invoice_id);
  if coalesce(v_due,0) <= 0 then raise exception 'Invoice is not payable' using errcode='55000'; end if;
  insert into public.invoice_payment_references(company_id,invoice_id,token_hash,expires_at,created_by,amount)
    values(v_company,p_invoice_id,p_token_hash,p_expires_at,auth.uid(),v_due) returning id into v_id;
  return jsonb_build_object('reference_id',v_id,'invoice_id',v_invoice.id,'invoice_number',v_invoice.invoice_number,
    'amount',v_due,'company_id',v_company,'expires_at',p_expires_at);
end; $$;

create or replace function public.resolve_invoice_payment_reference(p_token_hash text,p_session_id text)
returns table(reference_id uuid,company_id uuid,invoice_id uuid,amount numeric)
language plpgsql security definer set search_path=public as $$
begin
  if auth.role()<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  return query select r.id,r.company_id,r.invoice_id,coalesce(r.amount,i.amount)
    from public.invoice_payment_references r join public.invoices i on i.id=r.invoice_id and i.company_id=r.company_id
    where r.token_hash=p_token_hash and r.expires_at>now() and r.consumed_at is null
      and (r.stripe_checkout_session_id is null or r.stripe_checkout_session_id=p_session_id)
      and i.status::text not in ('paid','cancelled') and i.voided_at is null
    for update of r;
end; $$;

-- Restoring a reversal is a financial change too; a reversed row is not money.
create or replace function public.prevent_payment_after_invoice_settled()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  invoice_status text; invoice_amount numeric; other_paid numeric;
  is_reversal_change boolean; is_financial_change boolean;
begin
  if new.amount <= 0 then raise exception 'Payment amount must be positive' using errcode = '22023'; end if;
  is_reversal_change := tg_op = 'UPDATE'
    and (new.reversed_at is distinct from old.reversed_at or new.reversal_reason is distinct from old.reversal_reason);
  if is_reversal_change and auth.role() <> 'service_role' and not public.is_company_admin(auth.uid()) then
    raise exception 'Only a company admin can reverse a payment' using errcode = '42501';
  end if;
  is_financial_change := tg_op = 'INSERT'
    or new.status is distinct from old.status
    or new.amount is distinct from old.amount
    or new.invoice_id is distinct from old.invoice_id
    or new.reversed_at is distinct from old.reversed_at;
  if new.status = 'completed' and new.reversed_at is null and is_financial_change then
    select status, amount into invoice_status, invoice_amount
      from public.invoices where id = new.invoice_id for update;
    if invoice_status = 'cancelled' then
      raise exception 'Cannot record a payment against a cancelled invoice' using errcode = '23505';
    end if;
    select coalesce(sum(amount), 0) into other_paid from public.payments
     where invoice_id = new.invoice_id and status = 'completed' and reversed_at is null and id <> new.id;
    if invoice_amount is not null and (other_paid + new.amount) > invoice_amount then
      if other_paid >= invoice_amount then raise exception 'Invoice is already fully paid' using errcode = '23505'; end if;
      raise exception 'Payment exceeds remaining invoice balance' using errcode = '22003';
    end if;
  end if;
  return new;
end; $$;

-- An invoice stays paid only while payments cover it.
create or replace function public.reopen_invoice_on_payment_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  foreach v_id in array array[old.invoice_id, case when tg_op = 'UPDATE' then new.invoice_id end] loop
    continue when v_id is null;
    update public.invoices set status = 'sent', paid_at = null, updated_at = now()
     where id = v_id and status = 'paid' and public.invoice_outstanding(v_id) > 0;
  end loop;
  return null;
end; $$;
revoke all on function public.reopen_invoice_on_payment_change() from public, anon, authenticated;
drop trigger if exists reopen_invoice_on_payment_change on public.payments;
create trigger reopen_invoice_on_payment_change after update of reversed_at, status, amount, invoice_id or delete on public.payments
  for each row execute function public.reopen_invoice_on_payment_change();

-- Marking a partly paid invoice paid records the rest, not nothing.
create or replace function public.auto_create_payment_on_invoice_paid()
returns trigger language plpgsql security definer set search_path = public as $$
declare total_paid numeric;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    select coalesce(sum(amount), 0) into total_paid from public.payments
     where invoice_id = new.id and status = 'completed' and reversed_at is null;
    if total_paid < new.amount and auth.role() <> 'service_role' and not public.is_company_admin(auth.uid()) then
      raise exception 'Only a company admin can mark an invoice paid without a registered payment' using errcode = '42501';
    end if;
    if total_paid < new.amount then
      insert into public.payments (company_id, invoice_id, amount, status, payment_method, created_by, paid_at)
      values (new.company_id, new.id, new.amount - total_paid, 'completed', 'bank_transfer', new.created_by, coalesce(new.paid_at, now()));
    end if;
  end if;
  return new;
end; $$;

create or replace function public.journey_transition_allowed(_from text, _to text, _actor text)
returns boolean language sql immutable as $$
  select case
    when _from = _to then false
    -- Terminal for the AI. A new inquiry from the person reopens the dialogue.
    when _from in ('opted_out', 'disqualified', 'lost') then _to = 'responded' and _actor = 'customer'
    -- Only the invoice trigger reports this: the same invoice was paid again.
    when _from = 'refunded' then _to = 'paid' and _actor = 'provider'
    when _from = 'paid' then _to = 'refunded'
    when _from in ('rejected', 'expired') then _to in ('negotiating', 'quote_draft', 'quote_sent', 'accepted', 'lost')
                                              or (_to = 'responded' and _actor = 'customer')
    when _from = 'payment_failed' then _to in ('payment_pending', 'paid', 'lost')
    when _to in ('disqualified', 'opted_out', 'lost') then true
    when _to in ('rejected', 'expired') then _from in ('quote_sent', 'negotiating')
    when _to = 'payment_failed' then _from in ('invoiced', 'payment_pending')
    when _to = 'refunded' then false
    -- A revised quote during negotiation is part of negotiating, not a step back.
    else public.journey_stage_rank(_to) > public.journey_stage_rank(_from)
  end;
$$;

-- A journey follows one invoice until that invoice is settled or cancelled.
create or replace function public.trg_journey_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_invoice uuid; v_current text; v_stage text;
begin
  select id, invoice_id, stage into v_id, v_invoice, v_stage from public.sales_journeys
   where company_id = new.company_id and customer_id = new.customer_id for update;
  if v_id is null then return new; end if;
  if tg_op = 'INSERT' then
    -- A finished sale keeps the invoice it was about; a new one is just finance.
    if v_stage in ('paid', 'refunded') and v_invoice is not null then return new; end if;
    if v_invoice is not null then
      select status::text into v_current from public.invoices where id = v_invoice;
      if v_current is not null and v_current not in ('paid', 'cancelled') then return new; end if;
    end if;
    update public.sales_journeys
       set invoice_id = new.id, needs = needs - 'payment_ref' - 'payment_provider' - 'payment_amount' - 'payment_invoice_id', updated_at = now()
     where id = v_id;
    perform public.journey_apply(v_id, 'invoiced', 'invoice.created', 'ai', jsonb_build_object('ref', 'invoice:' || new.id));
  elsif new.status::text is distinct from old.status::text and new.id = v_invoice then
    if new.status::text = 'paid' then
      -- Paid means a completed payment row made the invoice paid; nothing else sets it.
      perform public.journey_apply(v_id, 'paid', 'payment.completed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id, 'amount', new.amount));
    elsif old.status::text = 'paid' then
      perform public.journey_apply(v_id, 'refunded', 'payment.reversed', 'provider', jsonb_build_object('ref', 'invoice:' || new.id));
    end if;
  end if;
  return new;
end; $$;
