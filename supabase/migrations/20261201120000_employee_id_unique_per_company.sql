-- Employee numbers (EMP-001, EMP-002, ...) are counted per company, but were
-- unique across the whole platform. A company whose next number was already
-- used by another company could not create employees (23505).
--
-- The old rule is stricter than the new one, so existing rows always satisfy
-- the new index. It is created before the old rules are dropped, so the table
-- is never without a uniqueness rule. Nothing is deleted or renumbered.

CREATE UNIQUE INDEX IF NOT EXISTS employee_profiles_company_employee_id_key
  ON public.employee_profiles (company_id, employee_id);

ALTER TABLE public.employee_profiles
  DROP CONSTRAINT IF EXISTS employee_profiles_employee_id_key;

DROP INDEX IF EXISTS public.idx_employee_profiles_employee_id;
