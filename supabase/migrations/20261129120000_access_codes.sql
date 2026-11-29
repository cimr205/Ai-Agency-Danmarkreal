-- Access codes: a company owner/admin can redeem a code for full access
-- without Stripe (redeem-access-code edge function).
--
-- The valid codes are NOT stored here (the repo is public). The edge function
-- compares a SHA-256 of the entered code against the ACCESS_CODE_SHA256
-- function secret. These tables only record attempts (for rate limiting) and
-- redemptions (for auditing). Both are written by the service role only.

CREATE TABLE IF NOT EXISTS public.access_code_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  success boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS access_code_attempts_user_time
  ON public.access_code_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS access_code_attempts_company_time
  ON public.access_code_attempts (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.access_code_redemptions (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  code_fingerprint text NOT NULL, -- first 8 hex chars of the hash, to tell codes apart
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.access_code_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_code_redemptions ENABLE ROW LEVEL SECURITY;
-- No policies: browsers get nothing; the service role bypasses RLS.
REVOKE ALL ON public.access_code_attempts FROM anon, authenticated;
REVOKE ALL ON public.access_code_redemptions FROM anon, authenticated;
