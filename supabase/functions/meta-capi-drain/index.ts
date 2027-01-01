// Sends queued CRM outcomes to Meta. Run every five minutes by the scheduler.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { buildCapiEvent, type CapiJob, type CapiResult, sendCapiEvent } from "../_shared/metaCapi.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";

type Claimed = CapiJob & { company_id: string; dataset_id: string; token_ciphertext: string; token_iv: string };

Deno.serve(withSentry("meta-capi-drain", async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("WORKFLOW_DRAIN_SECRET");
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || bearer !== secret) return json({ error: "Internal scheduler secret required" }, 403);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const worker = `capi-${crypto.randomUUID().slice(0, 8)}`;
  const { data, error } = await db.rpc("meta_capi_claim", { p_worker: worker, p_limit: 25 });
  if (error) {
    console.error("meta_capi_claim failed", error.message);
    return json({ error: "claim_failed" }, 500);
  }

  const counts: Record<CapiResult["outcome"], number> = { sent: 0, retry: 0, dead: 0, pause: 0 };
  const paused = new Set<string>();
  const started = Date.now();
  for (const job of (data ?? []) as Claimed[]) {
    // A job left behind is picked up again when its lease runs out.
    if (Date.now() - started > 60_000) break;
    let result: CapiResult;
    if (paused.has(job.company_id)) {
      result = { outcome: "retry", error: "Waiting for a new token" };
    } else {
      try {
        const token = await decryptMetaToken(job.token_ciphertext, job.token_iv);
        result = await sendCapiEvent(job.dataset_id, token, await buildCapiEvent(job), { version: VERSION });
      } catch {
        result = { outcome: "pause", error: "The saved token could not be read" };
      }
    }
    if (result.outcome === "pause") paused.add(job.company_id);
    counts[result.outcome]++;
    const { error: finishError } = await db.rpc("meta_capi_finish", {
      p_id: job.id, p_worker: worker, p_outcome: result.outcome,
      p_error: result.error ?? null, p_trace: result.trace ?? null,
    });
    if (finishError) console.error("meta_capi_finish failed", finishError.message);
  }
  return json(counts);
}));
