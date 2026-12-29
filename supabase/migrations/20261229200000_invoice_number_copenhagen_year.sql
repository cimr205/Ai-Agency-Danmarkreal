-- The invoice number's year must be the Danish calendar year. The database runs
-- in UTC, so between 00:00 and 01:00 (02:00 in summer time) Danish time on
-- 1 January, now() is still in the old year.

CREATE OR REPLACE FUNCTION public.invoice_year(_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$ SELECT to_char(_at AT TIME ZONE 'Europe/Copenhagen', 'YYYY') $$;

REVOKE ALL ON FUNCTION public.invoice_year(timestamptz) FROM PUBLIC, anon, authenticated;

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
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.company_id::text));

  current_year := public.invoice_year(now());
  SELECT COALESCE(MAX(substring(invoice_number from '\d+$')::integer), 0) INTO max_seq
  FROM public.invoices
  WHERE company_id = NEW.company_id
    AND invoice_number ~ ('^' || current_year || '-\d+$');

  NEW.invoice_number := current_year || '-' || lpad((max_seq + 1)::text, greatest(4, length((max_seq + 1)::text)), '0');
  RETURN NEW;
END;
$$;

-- The preview shown in the UI must agree with the number actually assigned.
CREATE OR REPLACE FUNCTION public.generate_invoice_number(_company_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  current_year text;
  max_seq integer;
BEGIN
  IF get_user_company_id(auth.uid()) IS DISTINCT FROM _company_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  current_year := public.invoice_year(now());
  SELECT COALESCE(MAX(substring(invoice_number from '\d+$')::integer), 0) INTO max_seq
  FROM public.invoices
  WHERE company_id = _company_id
    AND invoice_number ~ ('^' || current_year || '-\d+$');

  RETURN current_year || '-' || lpad((max_seq + 1)::text, greatest(4, length((max_seq + 1)::text)), '0');
END;
$$;
