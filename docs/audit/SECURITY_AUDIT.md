# Security audit (2026-12-27)

Scope: code review (own and an independent Codex review), automated tests in CI, and read-only probes of the live site. Not a penetration test.

## Found and fixed on the branch
Telephony takeover and cross-tenant exposure (F1), unlimited spend (F8), payment integrity (F2–F7), AI approval binding (F9), role checks on ad spend and disconnects (F14). See ISSUE_TRACKER.md.

**F1 is still live in production until #91–#93 are deployed.**

## Not verified
- Row-level security of every table and role combination; only the tested paths.
- Every service-role edge function for tenant derivation.
- Production RLS, secrets, auth settings, rate limits and backups (no access to the live project in this audit).
- Dependency advisories are listed, not fixed (O5, O6).

## Live probes (read-only)
The site's configuration points at the expected Supabase project. Several functions from #91 return 404 there, so that work is not deployed.
