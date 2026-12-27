# Issue tracker (audit 2026-12-27)

"Fixed" means fixed on branch `qa/e2e-audit-2026-12-27` (draft PR #93). Nothing here is deployed.
"Verified by" says what proves the fix; "review" means code review and type check only.

## Fixed

| ID | Pri | Problem | Verified by |
|---|---|---|---|
| F1 | P0 | Any member could copy the platform Twilio account and read every tenant's numbers, balance and usage | unit tests of the guards; review |
| F2 | P0 | Payment link asked for the full amount after a part payment | pgTAP, unit test |
| F3 | P0 | A second invoice took over a journey's open payment | pgTAP |
| F4 | P0 | A reversed payment left the invoice paid | pgTAP |
| F5 | P0 | Two payable checkout links could exist for one invoice | review |
| F6 | P0 | A cancelled invoice could still get a payment link | pgTAP |
| F7 | P0 | Sending a stale draft could set a paid invoice back to sent | review |
| F8 | P1 | Numbers could be bought and calls placed without limit or role check | pgTAP (purchase limit); review |
| F9 | P1 | Text sent could differ from the text the owner approved | journey script |
| F10 | P1 | Unknown delivery could be sent twice (Gmail, campaigns, Meta) | unit test (Gmail lookup); review |
| F11 | P1 | Invoice email reported success when the PDF upload failed; link arrived as raw HTML | unit test (upload); review (HTML) |
| F12 | P1 | `company-logos` bucket had no migration (live probe: "Bucket not found") | pgTAP |
| F13 | P1 | Approved meeting proposal could carry other times than the stored ones | review |
| F14 | P1 | Any member, also read-only, could publish paid Meta ads or disconnect Meta/accounting | type check; review |
| F15 | P1 | Released or half-bought Twilio numbers could keep billing unnoticed | review |
| F16 | P2 | Totals counted reversed payments | review |
| F17 | P0 | Automatic Stripe sync could mark a new invoice paid with an older payment of the same amount. It now settles only a charge that names the invoice | unit test |
| F18 | P1 | Delayed payment methods (bank debit) were never registered | review |
| F19 | P2 | Daily platform call cap could be passed by concurrent requests | pgTAP (sequential); lock reviewed |
| F20 | P1 | Any member could connect or sync Dinero/e-conomic; the callback did not recheck who started it | type check; review |
| F21 | P1 | A finished journey could be taken over by a new invoice; repayment after a reversal did not restore it | pgTAP |

## Open

| ID | Pri | Problem | Note |
|---|---|---|---|
| O1 | P0 | A manual payment or cancellation does not close an open checkout link. Two requests at the same instant from the app and the sales engine are not serialised | new links now close the other's earlier ones; a late payment raises a critical alert and must be refunded by hand. A full fix reserves one session per invoice in the database |
| O2 | P2 | A repeat sale to the same customer starts no new journey; mission revenue is not reduced on refund | product decision |
| O4 | P2 | LinkedIn outreach can be queued or edited by read-only members | needs a database policy |
| O5 | P2 | `npm audit --omit=dev`: 24 advisories (1 critical, 8 high, 15 moderate) | update `dompurify` and `zod` in its own PR |
| O6 | P2 | SECURITY DEFINER functions callable by `anon` (reported 2026-11-10) | not re-verified |
| O7 | P2 | Trial companies can cause platform telephony costs | owner decision |
| O8 | P3 | 45 lint warnings | |

Checked and not a problem: social publishing already requires manager approval (earlier listed under role checks).
