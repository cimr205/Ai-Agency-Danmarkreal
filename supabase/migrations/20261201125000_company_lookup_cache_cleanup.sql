-- Cached company lookups can include names of owners and management, which is
-- personal data. Expired rows were only deleted when a new lookup was cached,
-- so without new lookups they could stay forever. Delete them on a schedule.
--
-- cron.schedule() with a job name replaces an existing job with that name, so
-- this is safe to run again.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

SELECT cron.schedule(
  'company-lookup-cache-cleanup',
  '*/15 * * * *',
  $$DELETE FROM public.company_lookup_cache WHERE expires_at < now()$$
);

COMMENT ON TABLE public.company_lookup_cache IS
  'Short-lived registry lookups. May contain names of owners and management. Expired rows are deleted every 15 minutes by the cron job company-lookup-cache-cleanup.';
