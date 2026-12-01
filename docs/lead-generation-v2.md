# Lead Generation V2

Work on the existing Lead Generation (`LeadGenerationPage` → `lead-gen-api` → `customers`). No new app, CRM or tables.

## Baseline (measured 2026-12-01, before any change)

Read-only aggregates from production, covering searches from 2026-08-19 to 2026-09-18. The sample is small: 7 searches from 2 tenants. Precision, cost per lead and owner accuracy were **not** measured.

| Measure | Value |
|---|---|
| Searches | 5 done (1 with no results), 1 failed, 1 cancelled |
| Average time, completed searches | 68 s |
| Results | 176 |
| With phone / email | 172 / 167. Results without an email were deleted, so the email share says nothing about coverage |
| With contact person | 10 (not checked for accuracy) |
| With CVR number | 0 |
| With address | 16 |
| Labelled `google_maps` / source URL on Google | 176 / 0 |
| Repeated website within a tenant | 9 |
| Known directories and "top 10" pages (pattern match) | 7 |
| Imported to the CRM | 0 |

Configured in production: Firecrawl, Apify, cvrlookup.dk and the AI model. Not configured: Google Places and Reacher (SMTP). No email had therefore been checked at mailbox level, including the 4 marked "verified".

The browser baseline on the deployed app is **not done**: it needs a logged-in user.

## Manual research so far

Three companies were looked up in the CVR register, out of the planned 10. No names are stored here.

- One matched the search well but was protected from advertising (reklamebeskyttet). Check this before spending money on research.
- One was "Nej" in CVR but "Reklamebeskyttet" in a directory. Treat conflicts as blocked until a person has checked.
- One company was still named after its founder, who was also a director, but a group had owned 100% of it since 2023. Founder, director, legal owner and decision maker must be separate fields.
- Beneficial owners need approved access in CVR. Show them as unknown, and never bypass the restriction.
- CVR shows home addresses of management. Never store them. Phone numbers in job ads are for applicants, so never use them for sales.
- Employee counts differed between sources (42 in CVR, 31 and 43 elsewhere). Store the source and date.

Do not scrape datacvr.virk.dk. Use the licensed lookup in `_shared/companyLookup.ts`.

## Step 1: fixes to the existing engine

| Problem | Fix |
|---|---|
| `DELETE /sessions/:id` deleted results by session id only, with the service role (cross-tenant) | Only the caller's own session can be deleted. Sessions with imported leads are kept |
| Import accepted another company's folder id | The folder must belong to the company |
| Company websites were fetched without SSRF protection | Uses the existing `guardedGet`, which checks every redirect. It does not resolve DNS |
| Every result without an email was deleted | Kept if it has a phone number or website |
| A city search also covered the whole country | A city is a hard limit. Unknown addresses are kept and marked `unknown` |
| Up to about 72 Firecrawl searches, with no deadline | At most 24, and discovery stops while there is time left to read websites |
| Cancel was checked only after 300 companies and then overwritten by "done" | Checked in every batch. The worker can only update a running session |
| Import matched leads by position and marked failed rows as imported | The lead reuses the result id, so retries cannot create duplicates. Only saved rows are marked |
| Address, city, country and CVR number were lost on import | Saved in their own fields |
| Mail domains such as Gmail gave "verified" | Only an SMTP check can give "verified" |
| `google_maps` was always given as the source | The actual source is stored |
| Four fixed English paths, English titles only, and a default title of "Owner" | Follows the site's own links. Danish, English and German titles, with a source URL and no guesses |
| The niche and excluded keywords filters were ignored | Both are applied |

## Not done yet

Owner Discovery (builds on PR #49), research evidence, the quality gate and advertising protection check, ICP and business matching, call strategies, the intelligence view, Cold Caller and dashboard integration, a persistent queue, and the before/after benchmark.

Advertising protection is **not** checked yet, so leads from this step must not be treated as cleared for cold calling.
