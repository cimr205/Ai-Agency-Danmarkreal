-- Already applied in production under this version; recovered from the history table.
-- The hourly job is commented out: it posts to a retired project and no longer
-- exists in production (cron.job), so a fresh database must not schedule it.
-- select cron.schedule(
--   'seo-autopilot-hourly',
--   '7 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://vbxlpxhvojlaisxcipyh.supabase.co/functions/v1/seo-autopilot',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'seo_autopilot_cron_secret')
--     ),
--     body := '{"action":"run","trigger":"cron"}'::jsonb,
--     timeout_milliseconds := 10000
--   );
--   $$
-- );

create or replace function public.seo_autopilot_cron_secret_matches(candidate text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select decrypted_secret = candidate from vault.decrypted_secrets where name = 'seo_autopilot_cron_secret'),
    false
  );
$$;

revoke all on function public.seo_autopilot_cron_secret_matches(text) from public, anon, authenticated;
grant execute on function public.seo_autopilot_cron_secret_matches(text) to service_role;
