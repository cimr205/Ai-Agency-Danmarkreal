# Growth Engine: inventory and plan

Status date: 2026-12-22. Branch `feat/growth-engine` from `main` 26f7914.
Source brief: the owner's implementation mandate "Autonomous Growth & Business
Operating System" (private PDF). This file maps that brief onto the code that
already exists, so new work extends it instead of adding parallel systems.

A README or this file is not proof that something works live. Status values:
**implemented** (code exists and has tests), **bridge missing** (parts exist but
are not connected), **not implemented**.

## 1. Inventory

| Capability | Owner files | Database | Integration | Status | Evidence | Blocker |
|---|---|---|---|---|---|---|
| Event ledger / outbox | `supabase/migrations/20260912000001_operating_kernel.sql` (`emit_workspace_event`) | `workspace_events` (idempotency_key, external_event_id, correlation_id, causation_id, status, attempts) | all | implemented | `supabase/tests/operating_kernel.test.sql` | — |
| Durable workflow runtime (lease, retry, DLQ, side-effect reservation) | `20260912000003_phase3_execution.sql`, `supabase/functions/workflow-runner` | `workflow_runs`, `workflow_step_runs`, `workflow_side_effects` | GitHub cron drain | implemented | `phase3_execution.test.sql`, `runtime_concurrency.sh` | — |
| Action registry + validator | `supabase/functions/ai-operating-manager/index.ts` (`ACTIONS`, `validateInput`, `canExecute`) | `autopilot_actions`, `ai_action_audit` | internal, Gmail, Composio | implemented | `ai_operating_manager.test.sql` | — |
| Approval of actions | same + `claim_ai_action_execution` | `autopilot_actions.status` | — | implemented (every action needs a human) | same | — |
| **Standing permissions (policy-based autonomy)** | — | — | — | **not implemented** → slice 1 of this branch | — | — |
| Legacy autopilot execute | `supabase/functions/autopilot-execute` | `autopilot_actions` | Gmail | forwards to the operating manager registry | code review | none |
| Company memory | `ai_company_memory` (observation / inferred / confirmed) | same | — | bridge missing: no source, valid_until, version | schema | slice 2 |
| Signals / priorities | `ai_signals`, `ai-operating-manager` `refreshSignals` | same | — | implemented | — | — |
| Growth OS worker (Railway) | `growth-os/service/main.ts`, `_shared/growth-os/*` | `growth_tasks`, `growth_budgets`, `growth_approval_requests`, `growth_learning_records`, `growth_audit_log` | OpenRouter, GA4, GSC | implemented (SEO, analytics) | Deno tests in `_shared/growth-os/*_test.ts` | — |
| Missions / goals with budget, deadline, stop rules | `onboarding_goal` column only | — | — | not implemented | — | slice 3 |
| Onboarding: CVR | `CvrLookupField`, `cvr-search`, `_shared/companyLookup.ts` (cvrbase.dk / cvrlookup.dk) | `company_lookup_cache` | cvrbase.dk | implemented | `src/test/company-lookup.test.ts` | — |
| Onboarding: website analysis | `WebsiteAnalysisStep.tsx`, `website-analysis`, `_shared/websiteAnalysis.ts` | `business_analyses` | Firecrawl v2 | implemented | `src/test/website-analysis.test.ts` | — |
| Onboarding interview | — | — | — | not implemented | — | slice 2 |
| Lead research | `lead-gen-api`, `_shared/leadSources.ts`, `leadCvr.ts` | `lead_gen_sessions`, `customers` | Firecrawl, Google Places, Apify, CVR | implemented | many `src/test/lead-*` | provider keys |
| Brave / TED / news adapters | — | — | — | not implemented | — | slice 5 |
| Meta lead webhook | `meta-lead-webhook` (+ `process.ts`), `ingest_meta_lead` | `provider_webhook_receipts`, `meta_leadgen_events` | Meta | implemented; failed receipts now retried (this branch) | `src/test/webhook-receipt-retry.test.ts` | Meta app review |
| Stripe payment / subscription webhooks | `stripe-payment-webhook`, `stripe-subscription-webhook` | `payments`, `invoice_payment_references` | Stripe | implemented; failed receipts now retried (this branch) | same | — |
| Gmail send / sync | `gmail-auth`, `gmail-sync`, `gmail-send` | `email_accounts`, email tables | Gmail | implemented (polling) | — | — |
| Gmail push (watch + Pub/Sub) | — | — | — | not implemented | — | Pub/Sub topic (owner) |
| Suppression / unsubscribe | `email_suppression_list` | same | — | implemented; fix pending on branch `fix/unsubscribe-suppression` | — | — |
| Quotes → invoice → payment | `transition_quote`, `quote_to_invoice`, `register_invoice_payment*`, `create-invoice-checkout` | `quotes`, `invoices`, `payments` | Stripe (platform account) | implemented | `connected_business_flows.test.sql` | Stripe Connect for tenant merchants: not implemented |
| Calendar booking | `calendar_events` | same | Google Calendar (branch `feature/google-calendar-and-qa`) | bridge missing: no free/busy | — | slice 4 |
| Organic social | `social-*`, `_shared/social/*` (OpenPost) | `social_posts`, `social_automation_policies` | OpenPost | implemented in repo; migration not applied in new project | `social_publishing.test.sql` | OpenPost keys |
| Comment-to-conversion, TikTok | — | — | — | not implemented | — | provider access |
| Meta Ads | `meta-sync`, `meta-ads-ai`, `meta-publish-campaign` | `meta_*` | Meta | implemented | — | — |
| SEO / GEO | Growth OS SEO autopilot | `growth_seo_*` | GSC, Vercel hook | implemented | Deno tests | — |
| Mastra | `src/mastra/*` (diagnostic + department agent prompts), `model-router.ts` | — | LOCAL_LLM_* | foundation only | `docs/ai/MASTRA_*` | — |
| Model router | `_shared/operatingModelRouter.ts`, `ai-router` | — | Groq / OpenRouter free | implemented | `aiRouter_test.ts` | — |

## 2. Event-to-result loop

```
provider / user / schedule
        │  (signature verified, tenant from server-side mapping)
        ▼
provider_webhook_receipts ──► emit_workspace_event ──► workspace_events (outbox)
                                                         │
                                 enqueue_matching_workflows / ai-operating-manager signals
                                                         ▼
                              proposed action (autopilot_actions, typed + validated)
                                                         │
                                    evaluate_ai_action_policy  (this branch)
                               allow │                    │ require_approval / deny
                                     ▼                    ▼
                     claim (policy re-checked)      Control Room request
                                     │                    │ owner approves once / grants rule / rejects
                                     ▼                    ▼
                          execute handler ──► verify ──► ai_action_audit + workspace_events
                                                         ▼
                                            outcomes ──► learning records
```

## 3. Prioritised backlog

1. **Policy engine** (this branch, slice 1): standing grants with scope, limits,
   validity and revision history; deterministic server evaluation; re-check at
   claim time; revoke; Control Room toggles. Webhook receipt retry included.
2. Business memory with source, valid_until, version and approval; onboarding
   interview that only asks for missing facts; first growth plan.
3. Missions: goal → plan with budget, deadline, success and stop criteria;
   parent/child steps on the existing workflow runtime.
4. Inbound A–Z in QA: Meta/website/Gmail → qualified lead → reply → booking →
   quote → accept → payment reconciliation.
5. Research adapters (CVR, Brave, Firecrawl, TED) behind one connector contract.
6. Outreach with consent evidence, suppression, reply classification.
7. Organic social comment-to-conversion; 8. Ads + SEO/GEO budget guard;
9. Learning, evals, recovery dashboards.

Production deploys and production migrations need the owner's separate approval.
