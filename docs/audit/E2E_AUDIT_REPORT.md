# End-to-end audit report (2026-12-27)

Verdict: **NOT RELEASE READY** (PRODUCTION_READINESS.md).

Method: baseline run, map of the system, code review of money, telephony, AI and email paths with an independent Codex review, fixes with tests, CI on draft PR #93. The audit did not cover every module; FEATURE_MATRIX.md marks what was not tested.

## Test runs
| Run | Result |
|---|---|
| Baseline 2c5bd586 (local) | type check ok; lint 0 errors, 45 warnings; vitest 1674 passed, 33 skipped |
| After fixes (local) | type check ok; lint 0 errors, 45 warnings; vitest 1679 passed, 33 skipped |
| Playwright, first fix commit e54fa98b | 512 passed, 1 failed |
| Database kernel, e54fa98b | failed only on the generated-types diff; types regenerated |
| Playwright, 270d309c | no tests ran: signup in global setup timed out after 30 s |
| Database kernel, 270d309c | passed |
| Final commit | see the checks on PR #93 |

The Playwright failure was `sales-engine.spec.ts` on tablet: success toasts did not disappear in 10 s, most likely because the pointer rested on them and paused their timers. The test now moves the pointer away and waits longer; nothing was removed.

Skipped vitest tests need a live environment and count as not run.

Reproduce: `VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_PUBLISHABLE_KEY=test-anon-key npm test`; database and browser tests run in GitHub Actions.

Findings: ISSUE_TRACKER.md (16 fixed, 8 open).
