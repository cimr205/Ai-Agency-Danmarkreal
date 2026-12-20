# Workflow scheduler deployment

The durable worker is drained every five minutes by `.github/workflows/workflow-scheduler.yml`.
Both the scheduler and backend deployment derive the production project from `project_id` in `supabase/config.toml`, using `scripts/supabase-project-ref.sh`. The scheduler calls `/functions/v1/workflow-runner` and `/functions/v1/social-status-sync` on that project's Supabase URL; the legacy `WORKFLOW_DRAIN_URL` and `SOCIAL_STATUS_SYNC_URL` GitHub secrets are no longer used.

## After changing Supabase projects

1. Confirm the new project's schema, migration history, user/data migration (if required), RLS, Edge Functions, and storage before moving traffic. Back up existing data; do not overwrite a populated database to fix a configuration error.
2. Update `project_id`, Vercel's Supabase CSP allowlist and frontend environment (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`), and the Growth OS Railway service (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) together.
3. Configure GitHub Actions `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` for the new project; the deployment fails explicitly if either is missing.
4. Configure the same high-entropy `WORKFLOW_DRAIN_SECRET` in the new project's Edge Function secrets and GitHub Actions. Configure `SOCIAL_CRON_SECRET` in both for social sync. Never use the service-role key as either scheduler secret.
5. Check the other Edge Function secrets, OAuth redirect URLs, webhooks, auth settings and integrations against the new project. Reconnect customer accounts where required.
6. Verify that migrations and Edge Functions actually execute successfully in the deploy job (not skipped), then run the scheduler and confirm both jobs reach the new project and receive success responses. Confirm a test workflow is processed exactly once before enabling production automation.

The scheduler has a non-overlapping GitHub concurrency group, three bounded HTTP retries for the workflow drain, and a stable worker identifier per run. Database leases and side-effect receipts remain the authoritative concurrency and idempotency controls.
