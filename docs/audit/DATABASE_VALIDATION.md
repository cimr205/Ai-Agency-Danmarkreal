# Database validation (2026-12-27)

The "Database kernel" workflow runs a clean install of all migrations, an update path, pgTAP, a two-tenant journey script, concurrency scripts and a generated-types diff on a throwaway stack. Current result: see the checks on PR #93.

New migrations (rollback notes in each file):

| Migration | Change |
|---|---|
| 20261227140000_telephony_access | `phone_purchases`, `platform_calls`, purchase and call limits, clients can no longer delete `phone_provisions` |
| 20261227141000_payment_balance_and_binding | outstanding balance, reversal reopens invoice, journey keeps its open invoice |
| 20261227142000_invoice_storage | storage buckets and company-scoped policies |

None has been applied to production. Before applying: take a backup, and check for invoices already marked paid without covering payments (the new triggers act on changes, not on old rows).

Not tested: restore from backup, behaviour on production data volume.
