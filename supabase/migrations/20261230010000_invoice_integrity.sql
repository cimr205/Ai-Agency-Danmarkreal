-- Issued invoices and booked payments are accounting records.
--   DATA-1: an admin could delete any invoice, and its payments went with it.
--   DATA-2: any member could rewrite an issued invoice, or write payment rows.
--   DATA-3: AI invoices were numbered outside the consecutive series.
--   DATA-4: a quote's currency was lost on the way to the payment.
--
-- A draft stays editable and deletable. Deleting a whole company still removes
-- its invoices: the guards stand aside once the company row is gone.
-- Existing numbers (including earlier AI-... ones) and amounts are not touched.
--
-- Rollback: drop the triggers trg_protect_invoice, trg_protect_payment,
-- trg_inherit_quote_currency and trg_inherit_invoice_currency and their
-- functions; recreate the two payments policies (20260812000008),
-- ai_invoice_from_quote (20261223110000), get_quote_by_token and
-- quote_content_hash (20261222180000), trg_checkouts_on_invoice and
-- reserve/attach/invalidate_invoice_checkout (20261228120000, after dropping the
-- five-argument reserve); drop triggers trg_protect_quote and
-- trg_stamp_acceptance_currency. Deploy the previous edge functions first.
-- The currency columns can stay.

-- ── Currency ────────────────────────────────────────────────────────────────
alter table public.quotes add column if not exists currency text not null default 'DKK'
  check (currency ~ '^[A-Z]{3}$');
alter table public.invoices add column if not exists currency text not null default 'DKK'
  check (currency ~ '^[A-Z]{3}$');

-- Quotes made from a priced offer carried that offer's currency only in the
-- response to the caller. Restore it on drafts alone: a sent or accepted quote
-- was shown and agreed as DKK, and the offer may have changed since.
update public.quotes q set currency = o.currency
  from public.tenant_offers o
 where o.company_id = q.company_id and o.id::text = q.lines -> 0 ->> 'offer_id'
   and q.status = 'draft' and q.currency = 'DKK' and o.currency <> 'DKK';
-- Only drafts follow. An issued invoice was shown and collected as DKK.
update public.invoices i set currency = q.currency
  from public.quotes q
 where q.id = i.quote_id and q.company_id = i.company_id
   and i.status::text = 'draft' and i.currency is distinct from q.currency;

create or replace function public.inherit_quote_currency()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.currency := coalesce((select o.currency from public.tenant_offers o
    where o.company_id = new.company_id and o.id::text = new.lines -> 0 ->> 'offer_id'), new.currency);
  return new;
end; $$;
revoke all on function public.inherit_quote_currency() from public, anon, authenticated;
drop trigger if exists trg_inherit_quote_currency on public.quotes;
create trigger trg_inherit_quote_currency before insert on public.quotes
  for each row execute function public.inherit_quote_currency();

create or replace function public.inherit_invoice_currency()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null then
    new.currency := coalesce((select q.currency from public.quotes q
      where q.id = new.quote_id and q.company_id = new.company_id), new.currency);
  end if;
  return new;
end; $$;
revoke all on function public.inherit_invoice_currency() from public, anon, authenticated;
drop trigger if exists trg_inherit_invoice_currency on public.invoices;
create trigger trg_inherit_invoice_currency before insert on public.invoices
  for each row execute function public.inherit_invoice_currency();

-- A draft whose currency changes must not keep an open link in the old one.
-- The links remember their currency. Rollout: this migration runs while the
-- previous edge functions are still live, and they call with four arguments.
-- The app's previous create-invoice-checkout asks Stripe for DKK whatever the
-- invoice says, so without a declared currency it gets no link for another one.
-- The engine already uses the invoice's currency.
-- invoices had no currency before this migration: every existing link is DKK.
alter table public.invoice_checkouts add column if not exists currency text not null default 'DKK';
update public.invoice_checkouts c set state = case c.state when 'open' then 'closing' else 'closed' end, updated_at = now()
  from public.invoices i where i.id = c.invoice_id and i.currency <> c.currency and c.state in ('creating', 'open');

drop function if exists public.reserve_invoice_checkout(uuid,uuid,text,text);
-- _currency: what the caller will ask Stripe for.
create or replace function public.reserve_invoice_checkout(_company_id uuid, _invoice_id uuid, _origin text, _account text, _currency text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row public.invoice_checkouts; v_due numeric; v_currency text; v_id uuid; v_expires timestamptz := now() + interval '23 hours';
begin
  select currency into v_currency from public.invoices where id = _invoice_id and company_id = _company_id for update;
  if not found then return jsonb_build_object('status', 'unpayable'); end if;
  if v_currency is distinct from coalesce(upper(_currency), case when _origin = 'app' then 'DKK' else v_currency end) then
    return jsonb_build_object('status', 'unpayable');
  end if;
  v_due := public.invoice_outstanding(_invoice_id);

  update public.invoice_checkouts set state = 'closed', updated_at = now()
   where invoice_id = _invoice_id and state <> 'closed'
     and state = 'creating' and created_at < now() - interval '2 minutes';
  select * into v_row from public.invoice_checkouts where invoice_id = _invoice_id and state <> 'closed';
  if found then
    if v_row.state = 'creating' then return jsonb_build_object('status', 'busy'); end if;
    if v_row.state = 'open' and v_row.origin = _origin and v_row.account = _account and v_row.amount = v_due
       and v_row.currency = v_currency and v_row.expires_at > now() + interval '1 hour' then
      return jsonb_build_object('status', 'reuse', 'id', v_row.id, 'session_id', v_row.session_id, 'url', v_row.url,
        'account', v_row.account, 'amount', v_row.amount, 'expires_at', v_row.expires_at);
    end if;
    update public.invoice_checkouts set state = 'closing', updated_at = now() where id = v_row.id;
    return jsonb_build_object('status', 'close', 'id', v_row.id, 'session_id', v_row.session_id, 'account', v_row.account);
  end if;

  if coalesce(v_due, 0) <= 0 then return jsonb_build_object('status', 'unpayable'); end if;
  insert into public.invoice_checkouts(company_id, invoice_id, origin, account, amount, currency, expires_at)
    values (_company_id, _invoice_id, _origin, _account, v_due, v_currency, v_expires) returning id into v_id;
  return jsonb_build_object('status', 'create', 'id', v_id, 'amount', v_due, 'account', _account, 'expires_at', v_expires);
end; $$;
revoke all on function public.reserve_invoice_checkout(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.reserve_invoice_checkout(uuid,uuid,text,text,text) to service_role;

create or replace function public.attach_invoice_checkout(_id uuid, _session_id text, _url text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_row public.invoice_checkouts; v_currency text; v_ok boolean;
begin
  select * into v_row from public.invoice_checkouts where id = _id;
  if not found then return false; end if;
  select currency into v_currency from public.invoices where id = v_row.invoice_id for update;
  select * into v_row from public.invoice_checkouts where id = _id for update;
  v_ok := v_row.state = 'creating' and public.invoice_outstanding(v_row.invoice_id) = v_row.amount
          and v_currency = v_row.currency;
  update public.invoice_checkouts set session_id = _session_id, url = _url,
     state = case when v_ok then 'open' when state = 'closed' then 'closed' else 'closing' end, updated_at = now() where id = _id;
  return coalesce(v_ok, false);
end; $$;

create or replace function public.invalidate_invoice_checkouts(_invoice_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.invoice_checkouts c set
    state = case c.state when 'open' then 'closing' else 'closed' end, claimed_until = null, updated_at = now()
  where c.invoice_id = _invoice_id and c.state in ('creating', 'open')
    and (c.amount is distinct from nullif(coalesce(public.invoice_outstanding(_invoice_id), 0), 0)
         or exists (select 1 from public.invoices i where i.id = _invoice_id and i.currency is distinct from c.currency));
$$;

drop trigger if exists trg_checkouts_on_invoice on public.invoices;
create trigger trg_checkouts_on_invoice after update of status, amount, currency, voided_at or delete on public.invoices
  for each row execute function public.trg_checkouts_on_invoice();

-- ── Accepted terms ──────────────────────────────────────────────────────────
-- Once a quote leaves draft its currency is fixed; once accepted, so is
-- everything the customer agreed to.
create or replace function public.protect_quote()
returns trigger language plpgsql security definer set search_path = public as $$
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
  return new;
end; $$;
revoke all on function public.protect_quote() from public, anon, authenticated;
drop trigger if exists trg_protect_quote on public.quotes;
create trigger trg_protect_quote before update on public.quotes
  for each row execute function public.protect_quote();

-- New acceptance evidence covers the currency. DKK hashes exactly as before, so
-- links already sent (all shown as DKK) keep working.
create or replace function public.quote_content_hash(_q public.quotes)
returns text language sql immutable set search_path = public as $$
  select encode(extensions.digest(
    coalesce(_q.lines::text, '') || '|' || coalesce(_q.subtotal::text, '') || '|' || coalesce(_q.vat_amount::text, '') || '|' ||
    coalesce(_q.total::text, '') || '|' || coalesce(_q.valid_until::text, '') || '|' || coalesce(_q.title, '') ||
    case when _q.currency <> 'DKK' then '|' || _q.currency else '' end, 'sha256'), 'hex');
$$;

-- Null on acceptances made before this migration: those were shown as DKK.
alter table public.quote_acceptances add column if not exists currency text;
create or replace function public.stamp_acceptance_currency()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.currency := (select q.currency from public.quotes q where q.id = new.quote_id);
  return new;
end; $$;
revoke all on function public.stamp_acceptance_currency() from public, anon, authenticated;
drop trigger if exists trg_stamp_acceptance_currency on public.quote_acceptances;
create trigger trg_stamp_acceptance_currency before insert on public.quote_acceptances
  for each row execute function public.stamp_acceptance_currency();

-- ── Invoices ────────────────────────────────────────────────────────────────
-- auth.uid() is null for the service role (webhook, sync, engine). The rules
-- about who may decide apply to signed-in users; the record rules to everyone.
create or replace function public.protect_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_member boolean := auth.uid() is not null and not public.is_company_admin(auth.uid());
begin
  if tg_op = 'INSERT' then
    if v_member and new.status::text in ('paid', 'cancelled') then
      raise exception 'Only a company admin can create a paid or cancelled invoice' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if exists (select 1 from public.companies where id = old.company_id)
       and (old.status::text <> 'draft' or old.voided_at is not null
            or exists (select 1 from public.payments where invoice_id = old.id and status::text = 'completed')) then
      raise exception 'An issued invoice cannot be deleted; cancel or credit it instead' using errcode = '55000';
    end if;
    return old;
  end if;

  if old.status::text <> 'draft' then
    if new.status::text = 'draft' then
      raise exception 'An issued invoice cannot go back to draft' using errcode = '55000';
    end if;
    if row(new.company_id, new.customer_id, new.invoice_number, new.amount, new.currency, new.subtotal, new.vat_rate,
           new.vat_amount, new.vat_note, new.customer_country, new.customer_type, new.lines, new.issued_at,
           new.created_by, new.created_at)
       is distinct from
       row(old.company_id, old.customer_id, old.invoice_number, old.amount, old.currency, old.subtotal, old.vat_rate,
           old.vat_amount, old.vat_note, old.customer_country, old.customer_type, old.lines, old.issued_at,
           old.created_by, old.created_at)
       -- quote_id is only ever cleared, by the quote's own deletion.
       or (new.quote_id is distinct from old.quote_id and new.quote_id is not null) then
      raise exception 'The content of an issued invoice cannot be changed' using errcode = '55000';
    end if;
  end if;

  if old.status::text = 'cancelled' and new.status::text <> 'cancelled' then
    raise exception 'A cancelled invoice cannot be reopened' using errcode = '55000';
  end if;
  if old.voided_at is not null and row(new.voided_at, new.voided_by, new.void_reason)
       is distinct from row(old.voided_at, old.voided_by, old.void_reason) then
    raise exception 'A voided invoice cannot be changed' using errcode = '55000';
  end if;

  if auth.uid() is not null then
    if v_member and (new.voided_at is distinct from old.voided_at
                     or (new.status::text = 'cancelled' and old.status::text <> 'cancelled')) then
      raise exception 'Only a company admin can cancel an invoice' using errcode = '42501';
    end if;
    if new.status::text = 'cancelled' and old.status::text <> 'cancelled' and exists (
         select 1 from public.payments where invoice_id = old.id and status::text = 'completed' and reversed_at is null) then
      raise exception 'Reverse completed payments before voiding the invoice' using errcode = '55000';
    end if;
    -- A paid invoice reopens only when the payments no longer cover it.
    if old.status::text = 'paid' and new.status::text <> 'paid' and public.invoice_outstanding(old.id) <= 0 then
      raise exception 'A paid invoice stays paid while its payments cover it' using errcode = '55000';
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.protect_invoice() from public, anon, authenticated;
drop trigger if exists trg_protect_invoice on public.invoices;
create trigger trg_protect_invoice before insert or update or delete on public.invoices
  for each row execute function public.protect_invoice();

-- ── Payments ────────────────────────────────────────────────────────────────
-- A completed payment is corrected by reversing it, never by rewriting it.
create or replace function public.protect_payment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status::text = 'completed' and exists (select 1 from public.companies where id = old.company_id) then
      raise exception 'A completed payment cannot be deleted; reverse it instead' using errcode = '55000';
    end if;
    return old;
  end if;
  if old.status::text = 'completed' and row(new.company_id, new.invoice_id, new.amount, new.status, new.paid_at,
       new.payment_method, new.created_by, new.created_at, new.idempotency_key, new.external_reference)
     is distinct from row(old.company_id, old.invoice_id, old.amount, old.status, old.paid_at,
       old.payment_method, old.created_by, old.created_at, old.idempotency_key, old.external_reference) then
    raise exception 'A completed payment cannot be changed; reverse it instead' using errcode = '55000';
  end if;
  return new;
end; $$;
revoke all on function public.protect_payment() from public, anon, authenticated;
drop trigger if exists trg_protect_payment on public.payments;
create trigger trg_protect_payment before update or delete on public.payments
  for each row execute function public.protect_payment();

-- Members register money through register_invoice_payment(), which checks the
-- invoice and writes the activity log. Writing rows directly skipped both.
-- Admins keep UPDATE, which is how a payment is reversed.
drop policy if exists "Users can create payments in their company" on public.payments;
drop policy if exists "Users can update payments in their company" on public.payments;
drop policy if exists "Admins can update payments in their company" on public.payments;
create policy "Admins can update payments in their company" on public.payments for update to authenticated
  using (company_id = public.get_user_company_id(auth.uid()) and public.is_company_admin(auth.uid()))
  with check (company_id = public.get_user_company_id(auth.uid()) and public.is_company_admin(auth.uid()));

-- ── AI invoices join the normal number series ───────────────────────────────
create or replace function public.ai_invoice_from_quote(_company_id uuid, _quote_id uuid, _actor uuid, _due_days integer default 14)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_q public.quotes; v_customer uuid; v_invoice uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_q from public.quotes where id = _quote_id and company_id = _company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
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
revoke all on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.ai_invoice_from_quote(uuid,uuid,uuid,integer) to service_role;

-- The customer's acceptance page shows the quote's own currency.
create or replace function public.get_quote_by_token(_token_hash text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_link public.quote_acceptance_links; v_quote public.quotes; v_company text;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_link from public.quote_acceptance_links where token_hash = lower(_token_hash);
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  select * into v_quote from public.quotes where id = v_link.quote_id;
  select name into v_company from public.companies where id = v_link.company_id;
  return jsonb_build_object(
    'state', case
      when v_link.used_at is not null or v_quote.status = 'accepted' then 'accepted'
      when v_link.revoked_at is not null then 'replaced'
      when v_link.expires_at < now() or v_quote.status = 'expired' then 'expired'
      when v_quote.status <> 'sent' then 'unavailable'
      when v_quote.version <> v_link.quote_version or public.quote_content_hash(v_quote) <> v_link.content_hash then 'changed'
      else 'open' end,
    'company', v_company, 'title', v_quote.title, 'lines', v_quote.lines, 'subtotal', v_quote.subtotal,
    'vat_amount', v_quote.vat_amount, 'total', v_quote.total, 'valid_until', v_quote.valid_until,
    'currency', v_quote.currency);
end; $$;
revoke all on function public.get_quote_by_token(text) from public, anon, authenticated;
grant execute on function public.get_quote_by_token(text) to service_role;
