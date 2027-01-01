// A scheduled call carries either WORKFLOW_DRAIN_SECRET (GitHub workflows) or the
// database's own secret (pg_cron), which only the database can confirm.
import { constantTimeEqual } from "./providerSignatures.ts";

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export async function isSchedulerToken(token: string, db: () => Rpc, envSecret = Deno.env.get("WORKFLOW_DRAIN_SECRET") ?? ""): Promise<boolean> {
  if (envSecret.length >= 16 && constantTimeEqual(token, envSecret)) return true;
  // Anything else, such as a signed-in user's token, never reaches the database.
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const { data, error } = await db().rpc("verify_scheduler_secret", { candidate: token });
  return !error && data === true;
}
