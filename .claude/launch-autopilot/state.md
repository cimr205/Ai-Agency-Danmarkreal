# State — E2E audit started 2026-12-27

Branch: qa/e2e-audit-2026-12-27 (from qa/connect-leads-growth 2c5bd586, PR #92; CI green there; nothing of #91/#92 deployed).

## Baseline (local, on 2c5bd586)
type-check ok, lint 0 errors / 45 warnings, vitest 1674 pass / 33 skipped (needs dummy VITE_SUPABASE_* env).

## Facts
- Live site talks to Supabase wzprtuffudjphuisfqnt. The Supabase MCP in this session points at the OLD, unreachable project vbxlpxh: do not use it as evidence about production.
- DB/E2E tests run in GitHub Actions only (project rule: no local heavy compute).

## Status
Fixes pushed to draft PR #93 (telephony, payments, approvals, invoice email, role checks). Documents in docs/audit/. Verdict: NOT RELEASE READY.

## Next
Open items in docs/audit/ISSUE_TRACKER.md; owner steps in docs/audit/OWNER_CHECKLIST.md.
