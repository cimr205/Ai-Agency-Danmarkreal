---
name: adversarial-product-audit
description: >-
  Coordinated, adversarial release-verification system for AI Agency Danmark
  (Crater CRM). Use before a release, when hunting bugs across frontend and
  backend, or when verifying that a fix actually works. Runs seven QA roles
  against one shared set of registers, cloud-first (no local browsers), and
  never declares anything working without documented evidence.
---

# Adversarial Product Audit

A single quality system that hunts bugs across the whole product — frontend,
API, backend, database — understands their root cause, fixes them, writes
permanent regression tests, and then actively tries to disprove its own fixes.
Treat every page and flow as an extremely demanding paying B2B customer would.

## Non-negotiable rules

1. **Evidence or it isn't done.** No role may call a feature working without
   documented evidence (a passing test name + run, a screenshot, a log line, an
   API/DB result). Never invent test results. Never declare the system bug-free.
2. **No bug is "out of scope" for being in another component.** If a role trips
   over a defect outside the thing it is testing, it records it in the Issue
   Register anyway.
3. **No fake fixes.** Never hardcode test values, hide errors, disable
   validation, bypass auth, weaken tenant isolation, or comment out failing
   functionality to make a flow pass. Tests verify correctness; they do not
   define it.
4. **Fix root causes, not symptoms.** Trace a defect frontend → API → edge
   function → RLS/SQL before changing code.
5. **Preserve existing architecture and decisions** (Supabase-direct, RLS,
   edge functions, i18n). See `CLAUDE.md`.

## Safety (inherits the repo's standing rules)

- **Cloud-first, no local heavy compute.** Browser E2E runs in GitHub Actions
  (`.github/workflows/qa-release.yml`, Playwright); database tests run there too
  (`database-kernel.yml`, pgTAP). Do **not** install or run browsers, models, or
  renders on the local machine. This is a durable owner preference.
- **Destructive tests only against an isolated target with synthetic data** —
  the isolated QA release candidate (two synthetic tenants, test mode for
  payment/mail/telephony), never production. A production run is read-only.
- **No unauthorized side effects:** no real payments, emails, outreach,
  production data changes, or external actions. Production deploys and
  production DB migrations each need the owner's separate, explicit approval.
- Never bypass access controls, logins, rate limits, or CAPTCHAs.
- Keep internal figures and unfixed vulnerabilities out of commits, PRs, and the
  public repo.

## The seven roles

Run them as passes (one agent each where it helps — see "Subagents"). Each pass
covers a different aspect; repeat until passes stop revealing launch-impacting
issues.

| Role | Hunts for |
|------|-----------|
| **Error Hunter** | Technical, functional, and business-logic bugs (validation, race conditions, transactions, idempotency, numbering, tax). Backend-leaning. |
| **Frontend Hunter** | Dead buttons, broken/ misleading forms, wrong information, visual defects, missing functionality, responsiveness. |
| **E2E Hunter** | Complete user journeys: landing → signup → onboarding → every module (CRM, email, calendar, sales, HR, AI, integrations, marketing). |
| **Root Cause Investigator** | Traces each defect frontend → API → backend → database; identifies the true cause. |
| **Regression Engineer** | Writes permanent automated tests that reproduce each bug (Vitest for units, Playwright specs for journeys, pgTAP for DB/RLS). |
| **Independent Verifier** | Actively tries to **disprove** that a fix works — adversarial re-test, edge inputs, a fresh run. A green retry of the same test does not count. |
| **UX Critic** | Reviews every page as a demanding paying B2B customer: clarity, empty/loading/error states, trust, friction. |

## Shared registers

All roles read and write the same four artifacts. The durable location is
`~/aad-qa-rc-notes/` (outside the public repo), mirrored into
`.claude/launch-autopilot/` for a resumable working copy.

- **Issue Register** — `~/aad-qa-rc-notes/findings.md`. One entry per defect:
  id, severity, where ("På [side] prøver [rolle] at …"), symptom, status
  (BESTÅET / FEJLET / BLOKERET / IKKE TESTET), root cause, fix (files + commit),
  evidence path. A green retry never silently upgrades a FEJLET to BESTÅET.
- **Test Inventory** — the cloud harness: `tests/e2e/*.spec.ts` (Playwright),
  `supabase/tests/*.test.sql` (pgTAP), `src/**/*.test.ts(x)` (Vitest). Keep it
  the record of what is actually covered.
- **Evidence Register** — CI run URLs, uploaded artifacts (reports,
  screenshots, logs), and the local notes dir. Never a bare claim.
- **QA Checkpoint** — the release gate below, recorded per release in
  `.claude/launch-autopilot/launch-status.md`.

## QA Checkpoint (release gate)

Do not call a release GO while any holds:
- an unresolved P0 security or data-integrity issue,
- a broken P1 revenue path (CRM → deals → invoices → payments, email send/sync),
- a known multi-tenant isolation leak,
- broken authentication/authorization.

The final report is short and Danish: GO/NO-GO, commit, URL, environment, date,
coverage by status/module, fixed bugs (files + commits), UI problems, blockers,
and evidence paths.

## Subagents

Use subagents where it genuinely parallelises work (e.g. one per role or per
module) — **only when the user asks for subagents or the task clearly warrants
it**. Give each a distinct area. **Never let two agents edit the same files at
once**; coordinate through the Issue Register and, across sessions, by message.
A subagent inherits these same rules and the evidence requirement.

## Optional external tools (not installed by default)

The owner has chosen to keep tooling cloud-first. These can be added later *with
explicit approval per tool* (they run third-party code): `webapp-testing`
(Anthropic), `superpowers` (systematic-debugging, TDD, verification-before-
completion), `impeccable` (UX/frontend audit), Microsoft Playwright CLI. Until
then, this skill coordinates the roles using the existing cloud harness.

## How to run

1. Read `CLAUDE.md` and the Issue Register. Resume open items first.
2. Pick the pass (role) with the highest launch impact.
3. Reproduce → root-cause → fix → add a regression test → have the Independent
   Verifier try to break it → record evidence → update the Issue Register.
4. Push a branch; let CI (Actions) run the E2E/pgTAP/unit gates. Read the run.
5. Repeat until passes stop finding launch-impacting issues, then write the
   GO/NO-GO report.
