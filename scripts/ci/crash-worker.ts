/// <reference types="node" />
/**
 * A conductor worker that is killed in the middle of a send (journey E2E, part 2f).
 * CRASH_POINT=before_send: dies after the gate let the mail go, before the provider call.
 * CRASH_POINT=after_send:  dies after the provider accepted and recorded the mail, before the result was written.
 * It writes CRASH_MARKER when it reaches the point and then hangs until the parent sends SIGKILL.
 */
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import type { OutgoingEmail } from "../../supabase/functions/_shared/journey/conductor.ts";
import { assertSimulationAllowed, SimulatedEmailProvider, SimulatedPaymentProvider } from "../../supabase/functions/_shared/journey/providers.ts";
import { newStatus, pollOnce } from "../../growth-os/conductor/loop.ts";

assertSimulationAllowed((k) => process.env[k]);
const db = createClient(process.env.SUPABASE_URL!, process.env.SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const point = process.env.CRASH_POINT;
const marker = process.env.CRASH_MARKER!;
const hang = () => new Promise<never>(() => { setInterval(() => undefined, 1000); });

class DyingProvider extends SimulatedEmailProvider {
  override async send(m: OutgoingEmail) {
    if (point === "before_send") { writeFileSync(marker, "before_send"); return await hang(); }
    const r = await super.send(m);
    writeFileSync(marker, `after_send:${r.providerMessageId}`);
    return await hang();
  }
}

const worker = `crash-${point}`;
await pollOnce({
  db, email: new DyingProvider(db), payments: new SimulatedPaymentProvider("http://localhost:8080"), appUrl: "http://localhost:8080", worker,
  now: () => new Date(), randomToken: () => randomBytes(32).toString("base64url"), sha256Hex: async (s) => createHash("sha256").update(s).digest("hex"),
}, newStatus(worker), { limit: 5, perTenant: 5 });
writeFileSync(marker, "finished_without_crash");
