# QA fix log — branch qa/fix-batch-1 (2026-12-02)

Status legend: VERIFIED-LOCAL = reproduced before / passes after in an isolated local Postgres built from this repo's migrations. NOT DEPLOYED = nothing is in production. Browser retest is required before any issue is closed.

| Issue | Root cause (code-verified) | Fix | Evidence | Open |
|---|---|---|---|---|
| ISS-012 P1 | `get_dashboard_summary()` summed month/last-month/revenue over all invoice statuses; overdue used `status <> 'paid'`. Same pattern in `useClientGraph`, `ClientLedger`, `get_ambient_insights()` | migration `20261202170000`, `src/lib/invoiceStatus.ts`, `docs/qa/FINANCE_DEFINITIONS.md` | SQL test fails before (`monthValue delta expected 0 got 4629.38`), 10/10 pass after; ambient assertion fails on old function (3 vs 1); TS test 10/10 (node:test shim) | browser retest, vitest/tsc/lint/build, staging deploy |
| ISS-002 P2 | migration `20261028094320` re-created the function from the pre-scope body and removed the company/mailbox filters of `20261028000003` | migration `20261202171000` | SQL test: before `got 7 (other tenants leaked)`, after 1; tenant B sees 6 employees / 3 unread | confirm live account is system_admin; browser retest |
| ISS-001 P2 | Two unrelated Gmail connections: Connected apps/Kontrolrum uses Composio (`integrations`, per company); Smart Indbakke uses Google OAuth (`email_accounts`, per user, `gmail-oauth-callback`). No code writes one from the other. The Gmail card also advertised "Indbakke · Email · Tråde", which it never powered | UI made truthful, NO merge (product decision below): card text now "Workflows · AI-actions"; both dialog states show a note that Smart Indbakke has its own personal connection, with a link. `src/lib/gmailConnection.ts`, `ConnectedAppsPage.tsx` | `src/test/gmail-connection.test.ts`: 2 guard tests fail on the old page (pass 2 / fail 2), 4/4 pass after (node:test shim, not real vitest) | browser retest; owner decision whether Composio Gmail should ever feed the inbox |

## Also found while investigating (no code change yet)
- Main dashboard "Leads" shows `leads.newThisMonth` (leads created this month, converted ones included). Not a data error, but the label is misleading. Data matrix row "Leads" can be closed as explained; label change is a product decision.
- Pattern risk: a later `CREATE OR REPLACE` of a large RPC copied from an older body silently undoes earlier fixes (this happened here). Recommendation: one test per security/scoping property, run in CI via `scripts/qa/run-sql-regression.sh`.

## Not yet done
ISS-009, ISS-011, ISS-014/005, ISS-003 wording, P3 items.

## Checks NOT run in this session (be explicit)
`npm run type-check`, `npm run lint`, `npm run build`, `vitest`: dependencies could not be installed (network access for package installs is off), so these have NOT been run on the changes. Playwright spec `e2e/tests/14-dashboard-aggregates-and-scope.spec.ts` is syntax-checked only; it needs the non-production Supabase test project described in `e2e/README.md`.

## Staging / test infrastructure (what exists, what is missing)
Exists: two-tenant authenticated Playwright suite + provisioning/cleanup scripts (`e2e/`, `scripts/e2e/`) that refuse production. Missing (owner action): a separate Supabase test project and the `TEST_SUPABASE_*` env vars; Stripe test keys for billing scenarios; mocks for Gmail/Meta. Not created by this session.

## Hand-off: independent browser retest (after deploy to staging or production, owner decides)
1. Create a draft invoice for any customer (do not send). Finance dashboard "Faktureret denne måned", dashboard revenue lane and client "Omsat i år" must not include it; "Kladder" must be 1. Send it: all three include it. Cancel it: they drop it again.
2. Overdue: draft/cancelled invoice with past due date must not raise "Forfaldne"/"Pressure"/ambient ribbon.
3. Dashboard "TEAM" and HR dashboard "Medarbejdere" must equal the HR workforce page for the same company (previously 7 vs 1).
4. Dashboard unread mail must equal the caller's own mailbox only.

## Decision record — ISS-001 (Gmail connection)
Not changed: product behaviour. Merging the Composio connection into the inbox would be new functionality (the inbox syncs and sends with a per-user Google OAuth token), so it is out of scope for a repair. Changed: wording and an explanatory note so "Forbundet" in Connected apps can no longer be read as "inbox is connected". Hand-off step 5: with Gmail connected only in Forbundne apps, the Gmail dialog shows the note and Smart Indbakke still asks to connect; both are now consistent with what is shown.
