# Growth engine status

Branch `feat/growth-engine`, PR #85 (draft). This file is the persistent
task list: update it with every slice so work can resume after a break.

Status levels: VERIFIED LIVE, VERIFIED QA, MOCK TESTED, IMPLEMENTED BUT
UNVERIFIED, BLOCKED, NOT IMPLEMENTED. "CI" below means the database-kernel
workflow (local Supabase in GitHub Actions, synthetic data, pgTAP). It is not
an isolated QA project with real integrations, so database-level results are
recorded as "VERIFIED CI (pgTAP)", one step below VERIFIED QA.

## Features

| Area | Feature | Status | Evidence |
|---|---|---|---|
| Control Room | Action catalog, versioned owner permissions, revoke, history | VERIFIED CI (pgTAP) | `ai_action_policies.test.sql` |
| Control Room | Server-side policy claim before AI execution, cap under concurrency | VERIFIED CI (pgTAP) | `policy_claim_concurrency.sh` (8 parallel, cap 1 → exactly 1) |
| Control Room | Prohibited actions cannot be granted; service role cannot grant | VERIFIED CI (pgTAP) | `ai_action_policies.test.sql` |
| Control Room | Permissions page | IMPLEMENTED BUT UNVERIFIED | needs E2E in QA |
| Memory | Facts with source, version, approval; confirmed facts not overwritten | VERIFIED CI (pgTAP) | `business_memory.test.sql` |
| Memory | Interview topics, import from website analysis, memory page | MOCK TESTED | `business-interview.test.ts` |
| Missions | Missions, budget guard, idempotent progress, honest partial result | VERIFIED CI (pgTAP) | `growth_missions.test.sql` |
| Missions | Growth plan page and ranking | MOCK TESTED | `growth-plan.test.ts` |
| Inbound | Website form: tenant from key + origin, consent, spam, rate limit, dedupe | VERIFIED CI (pgTAP) | `inbound_web_forms.test.sql` |
| Inbound | Form endpoint and follow-up via permission | MOCK TESTED | `inbound-form.test.ts`; live endpoint not deployed |
| Inbound | Webhook receipts retried after failure | MOCK TESTED | `webhook-receipt-retry.test.ts` |
| Research | TED connector | MOCK TESTED + live API shape checked once | `research-sources.test.ts` |
| Research | Brave connector | MOCK TESTED; live BLOCKED (API key) | `research-sources.test.ts` |
| Research | Lead mission step: resume, budget stop, target stop, evidence | MOCK TESTED | `mission-research.test.ts` |
| Research | Candidate storage, dedupe, CRM match, progress once | VERIFIED CI (pgTAP) | `mission_research.test.sql` |
| Outreach | Contact basis and legal check (consent, soft opt-in, suppression) | VERIFIED CI (pgTAP) | `outreach_compliance.test.sql` |
| Outreach | AI email refused without lawful basis; opt-out line; reply classifier | MOCK TESTED | `outreach.test.ts` |
| Gmail | Pub/Sub push verification, dedupe, watch renewal | MOCK TESTED; live BLOCKED (Google Cloud) | `gmail-push.test.ts` |
| Gmail | Incremental sync from history id | NOT IMPLEMENTED | sync is still user-triggered |
| Closer | Quote acceptance link bound to version + content hash | VERIFIED CI (pgTAP) | `quote_acceptance.test.sql` |
| Closer | AI cannot mark a deal won without acceptance or payment | IMPLEMENTED BUT UNVERIFIED | guard in `ai-operating-manager`; evidence fn in `quote_acceptance.test.sql` |
| Closer | AI quotes from approved offers, floor price, discount within permission | VERIFIED CI (pgTAP) | `ai_quotes.test.sql` |
| Closer | Dialogue: needs discovery, objections, negotiation within owner cap, revised quote | VERIFIED CI (E2E + pgTAP) | `journey-e2e.ts` part 1, `sales_journey_chain.test.sql`, `journey-closer.test.ts` |
| Journey | Whole chain inbound → needs → meeting → quote → accept → invoice → paid → mission progress | VERIFIED CI (E2E, simulated email/payment) | `journey-e2e.ts` part 1 |
| Journey | Parallel workers, no duplicate sends/actions, no cross-tenant send, compliance | VERIFIED CI (E2E) | `journey-e2e.ts` part 3 |
| Journey | Provider timeout → retry with backoff → one send; repeated failure → dead-letter + Control Room | VERIFIED CI (E2E) | `journey-e2e.ts` part 2b |
| Control Room | Requests with why/data/recipient/consequences; approve once, rule, correct, reject; approval page resumes journey once | VERIFIED CI (E2E + pgTAP) | `journey-e2e.ts` part 2 |
| Control Room | Sales engine page (requests, journeys, meetings, playbook, settings) | IMPLEMENTED BUT UNVERIFIED | no Playwright run yet |
| Worker | Mastra tick workflow + Node conductor loop, health, learning cycle, Dockerfile, Railway manifest | VERIFIED CI (E2E runs ticks through Mastra); NOT DEPLOYED | `growth-os/conductor`, `src/mastra/workflows/sales-journey.ts` |
| Inbound | p95 inbound row → first outbound row: 264 ms @1/s, 274 ms @10/s, 1,043 ms @50/s, 0 unanswered | VERIFIED CI (local DB, simulated provider, warm worker, 200 ms poll) | run 51099223906, `journey-e2e-report` |
| Booking | Slots from working hours/meetings/busy blocks, lock, no double booking, reschedule, cancel, outcome | VERIFIED CI (E2E + pgTAP) | `book_meeting`, `sales_journey_chain.test.sql` |
| Booking | Google Calendar free/busy and event sync | BLOCKED | needs Google Calendar OAuth; adapter not written |
| Payment | Payment link → reconcile → paid, idempotent | VERIFIED CI (simulated provider) | `journey-e2e.ts` part 1 |
| Payment | Stripe Connect on the tenant's account | BLOCKED | `StripeConnectPaymentProvider` written; needs Stripe Connect test. Existing `create-invoice-checkout` charges the platform account |
| Social | Comment parsing, intent, 7-day one-time private reply rule | MOCK TESTED | `social-comments.test.ts` |
| Social | Comment storage, lead creation, dedupe, isolation | VERIFIED CI (pgTAP) | `social_comment_leads.test.sql` |
| Social | Sending public/private replies | BLOCKED | needs Meta app review (pages_messaging, instagram_manage_messages) |
| Social | TikTok | NOT IMPLEMENTED | Comment-to-Message only in US/VN/ID/TH; needs a TikTok app |
| Ads | Budget guard (fresh spend, max +50 %, owner limit), evidence-based pause/raise proposals | VERIFIED CI (pgTAP) | `ads_budget_guard.test.sql` |
| Ads | Execute pause/budget on Meta, guard re-checked | MOCK TESTED; live BLOCKED (Meta ads access) | `adsExecutor_test.ts` |
| SEO | Technical audit, opportunities, draft publishing | MOCK TESTED | `growth-os/seo/*_test.ts` |
| GEO | Readiness vs confirmed facts (no ranking claims) | MOCK TESTED | `geo_test.ts` |
| Learning | Mission scorecard from records; one learning record per ended mission | VERIFIED CI (pgTAP) | `mission_scorecard.test.sql` |
| Learning | Playbook experiments: holdout, min sample, z-test promote, rollback, post-promotion monitor | VERIFIED CI (pgTAP + E2E) | `strategy_learning.test.sql`, `journey-e2e.ts` part 4 |

Latest full green run: database-kernel 51099223906 (pgTAP 30 files / 319 tests, E2E 54/54), CI 51099223937, commit 399f488.

Full requirement-by-requirement trace: `docs/ai/REQUIREMENTS_TRACE.md`.

## Next steps (in order)

1. Isolated Supabase QA project: apply migrations there, run the E2E script
   against it (owner action: create the project).
2. Deploy the conductor worker to Railway against QA only, verify /health
   and the latency benchmark on a warm worker.
3. Live adapters once access exists: Gmail send (OAuth), Google Calendar
   free/busy, Stripe Connect test mode, Meta replies and ads.
4. Wire CVR verification and Firecrawl enrichment into the mission research
   step; Brave News signals.
5. Incremental Gmail sync from history id; delivery receipts as a state.
6. Playwright run of the Sales engine page in `qa-release.yml`.

## Owner actions

See the final report for the full checklist. Secrets go in Supabase
function secrets or GitHub Actions secrets, never in chat or the repository.
