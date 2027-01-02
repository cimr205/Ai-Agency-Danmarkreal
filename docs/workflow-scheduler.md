# Workflow scheduler deployment

The database times the background jobs with `pg_cron` (migration `20270101220000_pg_cron_scheduler.sql`):
workflow drain, sales journeys, calendar sync, mission research and Meta sync every five minutes, and the
sales engine's maintenance hourly. It calls the edge functions with its own secret, generated in Vault.
GitHub starts scheduled workflows hours late, so `.github/workflows/workflow-scheduler.yml` only times the jobs
that can wait (social status, Gmail watches, campaign mail when enabled) and checks the database scheduler.

## Turning it on, and off

The jobs send nothing until Vault holds the functions URL. Set it once, after the migration and the functions
are deployed (never in a CI, local or preview database):

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'scheduler_base_url');
```

Off again: `delete from vault.secrets where name = 'scheduler_base_url';`. One job only:
`select cron.unschedule('scheduler-journeys');`. Run one by hand from the Actions tab.

Results are in `private.scheduler_runs` (seven days). A job without a successful answer lately turns the
GitHub job `scheduler-health` red. Meta sync answers before it has finished; see `meta_connections.status`.

Both the scheduler and backend deployment derive the production project from `project_id` in `supabase/config.toml`, using `scripts/supabase-project-ref.sh`. The scheduler calls `/functions/v1/workflow-runner` and `/functions/v1/social-status-sync` on that project's Supabase URL; the legacy `WORKFLOW_DRAIN_URL` and `SOCIAL_STATUS_SYNC_URL` GitHub secrets are no longer used.

## After changing Supabase projects

1. Confirm the new project's schema, migration history, user/data migration (if required), RLS, Edge Functions, and storage before moving traffic. Back up existing data; do not overwrite a populated database to fix a configuration error.
2. Update `project_id`, Vercel's Supabase CSP allowlist and frontend environment (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`), and the Growth OS Railway service (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) together.
3. Configure GitHub Actions `SUPABASE_ACCESS_TOKEN` for the new project; the deployment fails explicitly if it is missing.
4. Configure the same high-entropy `WORKFLOW_DRAIN_SECRET` in the new project's Edge Function secrets and GitHub Actions. Configure `SOCIAL_CRON_SECRET` in both for social sync. Never use the service-role key as either scheduler secret.
5. Check the other Edge Function secrets, OAuth redirect URLs, webhooks, auth settings and integrations against the new project. Reconnect customer accounts where required.
6. Verify that migrations and Edge Functions actually execute successfully in the deploy job (not skipped), then run the scheduler and confirm both jobs reach the new project and receive success responses. Confirm a test workflow is processed exactly once before enabling production automation.

Database leases and side-effect receipts remain the authoritative concurrency and idempotency controls.
