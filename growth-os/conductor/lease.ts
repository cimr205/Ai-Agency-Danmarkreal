/** One replica per periodic loop. No URL imports: used by the Node worker and journey-tick. */
import type { Db } from "../../supabase/functions/_shared/journey/conductor.ts";

/** Runs the work only when this worker got the lease. The lease is left to expire, which also spaces the runs. */
export async function withLease(db: Db, name: string, holder: string, seconds: number, work: () => Promise<unknown>): Promise<boolean> {
  const { data, error } = await db.rpc("claim_background_lease", { _name: name, _holder: holder, _seconds: seconds });
  if (error) throw new Error(`claim_background_lease: ${error.message}`);
  if (data !== true) return false;
  await work();
  return true;
}
