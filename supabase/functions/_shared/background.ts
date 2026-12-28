declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

/** Finishes work after the response when the runtime allows it, else waits. */
export async function inBackground(work: Promise<unknown>, label: string): Promise<void> {
  const safe = work.catch((e) => console.error(`${label} failed:`, e instanceof Error ? e.message : "unknown error"));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
  else await safe;
}
