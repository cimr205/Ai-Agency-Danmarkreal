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
| Missions | Manual lead search and CRM leads join a mission (`qualify_leads`), counted once; no right to contact | IMPLEMENTED | `connect_leads.test.sql`, `connect-leads.test.tsx`, `sales-engine.spec.ts` |
| Missions | A reached target keeps serving its customers; a missed deadline stops new outreach only | IMPLEMENTED | `connect_leads.test.sql` |
| Outreach | Staff record a marketing consent with how, when and what (`record_customer_consent`); refused after opt-out | IMPLEMENTED | `connect_leads.test.sql`, `sales-engine.spec.ts` |
| Missions | Growth plan page and ranking | MOCK TESTED | `growth-plan.test.ts` |
| Inbound | Website form: tenant from key + origin, consent, spam, rate limit, dedupe | VERIFIED CI (pgTAP) | `inbound_web_forms.test.sql` |
| Inbound | Form endpoint and follow-up via permission | MOCK TESTED | `inbound-form.test.ts`; live endpoint not deployed |
| Inbound | Webhook receipts retried after failure | MOCK TESTED | `webhook-receipt-retry.test.ts` |
| Research | TED connector | MOCK TESTED + live API shape checked once | `research-sources.test.ts` |
| Research | Brave connector | MOCK TESTED; live BLOCKED (API key) | `research-sources.test.ts` |
| Research | Lead mission step: source plan by target group, CVR verification (inactive/protected rejected), Firecrawl own-site facts, Brave News signals, budget per paid call, honest block when no source can run | MOCK TESTED; live BLOCKED (Brave, Firecrawl, Datafordeler keys) | `mission-research.test.ts`, `research-sources.test.ts` |
| Research | Candidate storage, dedupe, CRM match, progress once | VERIFIED CI (pgTAP) | `mission_research.test.sql` |
| Strategy | Growth strategist (Mastra, structured): segments, queries, channels from confirmed knowledge; server rejects anything not cited; re-plans when knowledge changes; questions go to the Control Room | VERIFIED CI (E2E, scripted model); live quality BLOCKED (LLM key) | `strategist.test.ts`, `journey-e2e.ts` 2e |
| Outreach | Contact basis and legal check (consent, soft opt-in, suppression) | VERIFIED CI (pgTAP) | `outreach_compliance.test.sql` |
| Outreach | AI email refused without lawful basis; opt-out line; reply classifier | MOCK TESTED | `outreach.test.ts` |
| Gmail | Pub/Sub push verification, dedupe, watch renewal | MOCK TESTED; live BLOCKED (Google Cloud) | `gmail-push.test.ts` |
| Gmail | Incremental sync from history id; 404 → full sync; checkpoint only after every message is stored | MOCK TESTED; live BLOCKED (Google OAuth) | `gmail-history.test.ts` |
| Closer | Quote acceptance link bound to version + content hash | VERIFIED CI (pgTAP) | `quote_acceptance.test.sql` |
| Closer | AI cannot mark a deal won without acceptance or payment | IMPLEMENTED BUT UNVERIFIED | guard in `ai-operating-manager`; evidence fn in `quote_acceptance.test.sql` |
| Closer | AI quotes from approved offers, floor price, discount within permission | VERIFIED CI (pgTAP) | `ai_quotes.test.sql` |
| Closer | Dialogue: needs discovery, objections, negotiation within owner cap, revised quote | VERIFIED CI (E2E + pgTAP) | `journey-e2e.ts` part 1, `sales_journey_chain.test.sql`, `journey-closer.test.ts` |
| Closer | Model-led closer through Mastra with structured output, cited knowledge, uncertainty → escalate, server validation of every move; templates only as fallback | VERIFIED CI (E2E, scripted model); live quality BLOCKED (LLM key; `closer-eval.yml` ready) | `closer-brain.test.ts` (56 scenarios + attacks), `journey-e2e.ts` 2c |
| Journey | Whole chain inbound → needs → meeting → quote → accept → invoice → paid → mission progress | VERIFIED CI (E2E, simulated email/payment) | `journey-e2e.ts` part 1 |
| Journey | Parallel workers, no duplicate sends/actions, no cross-tenant send, compliance | VERIFIED CI (E2E) | `journey-e2e.ts` part 3 |
| Journey | Provider timeout → retry with backoff → one send; a timeout after acceptance is reconciled; repeated failure → dead-letter + Control Room | VERIFIED CI (E2E) | `journey-e2e.ts` part 2b |
| Control Room | Requests with why/data/recipient/consequences; approve once, rule, correct, reject; approval page resumes journey once | VERIFIED CI (E2E + pgTAP) | `journey-e2e.ts` part 2 |
| Control Room | Sales engine page (requests, journeys, meetings, playbook, settings, payments) | VERIFIED QA (Playwright, isolated Supabase) | run 51120265080: 18/18 on desktop, tablet, mobile |
| Worker | Mastra tick workflow + Node conductor loop, health, learning cycle, Dockerfile, Railway manifest | VERIFIED CI (E2E runs ticks through Mastra); NOT DEPLOYED | `growth-os/conductor`, `src/mastra/workflows/sales-journey.ts` |
| Inbound | p95 inbound row → first outbound row: 264 ms @1/s, 274 ms @10/s, 1,043 ms @50/s, 0 unanswered | VERIFIED CI (local DB, simulated provider, warm worker, 200 ms poll) | run 51099223906, `journey-e2e-report` |
| Booking | Slots from working hours/meetings/busy blocks, lock, no double booking, reschedule, cancel, outcome | VERIFIED CI (E2E + pgTAP) | `book_meeting`, `sales_journey_chain.test.sql` |
| Booking | Google Calendar free/busy and event sync | BLOCKED | needs Google Calendar OAuth; adapter not written |
| Payment | Payment link → reconcile → paid, idempotent | VERIFIED CI (simulated provider) | `journey-e2e.ts` part 1 |
| Payment | Stripe Connect: checkout on the tenant's own account, no platform fallback, webhook checks account, amount and currency, onboarding, account.updated | MOCK TESTED + VERIFIED CI (pgTAP); live BLOCKED (Stripe Connect test account, Connect webhook secret) | `stripe-connect.test.ts`, `stripe_connect_routing.test.sql` |
| Social | Comment parsing, intent, 7-day one-time private reply rule | MOCK TESTED | `social-comments.test.ts` |
| Social | Comment storage, lead creation, dedupe, isolation | VERIFIED CI (pgTAP) | `social_comment_leads.test.sql` |
| Social | Facebook/Instagram DMs and private replies in the journey, inside Meta's 24 h / 7 day windows, stop → opted out | VERIFIED CI (E2E, simulated provider); live BLOCKED (Meta app review) | `social_conversations.test.sql`, `social-messages.test.ts`, `journey-e2e.ts` 2d |
| Social | TikTok | NOT IMPLEMENTED | Comment-to-Message only in US/VN/ID/TH; needs a TikTok app |
| Ads | Budget guard (fresh spend, max +50 %, owner limit, at most 4 changes per hour as Meta allows), evidence-based pause/raise proposals | VERIFIED CI (pgTAP) | `ads_budget_guard.test.sql` |
| Ads | Execute pause/budget on Meta, guard re-checked | MOCK TESTED; live BLOCKED (Meta ads access) | `adsExecutor_test.ts` |
| SEO | Technical audit, opportunities, draft publishing | MOCK TESTED | `growth-os/seo/*_test.ts` |
| GEO | Readiness vs confirmed facts (no ranking claims) | MOCK TESTED | `geo_test.ts` |
| Learning | Mission scorecard from records; one learning record per ended mission | VERIFIED CI (pgTAP) | `mission_scorecard.test.sql` |
| Learning | Playbook experiments: holdout, min sample, z-test promote, rollback, post-promotion monitor | VERIFIED CI (pgTAP + E2E) | `strategy_learning.test.sql`, `journey-e2e.ts` part 4 |

Latest full green run: commit 31d3336. database-kernel 51123718058 (pgTAP 32 files / 352 tests; journey E2E 68/68; p95 first action 245 ms @1/s, 265 ms @10/s, 891 ms @~40/s achieved of 50/s requested, 0 unanswered), CI 51123717943, QA release 51123419417 (Playwright 18/18 on desktop, tablet, mobile; pgTAP pass). The 50/s benchmark failed once at p95 2.29 s before the step context reads were parallelised (run 51122416370).

Full requirement-by-requirement trace: `docs/ai/REQUIREMENTS_TRACE.md`.

## Next steps (in order)

1. Run `closer-eval.yml` once an LLM key is set: live closer quality on the 56 scenarios (bar: right move ≥ 85 %, accepted ≥ 90 %). Same key enables the strategist.
2. Isolated Supabase QA project and a Railway QA worker against it; verify /health and the latency benchmark on a warm worker.
3. Live adapters as access arrives: Gmail send and incremental sync, Stripe Connect test mode (two test companies), Meta DMs and private replies, Brave, Firecrawl, Datafordeler.
4. Google Calendar adapter; Gmail `rfc822msgid` reconcile; a test that kills the worker mid-send.
5. Token and media cost per tenant, mission and channel in the scorecard.

## Owner actions

See the final report for the full checklist. Secrets go in Supabase
function secrets or GitHub Actions secrets, never in chat or the repository.
