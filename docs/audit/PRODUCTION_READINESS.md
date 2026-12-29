# Production readiness (2026-12-27)

## Verdict: NOT RELEASE READY

- Production does not contain the fixes: #91, #92 and #93 are unmerged drafts. The P0 telephony hole is still live.
- Real Stripe, Gmail, Meta and Twilio flows are not verified.
- O1 (a checkout link can stay payable after a manual payment) is an open P0.
- No real company has completed the whole journey without technical help.

## Release order (each step needs the owner's approval)
1. Back up the production database.
2. Merge #91, #92, #93 in order.
3. Set up Supabase deploy credentials, then run `deploy-supabase.yml` (migrations before functions).
4. Stripe in test mode: subscription, Connect onboarding, invoice payment, part payment, refund.
5. Connect the company mailbox and send to an address you own.
6. One synthetic company through the whole journey in production, then one real pilot.

## Rollback
Frontend: redeploy the previous Vercel build. Functions: redeploy the previous commit. Migrations: follow the rollback note in each file.

## Operating costs
Not estimated: no production usage or invoices were available. Cost drivers: Supabase, Vercel, AI model calls, Twilio numbers (max 3 per company) and calls (max 100 a day per company on the platform account), Stripe fees.
