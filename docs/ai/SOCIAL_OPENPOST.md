# Social publishing: UGCdrop → Claude → OpenPost (Instagram, TikTok)

Status: **implemented and verified locally, not verified in production.** Nothing below claims that OAuth or a real post works.
That needs the external steps at the end, then one test post on each platform.

## Decision (resolves OWNER_DECISIONS #9 for Instagram/TikTok)

| Concern | Choice | Why |
|---|---|---|
| Social account connector | **OpenPost** ([getopenpost/openpost](https://github.com/getopenpost/openpost), self-hosted, AGPL-3.0). It is the **only** connector. | It has documented OAuth and publishing for Instagram (Business/Creator) and TikTok through the platforms' official APIs, and an HTTP API with `Idempotency-Key`. The other project called "OpenPost" (rodrgds/openpost, MIT) supports neither Instagram nor TikTok. |
| LLM | **Claude only** (Anthropic Messages API, `ANTHROPIC_API_KEY`, `SOCIAL_CLAUDE_MODEL`, default `claude-sonnet-5-5`). | The platform's `ai-router` serves only free models (OpenRouter/Groq), and growth-os falls back to Ollama, so neither can be bound to Claude-only. With Claude missing the flow returns BLOCKED and never switches model. The DB also rejects a post that records a non-`claude-*` model. |
| Asset source | **UGCdrop MCP** (`https://mcp.ugcdrop.com/mcp`, OAuth). | It is official. UGCdrop does not publish its tool names, so none are hard-coded: `UGCDROP_ASSET_TOOL` is chosen from the live `tools/list`. |
| Not used | n8n, scraping, browser automation, cookie/session reuse, unofficial endpoints. | Not needed and not allowed. |

**AGPL-3.0.** We call OpenPost's HTTP API from a separate, unmodified instance. No OpenPost code is copied into this repo. If you ever modify OpenPost and offer it over a network, you must publish the modified source to its users. Keep the deployment unmodified, or publish your fork.

## How the flow works

1. **Connect** (`social-connect`, owners/admins only):
   - `set_workspace` links a company to one OpenPost workspace (unique per workspace, verified against the token's workspaces). Platform operator (`system_admin`) only, because the shared token sees every workspace. A company with connected accounts keeps its workspace.
   - A company has at most 10 connected accounts (`needs_reauth` counts), enforced by the `social_accounts_limit` trigger. Accounts that do not fit are reported as `skipped_over_limit`; they still exist in OpenPost.
   - `start` returns OpenPost's `GET /accounts/{platform}/auth-url`. The user signs in at Instagram/Meta or TikTok.
   - `complete` (or `sync`) reads `GET /accounts` and stores the accounts per tenant. If OpenPost leaves a pending account selection, `complete` can finish it with `connection_id` + `selection_ids` (`/accounts/selections/{id}/complete`), after checking that the selection belongs to the tenant's workspace.
   - Platform grants stay encrypted inside OpenPost. AAD stores only account ids.
   - `disconnect` (`DELETE /accounts/{id}`) or revoke (`DELETE /accounts/{id}/grant`) also cancels the account's unsent posts.
   - OpenPost's own OAuth callback is `https://<openpost>/api/v1/accounts/{instagram|tiktok}/callback`. OpenPost does not document a way to return the browser to AAD afterwards, so the page has an "I have signed in – fetch accounts" step.
2. **Compose** (`social-compose`):
   - Fetches the UGCdrop asset through MCP. Its metadata is treated as untrusted.
   - Loads the tenant's brand sources (`social_brand_sources`).
   - Calls Claude with the versioned prompt `social-caption@1` (`_shared/social/prompts/socialCaption.v1.ts`).
   - Claims whose source id we did not send are stored as `unverified_claims`.
   - Applies the account policy (quiet hours, daily limit, gap).
   - Stores the post with prompt version, model, input references, `payload_hash` and a deterministic `idempotency_key`.
3. **Approve and publish** (`social-publish`):
   - Approval is bound to `payload_hash`. Any edit clears it, enforced by a DB trigger.
   - The first post on every account needs a human.
   - After that, AUTO mode may approve its own posts within that account's limits. A post with unverified claims always needs a human.
4. **Worker** (`_shared/social/worker.ts`):
   - Takes an atomic claim (`social_claim_post_for_publish`, per-account advisory lock: emergency stop, pause, connection, approval, max/day, gap).
   - Then: upload session → `POST /publications` with `Idempotency-Key` → `/schedule` or `/publish-now` with `expected_revision`.
   - The publication id is persisted at once, and later attempts re-read it instead of creating another.
   - 429 honours `Retry-After`. Timeouts and 5xx retry with the same key. 401 and 409 are not retried blindly. `provider_readiness` shows BLOCKED.
5. **Status** (`social-status-sync`, GitHub scheduler every 5 min, `SOCIAL_CRON_SECRET`):
   - OpenPost documents no outgoing webhooks, so it polls `GET /publications/{id}`.
   - "Published" is recorded only when the provider returns a post id or URL. A rendition retry is requested only after a fresh read shows a retryable failure.

TikTok privacy and visibility are not set by AAD. OpenPost applies what the connected account allows. An unaudited TikTok app can post only `SELF_ONLY` from private accounts.

## Files

- `supabase/migrations/20261212120000_social_publishing_openpost.sql`: tables, RLS, claim function, payload guard.
- `supabase/functions/_shared/social/`: portable core (adapter, policy, worker, Claude, UGCdrop MCP, crypto, readiness) with `*_test.ts`.
- `supabase/functions/_shared/socialEdge.ts`, `social-connect`, `social-compose`, `social-publish`, `social-status-sync`: the edge functions.
- `src/pages/app/marketing/SocialPublishingPage.tsx`, `src/hooks/api/useSocialPublishing.ts`: route `/:locale/app/marketing/social`.
- `supabase/functions/social.env.example`: every secret, with comments.
- `supabase/tests/social_publishing.test.sql` (pgTAP) and `supabase/tests/social_claim_concurrency.sh`.

## One-time external steps (cannot be skipped in code)

1. Deploy OpenPost on a **public HTTPS** domain, with persistent storage and `OPENPOST_APP_URL`/`OPENPOST_MEDIA_URL` public. Meta and TikTok fetch media from it. Guide: <https://openpo.st/docs/self-hosting/>.
2. **TikTok:** create a developer app with Login Kit + Content Posting API. Request `video.publish` (Direct Post) and/or `video.upload`. Set the redirect `https://<openpost>/api/v1/accounts/tiktok/callback` and verify the media domain/URL prefix. Pass the integration review, then apply for the **audit**. Until then posts are `SELF_ONLY`. Guides: <https://openpo.st/docs/self-hosting/integrations/tiktok>, <https://developers.tiktok.com/doc/content-posting-api-get-started>.
3. **Instagram:** create a Meta app (Instagram API with Instagram Login, or Facebook Login for Business). Request `instagram_business_basic` + `instagram_business_content_publish`, or `instagram_basic` + `instagram_content_publish`. Set the redirect `https://<openpost>/api/v1/accounts/instagram/callback`. Complete Meta App Review and business verification. In development mode only invited testers can connect. Guide: <https://openpo.st/docs/self-hosting/integrations/instagram>.
4. Add both provider apps in OpenPost (`OPENPOST_PROVIDER_APPS`: `provider`, `client_id`, `client_secret`, `redirect_uri`) and create an API token (`api:read` + `api:write`).
5. Set the Supabase secrets from `social.env.example`, deploy the 4 functions, and apply the migration. Production deploys and production DB migrations each need the owner's explicit approval.
6. In the app, as owner:
   - As the platform operator: link each company's OpenPost workspace.
   - Connect UGCdrop and choose `UGCDROP_ASSET_TOOL` from "Show UGCdrop tools".
   - Connect each Instagram/TikTok account.
   - Approve the first post on each account.
   - Set AUTO limits.
7. Add `SOCIAL_STATUS_SYNC_URL` and `SOCIAL_CRON_SECRET` as GitHub secrets.
8. **Verify on test accounts:** one real post on Instagram and one on TikTok, with status and URL confirmed. Only then may this be called "working in production".

## Publishing from the content engine and YouTube replies (2026-12-28)

- `content-campaign` action `publish` (owner, admin, manager) stores a `social_posts` row with `source_kind = 'content_campaign'`, approved by the clicking user, and runs the same worker as the UGCdrop flow. Daily limit, gap, pause and emergency stop apply.
- The file stays in the private `content-media` bucket; the worker downloads it and uploads it to OpenPost. The database only accepts the company's own path.
- Platforms: Instagram, Facebook, LinkedIn, TikTok, YouTube, Google Business. YouTube needs a title and visibility, TikTok a visibility; both are sent on an explicit rendition.
- `social-status-sync` also reads OpenPost's collected comments (`GET /engagement`) for active YouTube rules and queues one public reply per person. A reply counts as sent only when OpenPost reports `replied_at`.
- **TikTok has no automatic replies.** OpenPost collects no TikTok comments, and TikTok's official Business SDK only documents replies to comments on ads.

**Not verified against a running OpenPost instance.** Request shapes were read from OpenPost's source (commit `6a15ac6`) and API docs. Before real use, publish one test post per platform and confirm: the rendition settings are accepted, `GET /engagement` returns YouTube comments for the publication, and a queued reply appears. Google Business availability in OpenPost is unclear (its pages disagree). Each platform also needs its own provider app, scopes and review in OpenPost.
