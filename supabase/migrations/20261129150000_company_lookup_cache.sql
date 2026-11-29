-- Shared cache for the central company lookup (cvr-search edge function and
-- _shared/companyLookup.ts). Provider quotas are shared by the whole platform
-- and edge isolates are short-lived, so an in-memory cache is not enough.
--
-- Holds public company registry data and "source paused until" markers only.
-- There is no tenant data here, which is why there is no company_id. Rows are
-- short-lived and expired rows are removed on write.

CREATE TABLE IF NOT EXISTS public.company_lookup_cache (
  cache_key text PRIMARY KEY,
  payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS company_lookup_cache_expires_at
  ON public.company_lookup_cache (expires_at);

ALTER TABLE public.company_lookup_cache ENABLE ROW LEVEL SECURITY;
-- No policies: browsers get nothing; the service role bypasses RLS.
REVOKE ALL ON public.company_lookup_cache FROM anon, authenticated;
