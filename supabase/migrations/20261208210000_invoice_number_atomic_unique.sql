-- Invoice numbers: make assignment atomic and enforce uniqueness.
--
-- Before this, the client called generate_invoice_number (MAX(seq)+1, no lock)
-- and then, in a SEPARATE request, inserted the invoice with that number.
-- There was no unique constraint on (company_id, invoice_number). Two invoices
-- created at nearly the same time in one company (two users, a double-submit,
-- or a retry) could both read the same MAX and both insert the same number —
-- a silent duplicate. Danish bookkeeping law (bogføringsloven) requires invoice
-- numbers to be unique and consecutive, so this is a data-integrity defect.
--
-- Fix: a BEFORE INSERT trigger assigns the number inside the same transaction
-- as the insert, holding a per-company advisory lock so concurrent inserts
-- serialise; a unique index is the hard backstop. generate_invoice_number is
-- kept only as a best-effort preview for the UI and is no longer authoritative.

-- 1. Hard guarantee: no two invoices in a company share a number.
--    (If this fails to create on an existing database, that database already
--    holds duplicate (company_id, invoice_number) rows that must be corrected
--    first — a pre-existing data-integrity problem this index surfaces.)
CREATE UNIQUE INDEX IF NOT EXISTS invoices_company_invoice_number_key
  ON public.invoices (company_id, invoice_number);

-- 2. Atomic assignment. Fills invoice_number only when the caller left it blank,
--    so an explicitly supplied number (e.g. an imported historical invoice) is
--    still honoured and still protected by the unique index above.
CREATE OR REPLACE FUNCTION public.assign_invoice_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  current_year text;
  max_seq integer;
BEGIN
  IF NEW.company_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF nullif(trim(coalesce(NEW.invoice_number, '')), '') IS NOT NULL THEN
    RETURN NEW; -- caller supplied a number; leave it, the unique index guards it
  END IF;

  -- Serialise number assignment per company for the life of this transaction,
  -- so two concurrent inserts cannot read the same MAX.
  PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.company_id::text));

  current_year := to_char(now(), 'YYYY');
  SELECT COALESCE(MAX(
    CASE
      WHEN invoice_number ~ ('^' || current_year || '-\d+$')
      THEN substring(invoice_number from '\d+$')::integer
      ELSE 0
    END
  ), 0) INTO max_seq
  FROM public.invoices
  WHERE company_id = NEW.company_id
    AND invoice_number LIKE current_year || '-%';

  NEW.invoice_number := current_year || '-' || lpad((max_seq + 1)::text, 4, '0');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_invoice_number ON public.invoices;
CREATE TRIGGER trg_assign_invoice_number
  BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.assign_invoice_number();

-- 3. quote_to_invoice: stop requiring the caller to pass a number. When it is
--    null/blank the trigger assigns it atomically inside this same transaction,
--    closing the quote-to-invoice race. A supplied number is still accepted.
CREATE OR REPLACE FUNCTION public.quote_to_invoice(
  p_quote_id uuid,
  p_invoice_number text DEFAULT NULL,
  p_due_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_quote public.quotes%rowtype;
  v_customer_id uuid;
  v_invoice_id uuid;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into v_quote from public.quotes where id = p_quote_id and company_id = v_company_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  if v_quote.converted_invoice_id is not null then
    return jsonb_build_object('quote_id', p_quote_id, 'invoice_id', v_quote.converted_invoice_id, 'idempotent_replay', true);
  end if;
  if v_quote.status <> 'accepted' then raise exception 'Only accepted quotes can become invoices' using errcode = '55000'; end if;

  v_customer_id := v_quote.customer_id;
  if v_customer_id is null and v_quote.deal_id is not null then
    select customer_id into v_customer_id from public.deals where id = v_quote.deal_id and company_id = v_company_id;
  end if;
  if v_customer_id is null and v_quote.lead_id is not null then
    select coalesce(converted_customer_id, case when record_type = 'customer' then id else null end)
    into v_customer_id from public.customers where id = v_quote.lead_id and company_id = v_company_id;
  end if;
  if v_customer_id is null then raise exception 'Quote has no billable customer' using errcode = '55000'; end if;

  insert into public.invoices (
    company_id, customer_id, invoice_number, amount, status, due_date, notes,
    created_by, lines, subtotal, vat_rate, vat_amount, quote_id
  ) values (
    v_company_id, v_customer_id, nullif(trim(coalesce(p_invoice_number, '')), ''), v_quote.total, 'draft', p_due_date,
    v_quote.notes, auth.uid(), v_quote.lines, v_quote.subtotal, v_quote.vat_rate,
    v_quote.vat_amount, v_quote.id
  ) returning id into v_invoice_id;

  update public.quotes set converted_invoice_id = v_invoice_id, customer_id = v_customer_id,
    version = version + 1, updated_at = now() where id = p_quote_id;
  return jsonb_build_object('quote_id', p_quote_id, 'invoice_id', v_invoice_id, 'idempotent_replay', false);
end;
$$;

REVOKE ALL ON FUNCTION public.quote_to_invoice(uuid, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_to_invoice(uuid, text, date) TO authenticated;
