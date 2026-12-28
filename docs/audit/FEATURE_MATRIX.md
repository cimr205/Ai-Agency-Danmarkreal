# Feature matrix (audit 2026-12-27)

- **PASS**: an automated test in CI exercises it against an isolated stack with synthetic data and simulated providers. It says nothing about production.
- **PARTIAL**: some of the flow is tested.
- **BLOCKED**: needs credentials, accounts or approval only the owner can give.
- **NOT TESTED**: no evidence either way.

| Area | Status | Evidence / gap |
|---|---|---|
| Public pages, i18n, responsive | PASS | public-smoke, resilience-i18n, responsive-smoke |
| Login and auth forms | PASS | auth-login, auth-forms |
| Real signup email and password reset delivery | NOT TESTED | needs a real mailbox |
| Invitations and access control | PASS | invitations, access-control |
| Tenant isolation | PARTIAL | cross-tenant spec, journey two-tenant checks, pgTAP; not every table or edge function |
| CRM, deals, manual sales flow | PASS | crm-crud, deal-pipeline, sales-flow, manual-sales-flow |
| Growth engine / sales journey | PASS | sales-engine, journey integration script, pgTAP |
| AI approval (Control Room) | PASS | journey script, incl. "sent mail equals approved mail" |
| AI answer quality with a live model | NOT TESTED | see AI_AGENT_EVALUATIONS.md |
| Invoices, payments, balances | PASS | finance-edge, payment_integrity, payment_balance_binding |
| Invoice email with PDF link | PARTIAL | upload failure unit-tested; real delivery not tested |
| Stripe subscriptions and Connect (real) | BLOCKED | owner setup; no test-mode run in this audit |
| Gmail send/receive (real) | BLOCKED | owner mailbox and OAuth |
| Meta ads and social (real) | BLOCKED | Meta app and account |
| Twilio calls and numbers (real) | NOT TESTED | costs money; only helper unit tests and type check |
| Dinero / e-conomic | NOT TESTED | |
| HR time tracking, recruitment | PASS | hr-time-tracking, recruitment |
| HR leave, payroll, schedules, reports | NOT TESTED | pages exist, no spec |
| Calendar | PASS | calendar |
| Marketing studio, video studio, SEO | NOT TESTED | |
| LinkedIn outreach, bulk email, webhooks, MCP server, phone companion | NOT TESTED | |
| Platform admin | NOT TESTED | |
| Load, backup restore, disaster recovery | NOT TESTED | |
