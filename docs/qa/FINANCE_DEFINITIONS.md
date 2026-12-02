# Finance definitions (decision record — ISS-012, 2026-12-02)

One definition per business question. Every screen and RPC must use these.
Code: `src/lib/invoiceStatus.ts` (client) and `get_dashboard_summary()` /
`get_ambient_insights()` (SQL, migration `20261202170000_fix_invoice_aggregates_exclude_drafts.sql`).

| Term | Definition | Shown as |
|---|---|---|
| Issued invoice | status IN (`sent`,`paid`,`overdue`) | basis for all revenue figures |
| Draft | status = `draft` — not issued, never revenue, never overdue | "Kladder" |
| Cancelled | status = `cancelled` — void, never revenue, never overdue | — |
| Invoiced (Faktureret) this month / last month | sum of issued invoices by `created_at` month | Finance dashboard "Faktureret", revenue-by-day chart |
| Open | status IN (`sent`,`overdue`) | "Udestående" on Finance dashboard |
| Overdue | open AND `due_date` < now | "Forfaldne", dashboard "Pressure", ambient ribbon |
| Cash collected | completed, non-reversed payments by `paid_at` (unchanged) | "Cash collected" |
| Client "Omsat i år" | issued invoices in the calendar year (`issued_at`, fallback `created_at`) | client profile |

## Decision
Previously `monthValue`, `lastMonthValue` and the revenue-by-day chart summed
**all** invoices regardless of status, and "overdue" used `status <> 'paid'`
(matching `draft` and `cancelled`). Evidence: one unsent draft of 4.629,38 kr.
showed as "Faktureret denne måned 4.629 kr." and "Omsat i år 4.629 kr.".
A draft is a work-in-progress, not a business event; counting it overstated
revenue to management. This is a correction toward the documented label
("Faktureret"), not a new feature.

## Not changed (intentionally)
- `invoices.total` / `totalValue` (all invoices, all statuses) — not displayed as revenue.
- The Invoices page header "Total beløb" (sum of all listed invoices incl. drafts) — it is a list total, not a KPI. Revisit under UX review.

## Regression protection
- `supabase/tests/dashboard_invoice_aggregates.test.sql` (10 assertions, delta-based)
- `src/test/invoice-status.test.ts`
- Run SQL locally and isolated: `scripts/qa/run-sql-regression.sh`
