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
| Closer | Negotiation dialogue | NOT IMPLEMENTED | |
| Booking | Google Calendar availability and booking | BLOCKED | needs Google Calendar OAuth |
| Payment | Stripe test-mode flow and tenant Connect | BLOCKED | needs Stripe test keys / Connect |
| Social | Comment parsing, intent, 7-day one-time private reply rule | MOCK TESTED | `social-comments.test.ts` |
| Social | Comment storage, lead creation, dedupe, isolation | VERIFIED CI (pgTAP) | `social_comment_leads.test.sql` |
| Social | Sending public/private replies | BLOCKED | needs Meta app review (pages_messaging, instagram_manage_messages) |
| Social | TikTok | NOT IMPLEMENTED | TikTok has no equivalent comment-to-DM API in scope |
| Ads/SEO/GEO | Budget guard, audits | NOT IMPLEMENTED | |
| Learning | Mission scorecard from records; one learning record per ended mission | VERIFIED CI (pgTAP) | `mission_scorecard.test.sql` |
| Learning | Strategy optimisation from learning records | NOT IMPLEMENTED | |

## Next steps (in order)

1. Keep CI green: database-kernel, edge-functions, type drift.
2. Incremental Gmail sync from `gmail_history_id`, then route replies through
   the reply classifier.
3. Calendar booking contract (free/busy, create, cancel) behind permission.
4. AI quote drafting from confirmed prices with discount cap, then acceptance
   link → invoice → Stripe test payment.
5. Meta comment webhook → lead, with dedupe and allowed private reply.
6. Learning records per mission outcome; evaluation dashboard.

## Owner actions

See the final report for the full checklist. Secrets go in Supabase
function secrets or GitHub Actions secrets, never in chat or the repository.
