# System architecture (audit 2026-12-27)

```
Browser (React 18 + TS + Vite, static on Vercel)
   │  Supabase JS (anon key + user JWT)
   ▼
Supabase project wzprtuffudjphuisfqnt (the one the live site uses)
   ├─ Auth
   ├─ Postgres + RLS (155 migration files)
   ├─ Storage (company-logos, invoice-documents: added by this audit, not yet applied)
   └─ 79 Deno edge functions ──► Stripe (platform + Connect), Gmail, Meta,
                                  Twilio, Dinero, e-conomic, AI providers
GitHub Actions: CI, database kernel, Playwright, scheduler (every 5 min)
src/mastra: agents and the sales-journey workflow
supabase/functions/_shared/journey: the growth-engine conductor
```

- Tenant boundary: `company_id` + RLS. Edge functions that use the service role must derive the company from the signed-in user.
- AI actions: `autopilot_actions` + `ai_action_policies`; anything without a policy waits for a person in the Control Room.
- Money: invoices, payments and payment references in Postgres; Stripe webhooks confirm payment.
- Secrets live in Supabase function secrets and GitHub Actions secrets. None are recorded here.

The Supabase MCP connection used by assistants points at an older, unreachable project (`vbxlpxhvojlaisxcipyh`). Do not use it as evidence about production.
