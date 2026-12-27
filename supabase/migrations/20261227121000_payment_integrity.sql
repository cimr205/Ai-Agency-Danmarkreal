-- Payment rules held only in register_invoice_payment(). Any company member
-- could go around them through the REST API: overpay an invoice, reverse a
-- payment, or set an invoice to 'paid' and get a payment nobody made.
-- The triggers now enforce the same rules on every path.

-- trg_auto_updated_at sets updated_at on payments, but the column never
-- existed, so every UPDATE of a payment failed.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.prevent_payment_after_invoice_settled()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  invoice_status text;
  invoice_amount numeric;
  other_paid numeric;
  is_reversal_change boolean;
  is_financial_change boolean;
BEGIN
  IF NEW.amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be positive' USING ERRCODE = '22023';
  END IF;

  is_reversal_change := TG_OP = 'UPDATE'
    AND (NEW.reversed_at IS DISTINCT FROM OLD.reversed_at
         OR NEW.reversal_reason IS DISTINCT FROM OLD.reversal_reason);

  IF is_reversal_change
     AND auth.role() <> 'service_role'
     AND NOT public.is_company_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a company admin can reverse a payment' USING ERRCODE = '42501';
  END IF;

  is_financial_change := TG_OP = 'INSERT'
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id;

  IF NEW.status = 'completed' AND is_financial_change THEN
    SELECT status, amount INTO invoice_status, invoice_amount
    FROM public.invoices WHERE id = NEW.invoice_id FOR UPDATE;

    IF invoice_status = 'cancelled' THEN
      RAISE EXCEPTION 'Cannot record a payment against a cancelled invoice' USING ERRCODE = '23505';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO other_paid
    FROM public.payments
    WHERE invoice_id = NEW.invoice_id
      AND status = 'completed'
      AND reversed_at IS NULL
      AND id <> NEW.id;

    -- Compare the ledger, not invoices.status: marking an invoice paid sets the
    -- status first and then inserts the payment that explains it.
    IF invoice_amount IS NOT NULL AND (other_paid + NEW.amount) > invoice_amount THEN
      IF other_paid >= invoice_amount THEN
        RAISE EXCEPTION 'Invoice is already fully paid' USING ERRCODE = '23505';
      END IF;
      RAISE EXCEPTION 'Payment exceeds remaining invoice balance' USING ERRCODE = '22003';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- A reversed payment is not money received.
CREATE OR REPLACE FUNCTION public.auto_mark_invoice_paid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  total_paid numeric;
  invoice_amount numeric;
BEGIN
  SELECT COALESCE(SUM(amount), 0) INTO total_paid
  FROM public.payments
  WHERE invoice_id = NEW.invoice_id AND status = 'completed' AND reversed_at IS NULL;

  SELECT amount INTO invoice_amount FROM public.invoices WHERE id = NEW.invoice_id;

  IF total_paid > 0 AND total_paid >= invoice_amount THEN
    UPDATE public.invoices SET status = 'paid', paid_at = now()
    WHERE id = NEW.invoice_id AND status <> 'paid';
  END IF;
  RETURN NEW;
END;
$function$;

-- Marking an invoice paid without payments that cover it is an admin decision.
-- register_invoice_payment() inserts the payment first, so it is unaffected.
CREATE OR REPLACE FUNCTION public.auto_create_payment_on_invoice_paid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  total_paid numeric;
BEGIN
  IF NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid' THEN
    SELECT COALESCE(SUM(amount), 0) INTO total_paid
    FROM public.payments
    WHERE invoice_id = NEW.id AND status = 'completed' AND reversed_at IS NULL;

    IF total_paid < NEW.amount
       AND auth.role() <> 'service_role'
       AND NOT public.is_company_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Only a company admin can mark an invoice paid without a registered payment' USING ERRCODE = '42501';
    END IF;

    IF total_paid = 0 AND NEW.amount > 0 THEN
      INSERT INTO public.payments (company_id, invoice_id, amount, status, payment_method, created_by, paid_at)
      VALUES (NEW.company_id, NEW.id, NEW.amount, 'completed', 'bank_transfer', NEW.created_by, COALESCE(NEW.paid_at, now()));
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.auto_mark_invoice_paid() FROM authenticated, anon, public;
REVOKE EXECUTE ON FUNCTION public.auto_create_payment_on_invoice_paid() FROM authenticated, anon, public;
REVOKE EXECUTE ON FUNCTION public.prevent_payment_after_invoice_settled() FROM authenticated, anon, public;
