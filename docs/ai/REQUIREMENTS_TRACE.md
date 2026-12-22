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
| LLM for interpretation and language; no silent fallback to an unsuitable model | The closer is led by a Mastra agent (`src/mastra/agents/sales/closer-agent.ts`, structured output) through the model router as a `complex` task, now also through the platform's existing OpenRouter slot (`OPENROUTER_API_KEY` + `OPENROUTER_MODEL`). The server validates every decision (`_shared/journey/brain.ts`: citations, numbers, links, claims, stage rules, opt-out). Templates are only the fallback, and every run records which one answered. | `closer-brain.test.ts`; E2E 2c; `intelligence-eval.yml`: 124 scenarios over four synthetic companies and 15 categories, graded by deterministic checks and an independent judge model that is refused if it equals the actor (`judge-agent.ts`, `resolveJudge`) | PASS CI (wiring, validation, harness 124/124 run). Live intelligence BLOCKED: `OPENROUTER_API_KEY` is not in the GitHub secrets; the live job runs when PR #85 gets the label `intelligence-eval` |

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
| An owner correction is saved as a confirmed fact and resumes the journey | `corrected` → `propose_business_fact` (source `owner`) + `confirm` | `sales_journey_chain.test.sql` 7b; E2E 2c (the model then cites the corrected fact); Playwright "Control Room: correct …" | PASS CI. An earlier version of this table marked this PASS while the path failed on a constraint; CI found it, and it is fixed |
| Stop a mission, disable a channel, pause, revoke | `set_growth_mission_status`, `set_sales_autopilot`, `revoke` | pgTAP | PASS CI |
| Pending jobs re-check revocation | The gate evaluates the policy at execution time | `ai_action_policies.test.sql` (policy changed while queued) | PASS CI |
| Approval on the existing approval page resumes the journey once | trigger `journey_action_decided`; Operating Manager hands the action to the conductor | E2E: "approval page decision closes the request and resumes the journey once" | PASS CI |
| An approved action is not asked again in the same scope, even after a provider failure | gate: failed and owner-approved → go | code plus E2E 2b | PASS CI |
| Separate states: sent to provider, delivered, answered | result `status: sent_to_provider`; reply is a new inbound row | E2E | PARTIAL: "delivered" needs provider delivery receipts (live) |

## 05 Research engine

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| One connector contract with evidence | `researchSources.ts` (Brave web, Brave News, TED, Firecrawl) | `research-sources.test.ts` | MOCK PASS |
| TED | `searchTed` | mock, plus the live shape was checked once | MOCK PASS, live shape verified |
| Brave | `searchBrave` | mock | BLOCKED (key) |
| All research sources wired to the mission engine | `runMissionResearch` (`_shared/missionResearchRunner.ts`), used by both the `mission-research` edge function and the worker (`GROWTH_RESEARCH_IN_WORKER=1`): TED, Brave web, CVR register (paced 6/min), Firecrawl, Brave News, then the Mastra lead qualifier (`qualifier-agent.ts`; hard rules overrule it, unsure is never qualified) | `research-wiring.test.ts` (every host is called and the qualifier judges), `outreach-qualifier.test.ts` | MOCK PASS; live BLOCKED (Brave, Firecrawl, CVR keys) |
| Personal outreach from evidence | `_shared/journey/outreachWriter.ts` + Mastra `outreach-agent.ts`: written from the lead's dated evidence and confirmed knowledge; links, numbers, claims and false familiarity are rejected; template fallback | `outreach-qualifier.test.ts`, intelligence eval (personal_outreach) | PASS CI (validation); live quality BLOCKED (model key) |
| Four-company simulation | `scripts/eval/company-sim.ts`: onboarding, interview, confirmed memory, offers, permissions, missions, strategy, research with qualification, conversations against a simulated customer (a third model), owner approvals, meetings, quotes, negotiation, acceptance or rejection, invoice, payment; lead precision against ground truth, judge scores, discount caps, AI cost per qualified lead, conversation and mission, contribution on marked assumptions. All conversions are simulated and labelled as such | harness mode in `database-kernel.yml`; live mode in `intelligence-eval.yml` | Harness: CI; live BLOCKED (model key) |
| CVR (filter inactive companies, advertising protection) | Mission step `verifyCvr` → `enrichWithCvr` + `cvrVerdict` (`mission-research/index.ts`); an unanswered register stays unconfirmed, never verified | `mission-research.test.ts` (verified, inactive, protected, no answer) | MOCK PASS; live BLOCKED (Datafordeler) |
| Firecrawl | `firecrawlSite` in the mission step: CVR, phone and own-domain e-mail from the company's own site; budget reserved first | `research-sources.test.ts`, `mission-research.test.ts` | MOCK PASS; live BLOCKED (key) |
| Source selection by target group, fallback, documentation, cost control | `planResearch`: TED first for public buyers, web for private; each method has role, reason, cost and the missing key. With no discovery source the mission stops and names the key. Paid calls reserve budget first. | `mission-research.test.ts`, `mission_research.test.sql` | MOCK PASS / PASS CI |
| The AI chooses the research method and target groups from the company's knowledge | Mastra `growth-strategist` (`src/mastra/agents/sales/strategist-agent.ts`) → `_shared/strategist.ts` validation: every segment, query and channel must cite confirmed knowledge; invented words, regions, excluded groups and unknown channels are rejected; not connected channels are gaps; high uncertainty asks the owner. Worker `growth-os/conductor/strategy.ts` re-plans only when knowledge changes. Its queries lead the mission search. | `strategist.test.ts` (four company types, refrain cases, Mastra path); E2E 2e: grounded query kept, invented one rejected, owner question opened, no new model call while knowledge is unchanged, re-plan after the owner's answer (run 51121338631) | PASS CI (scripted model); live quality BLOCKED (LLM key) |
| Dedupe on CVR/domain, contact eligibility kept separate from score | `dedupeCandidates`, `mission_lead_candidates`, `check_outreach` | pgTAP | PASS CI |
| News signals | `searchBraveNews`: last month, only items that name the company, kept as dated evidence | `research-sources.test.ts`, `mission-research.test.ts` | MOCK PASS; live BLOCKED (Brave key) |

## 06 Lead generation → outreach

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Pipeline stages discovered → … → opportunity/disqualified | `sales_journeys.stage` | pgTAP chain | PASS CI |
| No mail without a lawful basis; opt-out; suppression | `check_outreach`, `contact_bases`, `withOptOutIf` | E2E: "no lead without a legal basis got any mail", "marketing mails carry an opt-out"; `outreach_compliance.test.sql` | PASS CI |
| Playbook-based message per lead; tested in small controlled groups | `firstOutreachMessage` reads the active or experiment strategy arm | E2E part 4, `strategy_learning.test.sql` | PASS CI |
| Reply engine: positive, question, objection, no, opt-out, unknown → escalate | `classifyCustomerMessage`, `decideCloserMove` | `journey-closer.test.ts` (16 tests) | PASS CI |
| Gmail send from the authorised account; Message-ID for reconciliation after a timeout | `GmailEmailProvider` (raw RFC 5322 with our own Message-ID); conductor reconcile on `executing` looks in our own rows first, then in Gmail with `rfc822msgid:` (`findSent`), and records what it finds once | `gmail-reconcile.test.ts` (found, not found, API error) | MOCK PASS; live BLOCKED (Google OAuth/Gmail live) |
| Gmail push, watch, history checkpoint | `gmail-push`, `gmail-watch` | `gmail-push.test.ts` | MOCK PASS; live BLOCKED |
| Incremental sync from history id | `gmailHistory.ts` in `gmail-sync`: `history.list` from the stored id; 404 → full sync (as the Gmail API requires); the checkpoint moves only when every message was stored | `gmail-history.test.ts` | MOCK PASS; live BLOCKED (Google OAuth) |

## 07 Inbound

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Website form: tenant from server-side key and origin, consent, spam, rate limit | `inbound-form`, `inbound_web_forms` | `inbound_web_forms.test.sql` | PASS CI |
| Meta lead webhook, receipts retried after failure | `meta-lead-webhook` | `webhook-receipt-retry.test.ts` | MOCK PASS |
| Inbound → closer asks for the missing needs, no invented price | conductor `closer.reply` | E2E: "closer asks for the missing needs" | PASS CI |
| p95 from received to first safe action ≤ 2 s at 1/10/50 events/s | runLoop poll every 200 ms; step context read in one parallel round trip; benchmark in E2E part 5 | Run 51123718058: p95 245 / 265 / 891 ms, 0 unanswered (the generator reached ~40/s of the 50/s asked). Run 51122416370 failed at 2.29 s before the reads were parallelised | PASS CI (local DB, simulated provider; provider receipt and delivery not measured) |
| Out-of-order, a worker restart between send and commit, uncertain sends reconciled before retry | stale-run guard in `complete_journey_run`; after a restart the lease expires and the gate returns `reconcile`; after a provider timeout the conductor looks for the send under our own Message-ID (Gmail `rfc822msgid`; social: the action id) before marking it failed | E2E 2b (timeout after acceptance); E2E 2f: a real worker process is killed with SIGKILL before and after the provider accepted a mail, a second worker finishes, exactly one mail, one completed action, reconciled when already sent (`scripts/ci/crash-worker.ts`) | PASS CI (simulated provider) |

## 08 Organic social

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Comment → intent → lead → one allowed private reply within 7 days | `ingest_social_comment`, `socialComments.ts` | `social_comment_leads.test.sql`, `social-comments.test.ts` | PASS CI / MOCK PASS |
| Facebook/Instagram DMs and private replies in the same journey, CRM and memory as e-mail | `record_social_message` (DM → lead → journey, once per message id), `social_reply_window` (24 h window, one private reply within 7 days, 750/h on Instagram, opt-out), conductor `sendSocial` through the `social.message` policy gate, `MetaSocialProvider` (Send API, `messaging_type RESPONSE`, `recipient.comment_id`) | `social_conversations.test.sql` (16), `social-messages.test.ts`; E2E 2d: a DM is answered in the conversation, nothing is sent outside the window, "stop" ends it (runs 51121338631, 51123718058) | PASS CI (simulated provider); live BLOCKED (Meta app review, Page token) |
| Content strategy, calendar, publishing | existing social publishing (OpenPost) | `social` tests | MOCK PASS; live BLOCKED |
| TikTok within the documented API | `_shared/social/tiktokDirect.ts`: Content Posting API Direct Post (creator_info → video/init → status/fetch). Enforced before any call: fresh creator info, privacy chosen by the user from the offered options with no default, SELF_ONLY until the app passes TikTok's audit, branded content never private, interactions off unless allowed, duration and title limits, PULL_FROM_URL only from a verified URL prefix, TikTok's consent text. TikTok's developer docs (read 2026-12-22) list no API to read or answer comments or direct messages, so TikTok is a publishing channel only; conversations stay on e-mail and Meta | `tiktok-direct.test.ts` (5) | MOCK PASS; live BLOCKED (TikTok app, `video.publish` scope, audit for public posts) |

## 09 Paid, SEO, GEO

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Budget guard: no increase on stale spend, bounded step, owner maximum | `ads_budget_guard` | `ads_budget_guard.test.sql` | PASS CI |
| Proposals from evidence (pause losers, raise the best within the guard), never executed without a gate | `propose_ads_optimizations` | same | PASS CI |
| Execution re-checks the guard; budget in Meta minor units | `_shared/adsExecutor.ts` via the Operating Manager | `adsExecutor_test.ts` | MOCK PASS; live BLOCKED (Meta ads access) |
| SEO technical audit, opportunities, publish as draft without CMS access | `growth-os/seo/*` | 52 Deno tests | MOCK PASS |
| Search Console analytics | — | — | BLOCKED (Search Console property and OAuth) |
| GEO readiness: structured data, consistency with confirmed facts, services and areas; no ranking claims | `growth-os/seo/geo.ts` | `geo_test.ts` | MOCK PASS |

## 09b Official channel limits (checked against the providers' own documentation, December 2026)

| Channel | Limit | Source | Enforced where |
|---|---|---|---|
| Gmail (Workspace) | 2,000 messages per user per day; 10,000 recipients per day | knowledge.workspace.google.com, "Gmail sending limits in Google Workspace" | Policy `max_per_day` on `email.send` (owner sets it lower) |
| Gmail (gmail.com) | 500 recipients per message and about 500 messages per day | support.google.com/mail/answer/22839 | same |
| Gmail API | 6,000 quota units per user per minute; `messages.send` 100, `history.list` 2 | developers.google.com/gmail/api/reference/quota | Incremental sync uses `history.list` |
| Gmail push | `watch` must be renewed at least every 7 days (Google recommends daily); history id too old → 404 → full sync | developers.google.com/gmail/api/guides/push, guides/sync | `gmail-watch`, `gmailHistory.ts` |
| Facebook Page private reply | one message per comment, within 7 days | developers.facebook.com/docs/messenger-platform/discovery/private-replies | `social_reply_window`, `record_social_message` |
| Messenger / Instagram DM | 24 hours after the person's last message (Human Agent tag: 7 days, manual replies only, not used by the AI) | Messenger policy overview; Instagram messaging API | `social_reply_window` |
| Instagram private reply | one per comment within 7 days; follow-ups only after the person answers, within 24 hours; 750 per hour per account | developers.facebook.com/docs/instagram-platform/private-replies; Graph API rate limiting | `social_reply_window` |
| Instagram publishing | the page states both 100 (rate-limit section) and 50 (limitations section) posts per 24 hours | developers.facebook.com/docs/instagram-platform/content-publishing | Not enforced in code yet; use 50 until Meta resolves the conflict |
| Meta Marketing API | ad set budget changes at most 4 per hour; 100 mutations per second per app and ad account | developers.facebook.com/docs/marketing-api/overview/rate-limiting | `ads_budget_guard` bounds the step and refuses a fifth change within the hour (`ads_budget_guard.test.sql`) |
| TikTok Content Posting | unaudited apps can only post privately; no daily cap stated | developers.tiktok.com/doc/content-posting-api-get-started | Not integrated (TikTok app and audit needed) |
| TikTok comments and DMs | no comment-management or messaging scope in the TikTok scopes reference; the DM scopes are Data Portability export only | developers.tiktok.com/doc/tiktok-api-scopes | NOT AVAILABLE in the documented API (not built) |
| Search Console API | 1,200 queries per minute per site and per user; 40,000 per minute and 30,000,000 per day per project | developers.google.com/webmaster-tools/limits | Not integrated (Search Console OAuth) |

## 10 Meeting booker and closer

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Real free slots, re-checked before commit, lock, no double booking | `meeting_slots`, `book_meeting` (advisory lock, partial unique index) | E2E: "double booking … refused", pgTAP chain | PASS CI |
| Reschedule, cancel, outcome | `reschedule_meeting`, `cancel_meeting`, `complete_meeting`; Sales engine page → Meetings | pgTAP chain | PASS CI |
| Google Calendar free/busy and events | `_shared/googleCalendar.ts`: freeBusy → `save_calendar_busy`; booked meetings → events with an id derived from the meeting (a retry after a timeout cannot make a second event; 409 = already there), cancelled → deleted, each result in `record_meeting_sync`; no invitations sent by Google (`sendUpdates=none`); calendar scopes are opt-in on the Google connection (`gmail-auth`, `calendar: true`); the worker syncs every 5 minutes | `google-calendar.test.ts` (6) | MOCK PASS; live BLOCKED (Calendar scopes on the Google OAuth app) |
| Amounts computed on the server; the LLM never sets a total | `ai_create_quote`, `negotiate_quote` | E2E: total 112,500 at the 10 % cap | PASS CI |
| Inspection before a binding quote | offer `requires_meeting` → booking first | E2E | PASS CI |
| Versioned quote, explicit acceptance of a specific version, a change needs a new acceptance | `quote_acceptance_links` (version + content hash), reissue | E2E: "old acceptance link no longer works" | PASS CI |
| Invoice only after acceptance; paid only on verified payment | `ai_invoice_from_quote`, `register_invoice_payment_service` | E2E; pgTAP "no invoice before acceptance" | PASS CI |
| The payment goes to the tenant's merchant, not the platform | Checkout on the connected account (`create-invoice-checkout`, provider `Stripe-Account`); no platform fallback; webhook checks `event.account` against the invoice's company and the amount and currency; onboarding and `account.updated` | `stripe-connect.test.ts` (two companies, a not connected one and a pending one), `stripe_connect_routing.test.sql` | MOCK PASS / PASS CI; live BLOCKED (Stripe Connect test account and `STRIPE_CONNECT_WEBHOOK_SECRET`) |
| Exceptions → a concrete Control Room request | closer `escalate`, discount above the limit, no slots, meeting outcome | pgTAP and E2E | PASS CI |

## 11 Operations, learning and economics

| Requirement | Implementation | Test | Status |
|---|---|---|---|
| Leases, timeout, retry with backoff and jitter, max attempts, dead-letter, per-tenant fairness | `claim_due_journeys`, `complete_journey_run`, `backoffSeconds` | E2E 2b (retry, then dead-letter → Control Room), pgTAP fair claim | PASS CI |
| Health reflects real dependencies; queue age | `journey_queue_health`, `/health` (503 when the database is stale) | E2E "queue health reports real numbers" | PASS CI (DB part); worker not deployed |
| Graceful shutdown; recovery after restart | SIGTERM → stop claiming, wait for in-flight work; leases expire; reconcile before retry | E2E 2f (SIGKILL mid-action, before and after the provider accepted) | PASS CI |
| Error classes | `ErrorClass` in the conductor | code, E2E 2b | PASS CI |
| The runtime cannot rewrite code, policy or its own scopes | Policy RPCs are owner-only; the service role cannot grant | `ai_action_policies.test.sql` | PASS CI |
| Learning: holdout, minimum sample, stop rules, promote and roll back | `strategy_experiments`, `evaluate_strategy_experiment`, `monitor_promoted_strategy`, `rollback_strategy` | `strategy_learning.test.sql`; E2E part 4 | PASS CI |
| An owner-approved fact is not a model hypothesis | memory classes | `business_memory.test.sql` | PASS CI |
| Economics per tenant, mission and channel, actual vs estimated | mission scorecard; AI usage ledger `ai_usage_events` (company, agent, model, mission, journey, channel, tokens, cost in DKK from configured prices, outcome) written by the closer, outreach writer, strategist and qualifier; `ai_budgets` + `ai_budget_status` stop AI calls for a company over its monthly budget (templates and rules take over); `ai_usage_summary` per agent, channel and mission | `mission_scorecard.test.sql`, `ai_usage_ledger.test.sql` (11) | PASS CI for tokens and AI cost; media cost not attributed (PARTIAL) |

## 12 QA gates

| Gate | Evidence | Status |
|---|---|---|
| type-check, lint, build, test | CI workflow | PASS CI |
| pgTAP | database-kernel clean-install | PASS CI |
| Two tenants, forged ids, cross-tenant | `tenant-isolation.integration.test.ts`; E2E (tenant A cannot see or decide B) | PASS CI |
| Replay, race, out-of-order, opt-out, missing consent, revoke and resume, invalid quote, duplicate payment webhook | pgTAP chain, E2E, `stripeSignature_test.ts` | PASS CI |
| Provider 400/401/403/429/500/timeout → retry, dead-letter, safe fallback | connector issue mapping (mock), E2E timeout → retry → dead-letter | PASS CI (timeout); MOCK PASS (status codes) |
| Prompt injection from website, mail or comment | The customer's message is delimited as data; the server rejects links, numbers and claims the cited knowledge does not contain; amounts and permissions never come from text | `closer-brain.test.ts` attack variants; E2E 2c (a link from a manipulated answer never reaches the customer) | PASS CI (validation); live model behaviour BLOCKED (LLM key) |
| Playwright UI | `tests/e2e/sales-engine.spec.ts` in `qa-release.yml` (isolated Supabase): Control Room correct/reject/approve once, customers and steps, filters, meeting held, pause/resume, follow-up and booking settings, payment card, tenant isolation; each click checked in the database | PASS (runs 51120265080 and 51123419417: 18/18 on desktop, tablet and mobile). The setup had broken on the new onboarding website step and is fixed |

## 13 Owner checklist

See the final report in the PR description: one prioritised list of the
external access needed.
