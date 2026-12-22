# Masterprompt requirements trace

Every requirement in the masterprompt (sections 01–13), where it is
implemented, which test proves it, and the evidence. Branch
`feat/growth-engine`, PR #85. Latest green evidence: database-kernel run
51099223906 and CI run 51099223937 at commit 399f488.

Status words:

- **PASS CI**: proven by an automated test that ran green in GitHub Actions.
  That means pgTAP on a local Supabase, the end-to-end script
  `scripts/ci/journey-e2e.ts`, Vitest or Deno test. Synthetic tenants,
  simulated providers.
- **MOCK PASS**: the adapter contract was tested against recorded or fake
  provider responses. This is not live.
- **BLOCKED**: the code exists, but it needs an owner action (key, app review,
  account) before it can run live.
- **PARTIAL**: part of the requirement is done. The missing part is named.
- **NOT DONE**: not implemented.

Simulated providers are named `simulated`. They refuse to run unless
`GROWTH_SIMULATED_PROVIDERS=1` is set and the database is local or the QA
project. A simulated PASS is never a live PASS.

E2E is the CI step "Growth engine end to end" in `database-kernel.yml`, with
the evidence artifact `journey-e2e-report`.

## The whole chain (section 12, definition of done)

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Synthetic lead from source → allowed contact → dialogue → quote → accept → test payment → CRM/finance → learning, with visible audit | DB stage model `sales_journeys`, `journey_plan`, triggers. Conductor `_shared/journey/conductor.ts`. Mastra workflow `src/mastra/workflows/sales-journey.ts`. Worker `growth-os/conductor`. | E2E part 1: 30 checks. The journey passes responded, needs_known, meeting_booked, opportunity, quote_draft, quote_sent, negotiating, accepted, invoiced, payment_pending and paid. Steps are logged in `sales_journey_steps`. | PASS CI (simulated email and payment) |
| CRM, finance and dashboard agree after each transition | Stage triggers on quotes, acceptances, invoices and payments. Mission scorecard reads the same records. | E2E: invoice equals the accepted amount, the paid invoice gives a paid journey, mission progress is counted once and the scorecard shows the revenue. pgTAP `sales_journey_chain.test.sql`. | PASS CI |
| Several channels and missions at once, with no duplicates, conflicts or leaks | `claim_due_journeys` (fair per tenant, `skip locked`, leases). Gate idempotency key per journey, action and payload. | E2E part 3: 4 parallel workers and 60 leads in 2 tenants. Every consented lead got exactly 1 mail, no idempotency key is duplicated and no mail was sent from the wrong tenant. | PASS CI |
| Budget overrun impossible | `reserve_mission_budget`, `ads_budget_guard` | `growth_missions.test.sql`, `ads_budget_guard.test.sql` | PASS CI |

## 01 Repo first

| Requirement | Implementation | Evidence | Status |
|---|---|---|---|
| Inventory, UI-to-backend map, backlog | `docs/ai/GROWTH_ENGINE_INVENTORY.md`, `GROWTH_ENGINE_STATUS.md` | docs | PASS (document) |
| Policy-based execution without removing the approval check | `evaluate_ai_action_policy` and `claim_ai_action_by_policy`. The Operating Manager keeps its validator. | `ai_action_policies.test.sql`, `policy_claim_concurrency.sh` | PASS CI |
| Supabase direct is the API; Railway is a worker, not a new REST service | `growth-os/conductor` only reads and writes Supabase | code | PASS (design) |

## 02 Architecture

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Supabase is the source of truth for goals, policies, events, jobs, actions and results | missions, `ai_action_policies`, `workspace_events`, `sales_journeys`, `sales_journey_runs`, `autopilot_actions` | pgTAP suite | PASS CI |
| Mastra coordinates the workflows | `createSalesJourneyWorkflow`: execute, then record, one tick per claimed journey. The durable state lives in Supabase, so no Mastra storage is needed. | E2E runs every tick through the Mastra workflow (`pollOnce` → `runJourneyWorkflow`) | PASS CI |
| Action contract: typed input, evidence, policy version, actor, risk, idempotency key, status, result | `autopilot_actions` with `policy_id`/`policy_version`. Gate key `journey:<id>:<action>:sha256(input)`. | `sales_journey_chain.test.sql` (replay), E2E "approved action ran exactly once" | PASS CI |
| An unknown status is not success | The conductor maps an unknown action to `blocked`/`regression`. A provider error becomes a retry, never done. | E2E 2b | PASS CI |
| Control loop observe → … → learn | Events → journey plan → gate → provider → stage triggers → scorecard → strategy experiments | E2E parts 1 and 4 | PASS CI |
| Missions with budget, deadline, success and stop criteria, parent/child | `growth_missions` | `growth_missions.test.sql` | PASS CI |
| LLM for interpretation and language; no silent fallback to an unsuitable model | The closer is deterministic for amounts and transitions. The model router exists. | `ai-model-fallback.test.ts` | PARTIAL: the closer's wording is templated; LLM phrasing is not wired into the closer |

## 03 Onboarding and memory

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| CVR lookup with source and time | `cvr-search`, `companyLookup.ts` | `company-lookup.test.ts` | MOCK PASS; live BLOCKED (Datafordeler) |
| Website analysis with SSRF guard | `website-analysis`, `growth-os/seo/onpage.ts` (`isPublicHttpUrl`) | `site_audit_test.ts` | MOCK PASS |
| Interview: only missing or contradictory questions, resumable | `businessInterview` | `business-interview.test.ts` | MOCK PASS |
| Memory with source, date, confidence, `valid_until`, version, approval; corrections update | `ai_company_memory`, `propose_business_fact`, `confirm_business_facts` | `business_memory.test.sql`. In E2E the owner confirms a fact at onboarding. | PASS CI |
| First result: a prioritised growth plan | `GrowthPlanPage` | `growth-plan.test.ts` | MOCK PASS (UI) |

## 04 Permissions and Control Room

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Rule = tenant, scope, resources, amount/currency, max discount, frequency, purpose, channel, validity, history | `ai_action_policies` (versioned) | `ai_action_policies.test.sql` | PASS CI |
| Denied or missing permission is never permission | Gate → `awaiting_owner` and a Control Room request | E2E: "without permission nothing is sent and the owner is asked" | PASS CI |
| The request states what, why, data, uncertainty, recipient, amount, consequences and a safe alternative | `control_room_requests` | E2E: "request explains why, recipient and consequences" | PASS CI |
| Approve once, grant a bounded rule, correct, reject | `decide_control_room_request`; Sales engine page | E2E (approve once); pgTAP chain (rule, correct) | PASS CI |
| A one-time approval does not change a permanent rule | `approved_once` only sets that action to approved | `sales_journey_chain.test.sql` | PASS CI |
| A price correction is saved as a confirmed fact | `corrected` → `propose_business_fact` + `confirm` | `sales_journey_chain.test.sql` | PASS CI |
| Stop a mission, disable a channel, pause, revoke | `set_growth_mission_status`, `set_sales_autopilot`, `revoke` | pgTAP | PASS CI |
| Pending jobs re-check revocation | The gate evaluates the policy at execution time | `ai_action_policies.test.sql` (policy changed while queued) | PASS CI |
| Approval on the existing approval page resumes the journey once | trigger `journey_action_decided`; Operating Manager hands the action to the conductor | E2E: "approval page decision closes the request and resumes the journey once" | PASS CI |
| An approved action is not asked again in the same scope, even after a provider failure | gate: failed and owner-approved → go | code plus E2E 2b | PASS CI |
| Separate states: sent to provider, delivered, answered | result `status: sent_to_provider`; reply is a new inbound row | E2E | PARTIAL: "delivered" needs provider delivery receipts (live) |

## 05 Research engine

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| One connector contract with evidence | `researchSources.ts` (Brave, TED) | `research-sources.test.ts` | MOCK PASS |
| TED | `searchTed` | mock, plus the live shape was checked once | MOCK PASS, live shape verified |
| Brave | `searchBrave` | mock | BLOCKED (key) |
| CVR (filter inactive companies, advertising protection) | `leadCvr.ts`, `companyLookup.ts` in lead-gen; `advertising_protected` in outreach | `advertising-protection.test.ts`, `company-lookup.test.ts` | PARTIAL: not yet called from the mission research step |
| Firecrawl | `leadSources.ts` (lead-gen), `website-analysis` | mock | PARTIAL / BLOCKED (key); not part of the mission step |
| Source selection and fallback: free source first, budget stop, honest partial count | `missionResearch.ts` | `mission-research.test.ts`, `mission_research.test.sql` | MOCK PASS / PASS CI |
| Dedupe on CVR/domain, contact eligibility kept separate from score | `dedupeCandidates`, `mission_lead_candidates`, `check_outreach` | pgTAP | PASS CI |
| News signals | Brave covers web search | — | NOT DONE (Brave News, RSS) |

## 06 Lead generation → outreach

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Pipeline stages discovered → … → opportunity/disqualified | `sales_journeys.stage` | pgTAP chain | PASS CI |
| No mail without a lawful basis; opt-out; suppression | `check_outreach`, `contact_bases`, `withOptOutIf` | E2E: "no lead without a legal basis got any mail", "marketing mails carry an opt-out"; `outreach_compliance.test.sql` | PASS CI |
| Playbook-based message per lead; tested in small controlled groups | `firstOutreachMessage` reads the active or experiment strategy arm | E2E part 4, `strategy_learning.test.sql` | PASS CI |
| Reply engine: positive, question, objection, no, opt-out, unknown → escalate | `classifyCustomerMessage`, `decideCloserMove` | `journey-closer.test.ts` (16 tests) | PASS CI |
| Gmail send from the authorised account; Message-ID for reconciliation after a timeout | `GmailEmailProvider` (raw RFC 5322 with our own Message-ID); conductor reconcile on `executing` | code | BLOCKED (Google OAuth/Gmail live) |
| Gmail push, watch, history checkpoint | `gmail-push`, `gmail-watch` | `gmail-push.test.ts` | MOCK PASS; live BLOCKED |
| Incremental sync from history id | — | — | NOT DONE |

## 07 Inbound

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Website form: tenant from server-side key and origin, consent, spam, rate limit | `inbound-form`, `inbound_web_forms` | `inbound_web_forms.test.sql` | PASS CI |
| Meta lead webhook, receipts retried after failure | `meta-lead-webhook` | `webhook-receipt-retry.test.ts` | MOCK PASS |
| Inbound → closer asks for the missing needs, no invented price | conductor `closer.reply` | E2E: "closer asks for the missing needs" | PASS CI |
| p95 from received to first safe action ≤ 2 s at 1/10/50 events/s | runLoop poll every 200 ms; benchmark in E2E part 5 | E2E part 5, run 51099223906: p95 264 / 274 / 1,043 ms, 0 unanswered | PASS CI (local DB, simulated provider; provider receipt and delivery not measured) |
| Out-of-order, a worker restart between send and commit, uncertain sends reconciled before retry | stale-run guard in `complete_journey_run`; reconcile via Message-ID | code; E2E latency found the race | PARTIAL: no test kills the worker mid-send |

## 08 Organic social

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Comment → intent → lead → one allowed private reply within 7 days | `ingest_social_comment`, `socialComments.ts` | `social_comment_leads.test.sql`, `social-comments.test.ts` | PASS CI / MOCK PASS |
| Send public and private replies | Meta Graph contract | — | BLOCKED (Meta app review) |
| Content strategy, calendar, publishing | existing social publishing (OpenPost) | `social` tests | MOCK PASS; live BLOCKED |
| TikTok: Comment-to-Message only in US/VN/ID/TH; public reply otherwise | — | — | NOT DONE (blocked by region; TikTok app needed) |

## 09 Paid, SEO, GEO

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Budget guard: no increase on stale spend, bounded step, owner maximum | `ads_budget_guard` | `ads_budget_guard.test.sql` | PASS CI |
| Proposals from evidence (pause losers, raise the best within the guard), never executed without a gate | `propose_ads_optimizations` | same | PASS CI |
| Execution re-checks the guard; budget in Meta minor units | `_shared/adsExecutor.ts` via the Operating Manager | `adsExecutor_test.ts` | MOCK PASS; live BLOCKED (Meta ads access) |
| SEO technical audit, opportunities, publish as draft without CMS access | `growth-os/seo/*` | 52 Deno tests | MOCK PASS |
| Search Console analytics | — | — | BLOCKED (Search Console property and OAuth) |
| GEO readiness: structured data, consistency with confirmed facts, services and areas; no ranking claims | `growth-os/seo/geo.ts` | `geo_test.ts` | MOCK PASS |

## 10 Meeting booker and closer

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Real free slots, re-checked before commit, lock, no double booking | `meeting_slots`, `book_meeting` (advisory lock, partial unique index) | E2E: "double booking … refused", pgTAP chain | PASS CI |
| Reschedule, cancel, outcome | `reschedule_meeting`, `cancel_meeting`, `complete_meeting`; Sales engine page → Meetings | pgTAP chain | PASS CI |
| Google Calendar free/busy and events | `calendar_busy_blocks` and `record_meeting_sync` are ready | — | BLOCKED (Calendar OAuth); provider adapter NOT DONE |
| Amounts computed on the server; the LLM never sets a total | `ai_create_quote`, `negotiate_quote` | E2E: total 112,500 at the 10 % cap | PASS CI |
| Inspection before a binding quote | offer `requires_meeting` → booking first | E2E | PASS CI |
| Versioned quote, explicit acceptance of a specific version, a change needs a new acceptance | `quote_acceptance_links` (version + content hash), reissue | E2E: "old acceptance link no longer works" | PASS CI |
| Invoice only after acceptance; paid only on verified payment | `ai_invoice_from_quote`, `register_invoice_payment_service` | E2E; pgTAP "no invoice before acceptance" | PASS CI |
| The payment goes to the tenant's merchant, not the platform | `StripeConnectPaymentProvider` (`Stripe-Account` header), `payment_merchant_accounts` | code | BLOCKED (Stripe Connect test). Note: the existing `create-invoice-checkout` charges the platform account and must move to Connect before go-live |
| Exceptions → a concrete Control Room request | closer `escalate`, discount above the limit, no slots, meeting outcome | pgTAP and E2E | PASS CI |

## 11 Operations, learning and economics

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Leases, timeout, retry with backoff and jitter, max attempts, dead-letter, per-tenant fairness | `claim_due_journeys`, `complete_journey_run`, `backoffSeconds` | E2E 2b (retry, then dead-letter → Control Room), pgTAP fair claim | PASS CI |
| Health reflects real dependencies; queue age | `journey_queue_health`, `/health` (503 when the database is stale) | E2E "queue health reports real numbers" | PASS CI (DB part); worker not deployed |
| Graceful shutdown; recovery after restart | SIGTERM → stop claiming, wait for in-flight work; leases expire | code | PARTIAL (no crash test) |
| Error classes | `ErrorClass` in the conductor | code, E2E 2b | PASS CI |
| The runtime cannot rewrite code, policy or its own scopes | Policy RPCs are owner-only; the service role cannot grant | `ai_action_policies.test.sql` | PASS CI |
| Learning: holdout, minimum sample, stop rules, promote and roll back | `strategy_experiments`, `evaluate_strategy_experiment`, `monitor_promoted_strategy`, `rollback_strategy` | `strategy_learning.test.sql`; E2E part 4 | PASS CI |
| An owner-approved fact is not a model hypothesis | memory classes | `business_memory.test.sql` | PASS CI |
| Economics per tenant, mission and channel, actual vs estimated | mission scorecard | `mission_scorecard.test.sql` | PARTIAL: cost of tokens and media not attributed |

## 12 QA gates

| Gate | Evidence | Status |
|---|---|---|
| type-check, lint, build, test | CI workflow | PASS CI |
| pgTAP | database-kernel clean-install | PASS CI |
| Two tenants, forged ids, cross-tenant | `tenant-isolation.integration.test.ts`; E2E (tenant A cannot see or decide B) | PASS CI |
| Replay, race, out-of-order, opt-out, missing consent, revoke and resume, invalid quote, duplicate payment webhook | pgTAP chain, E2E, `stripeSignature_test.ts` | PASS CI |
| Provider 400/401/403/429/500/timeout → retry, dead-letter, safe fallback | connector issue mapping (mock), E2E timeout → retry → dead-letter | PASS CI (timeout); MOCK PASS (status codes) |
| Prompt injection from website, mail or comment | The closer never takes amounts or permissions from text; the server caps the discount | `journey-closer.test.ts`, E2E cap | PARTIAL (no dedicated injection corpus) |
| Playwright UI | `qa-release.yml` | — | NOT RUN for the new Sales engine page |

## 13 Owner checklist

See the final report in the PR description: one prioritised list of the
external access needed.
