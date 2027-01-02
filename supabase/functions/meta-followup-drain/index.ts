// Picks up replies to new Meta leads that the webhook did not get sent. Run by
// the scheduler every five minutes.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { sendDueFollowups } from "../_shared/speedToLead.ts";
import { followupSenders } from "../_shared/speedToLeadSenders.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(withSentry("meta-followup-drain", async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("WORKFLOW_DRAIN_SECRET");
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || bearer !== secret) return json({ error: "Internal scheduler secret required" }, 403);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return json(await sendDueFollowups(db, followupSenders(db)));
}));
