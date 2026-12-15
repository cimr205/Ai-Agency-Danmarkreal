import { MAX_LOOKUPS_PER_LEAD } from '../../supabase/functions/_shared/leadCvr';
// Regression coverage for lead-gen-api, the edge function actually backing
// the live, routed Lead Generation UI (src/pages/app/crm/LeadGenerationPage.tsx
// via src/hooks/api/useLeadGen.ts). This is the real lead-search feature;
// the separately-deployed `lead-generation-chat` function implements
// overlapping functionality (SSE chat-based search) but has no frontend
// caller anywhere — see docs/launch/VERSION_2_STATUS.md. Building a second
// UI for it would duplicate this already-shipped feature, so this file
// hardens the one that's actually live instead.
//
// Deno edge function — can't be imported into this Vite/tsc project (same
// constraint as the other *-live.test.ts files in this directory). Guarded
// via source-text assertions.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(
  path.resolve(process.cwd(), 'supabase/functions/lead-gen-api/index.ts'),
  'utf-8',
);

describe('lead-gen-api — authenticated routes', () => {
  it('getAuthContext rejects a missing/invalid session before resolving a company', () => {
    expect(SRC).toMatch(/if \(!authHeader\) throw new Error\("Unauthorized"\)/);
    expect(SRC).toMatch(/if \(error \|\| !user\) throw new Error\("Unauthorized"\)/);
  });

  it('fails closed when the authenticated user has no company', () => {
    expect(SRC).toMatch(/if \(!profile\?\.company_id\) throw new Error\("No company associated"\)/);
  });

  it('every session/result query is scoped by the caller\'s own company_id, not a client-supplied one', () => {
    const scopedCalls = SRC.match(/\.eq\("company_id", companyId\)/g) ?? [];
    expect(scopedCalls.length).toBeGreaterThanOrEqual(3);
  });

  it('refuses a new search while one is already running for the company, auto-completing only genuinely stuck sessions', () => {
    expect(SRC).toMatch(/STUCK_SESSION_THRESHOLD_MS/);
    expect(SRC).toMatch(/return errorResponse\("A session is already running", 409\)/);
  });

  it('import only moves result_ids that belong to the caller\'s own session/company (not an arbitrary id list)', () => {
    expect(SRC).toMatch(/action === "sessions" && resourceId && subAction === "import"/);
  });
});

describe('lead-gen-api — /worker route (fixed 2026-11-11)', () => {
  // Was: no auth beyond the platform's verify_jwt (accepts the public anon
  // key), and companyId trusted straight from the request body with no
  // check that sessionId actually belonged to it. Fixed by (1) requiring the
  // Authorization header to be this function's own service-role secret, and
  // (2) re-deriving company_id from the session row itself rather than
  // trusting the body.
  const workerBlockMatch = SRC.match(/if \(req\.method === "POST" && action === "worker"\) \{[\s\S]*?\n {4}\}/);

  it('the worker route exists and is isolated to its own block', () => {
    expect(workerBlockMatch).not.toBeNull();
  });

  it('rejects any caller whose Authorization header is not this function\'s own service-role secret, compared in constant time', () => {
    expect(workerBlockMatch![0]).toMatch(/constantTimeEqual\(authHeader, `Bearer \$\{SUPABASE_SERVICE_ROLE_KEY\}`\)/);
    expect(workerBlockMatch![0]).toMatch(/return errorResponse\("Unauthorized", 401\)/);
  });

  it('never trusts the client-supplied companyId for the actual work — re-derives it from the session row', () => {
    expect(workerBlockMatch![0]).toMatch(/\.from\("lead_gen_sessions"\)\.select\("company_id"\)\.eq\("id", sessionId\)/);
    expect(workerBlockMatch![0]).toMatch(/session\.company_id !== companyId/);
    expect(workerBlockMatch![0]).toMatch(/runPipeline\(sessionId, session\.company_id,/);
  });

  it('the one legitimate caller (startPipelineWorker) sends the matching service-role Authorization header', () => {
    const starter = SRC.slice(SRC.indexOf('async function startPipelineWorker'), SRC.indexOf('async function runPipeline'));
    expect(starter).toMatch(/functions\/v1\/lead-gen-api\/worker/);
    expect(starter).toMatch(/Authorization: `Bearer \$\{SUPABASE_SERVICE_ROLE_KEY\}`/);
  });

  it('answers 202 before the search and every start waits for that answer', () => {
    expect(workerBlockMatch![0]).toMatch(/inBackground\(runPipeline\(/);
    expect(workerBlockMatch![0]).not.toMatch(/await runPipeline/);
    expect(workerBlockMatch![0]).toMatch(/jsonResponse\(\{ started: true \}, 202\)/);
    const calls = SRC.match(/(?<!function )(?:await )?startPipelineWorker\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.filter((c) => !c.startsWith('await'))).toHaveLength(0);
  });

  it('rejects a resume state that is not well formed', () => {
    expect(workerBlockMatch![0]).toMatch(/parseResume\(body\.resume\)/);
    expect(workerBlockMatch![0]).toMatch(/Invalid resume state", 400/);
  });
});

describe('lead-gen-api — enrichment spread over requests', () => {
  const pipeline = SRC.slice(SRC.indexOf('async function runPipeline'), SRC.indexOf('// ─── Route Handler'));

  it('enriches at most ENRICH_PER_RUN places per request and hands the rest on', () => {
    expect(SRC).toMatch(/const ENRICH_PER_RUN = 20;/);
    expect(pipeline).toMatch(/Math\.min\(places\.length, first \+ ENRICH_PER_RUN\)/);
    expect(pipeline).toMatch(/resume: \{ places, queryVariants, offset: next, run: run \+ 1,/);
  });

  it('caps the number of requests, and then says the search stopped early', () => {
    expect(SRC).toMatch(/const MAX_ENRICH_RUNS = \d+;/);
    expect(pipeline).toMatch(/run \+ 1 < MAX_ENRICH_RUNS/);
    expect(pipeline).toMatch(/stoppedEarly = true/);
  });

  it('a later request dedups against the leads this search already saved', () => {
    expect(pipeline).toMatch(/if \(!resume\) page = page\.neq\("session_id", sessionId\)/);
  });

  it('a search is stuck only when it stops saving progress', () => {
    expect(SRC.match(/new Date\((?:s|session)\.updated_at \?\? (?:s|session)\.created_at\)/g)).toHaveLength(2);
  });
});

describe('lead-gen-api — resilience', () => {
  it('external fetches are time-bounded, not allowed to hang the pipeline indefinitely', () => {
    expect(SRC).toMatch(/async function fetchWithTimeout/);
    expect(SRC).toMatch(/AbortController/);
  });

  it('an Apify fallback failure is caught and logged, not left to crash the whole search', () => {
    const apify = SRC.slice(SRC.indexOf('async function searchPlacesViaApify('), SRC.indexOf('// ─── Google Places'));
    expect(apify).toMatch(/\} catch \(error\) \{\s*console\.warn\("Apify fallback error:"[^\n]*\n\s*return failed\(/);
  });
});

describe('lead-gen-api — data integrity (fixed 2026-12-01)', () => {
  it('never deletes results: not by session id alone (cross-tenant) and not for lacking an email', () => {
    expect(SRC).not.toMatch(/from\("lead_gen_results"\)\.delete\(\)/);
  });

  it('deletes a session only for the caller\'s company, and not once its leads are imported', () => {
    const block = SRC.match(/req\.method === "DELETE" && action === "sessions"[\s\S]*?\n {4}\}\n/)![0];
    expect(block).toMatch(/\.eq\("company_id", companyId\)\.eq\("imported", true\)/);
    expect(block).toMatch(/409/);
    expect(block).toMatch(/from\("lead_gen_sessions"\)\.delete\(\)\s*\.eq\("id", resourceId\)\.eq\("company_id", companyId\)/);
  });

  it('the worker only writes to a session that is still running, so cancelling sticks', () => {
    const pipeline = SRC.slice(SRC.indexOf('async function runPipeline'), SRC.indexOf('// ─── Route Handler'));
    expect(pipeline.match(/from\("lead_gen_sessions"\)\s*\.update\(/g)).toHaveLength(1);
    expect(pipeline).toMatch(/\.eq\("id", sessionId\)\.eq\("status", "running"\)/);
  });

  it('import is idempotent, and checks that the folder belongs to the company', () => {
    expect(SRC).toMatch(/\{ onConflict: "id", ignoreDuplicates: true \}/);
    expect(SRC).toMatch(/from\("lead_folders"\)\.select\("id"\)\s*\.eq\("id", folder_id\)\.eq\("company_id", companyId\)/);
  });

  it('compares with customers as well as leads, at search and at import', () => {
    const helper = SRC.slice(SRC.indexOf('async function loadCrmIdentities'), SRC.indexOf('// ─── Main Pipeline'));
    expect(helper).toMatch(/\.eq\("company_id", companyId\)/);
    expect(helper).not.toMatch(/record_type/);
    expect(SRC.match(/await loadCrmIdentities\(supabase, companyId\)/g)).toHaveLength(2);
  });

  it('reports an interrupted search as failed, not as done', () => {
    expect(SRC).not.toMatch(/auto-fuldført/);
    // Two stuck checks, and a search whose worker could not be started.
    expect(SRC.match(/error_message: INTERRUPTED_MESSAGE/g)).toHaveLength(3);
  });

  it('reads company websites only through the SSRF guard', () => {
    const start = SRC.indexOf('async function scrapeWebsite');
    const end = SRC.indexOf('// ─── Place Types');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const scrape = SRC.slice(start, end);
    expect(scrape).toMatch(/guardedGet\(url/);
    expect(scrape).not.toMatch(/redirect: "follow"/);
  });
});

describe('lead-gen-api — AI search variants', () => {
  it('logs only a reason code and a count, never the search', () => {
    const logs = SRC.split('\n').filter((line) => /console\.(log|warn|error)/.test(line));
    expect(logs.filter((line) => /cleanQuery|\$\{query\}/.test(line))).toEqual([]);
    expect(SRC).toMatch(/reason=\$\{expansion\.reason\} variants=\$\{queryVariants\.length\}/);
  });
});

describe('lead-gen-api — company data only', () => {
  it('never reads, stores, counts or logs people from company websites', () => {
    expect(SRC).not.toMatch(/contact_person_name|contact_role|website_people|contactPerson|linkedin_url|linkedinUrls|extractContactPersons/);
    expect(SRC).not.toMatch(/med kontaktperson/);
    expect(SRC).toMatch(/company_linkedin: webData\.companyLinkedin/);
  });
});

describe('lead-gen-api — CVR enrichment', () => {
  it('only lets the function itself start the CVR worker, and checks the session company', () => {
    const route = SRC.slice(SRC.indexOf('action === "cvr-worker"'), SRC.indexOf('// All other routes need auth'));
    expect(route).toMatch(/constantTimeEqual\(authHeader, `Bearer \$\{SUPABASE_SERVICE_ROLE_KEY\}`\)/);
    expect(route).toMatch(/session\.company_id !== companyId/);
  });

  it('waits for the CVR worker to accept a run, and the worker answers before the run', () => {
    // A request that was only sent was lost when the search's isolate shut down.
    const calls = SRC.match(/(?<!function )(?:await )?startCvrWorker\(/g) ?? [];
    expect(calls.filter((c) => !c.startsWith('await')).length).toBe(0);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    const route = SRC.slice(SRC.indexOf('action === "cvr-worker"'), SRC.indexOf('// All other routes need auth'));
    expect(route).toMatch(/inBackground\(runCvrEnrichment\(/);
    expect(route).not.toMatch(/await runCvrEnrichment/);
    expect(route).toMatch(/jsonResponse\(\{ started: true \}, 202\)/);
  });

  it('lets users start a lookup only for their own session', () => {
    const route = SRC.slice(SRC.indexOf('subAction === "cvr"'), SRC.indexOf('// ── POST /sessions/:id/import'));
    expect(route).toMatch(/\.eq\("company_id", companyId\)/);
  });

  it('logs counts, never names, and limits lookups per minute and per search', () => {
    const worker = SRC.slice(SRC.indexOf('async function runCvrEnrichment'), SRC.indexOf('async function runPipeline'));
    for (const line of worker.split('\n').filter((l) => /console\./.test(l))) {
      expect(line).not.toMatch(/company_name|owners|\.name\b/);
    }
    expect(SRC).toMatch(/const CVR_PER_MINUTE = 12;/);
    // At most batch × runs leads per search, each at most MAX_LOOKUPS_PER_LEAD lookups.
    // Every lead a search can save is checked (2026-12-12, CVR as gatekeeper),
    // but one search stays under 2% of the Basic plan's 25,000 a month.
    const batch = Number(SRC.match(/const CVR_BATCH = (\d+);/)?.[1]);
    const runs = Number(SRC.match(/const CVR_MAX_RUNS = (\d+);/)?.[1]);
    expect(batch * runs).toBeGreaterThanOrEqual(120);
    expect(batch * runs * MAX_LOOKUPS_PER_LEAD).toBeLessThanOrEqual(500);
    // One run must fit the pace: 12 a minute within the 125 s deadline.
    expect(batch * MAX_LOOKUPS_PER_LEAD).toBeLessThanOrEqual(24);
  });
});

describe('lead-gen-api — email type', () => {
  it('uses the shared rule, and gives personal and generic addresses the same confidence', () => {
    expect(SRC).not.toMatch(/function classifyEmailType/);
    expect(SRC).toMatch(/emailType === "personal" \|\| emailType === "generic"\) score \+= 15/);
    expect(SRC).toMatch(/clean\.sort\(compareEmails\)/);
  });
});

describe('lead-gen-api — Firecrawl v2 (v1 removed 2026-12-10)', () => {
  it('calls no removed v1 endpoint', () => {
    expect(SRC).not.toMatch(/api\.firecrawl\.dev\/v1\//);
    expect(SRC).toContain('https://api.firecrawl.dev/v2/search');
    expect(SRC).toContain('https://api.firecrawl.dev/v2/scrape');
  });

  it('reads search results from data.web', () => {
    expect(SRC).toMatch(/data\?\.data\?\.web/);
  });
});
