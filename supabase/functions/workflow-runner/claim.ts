/**
 * Yields up to `limit` claimed steps, each claimed just before it runs so it
 * has its own lease. Stops when the queue is empty or the time budget is
 * spent: the scheduler waits 90 s for an answer.
 */
export async function* claimOneByOne<T>(claim: () => Promise<T | null>, limit: number, budgetMs = 60_000, now: () => number = Date.now) {
  const started = now();
  for (let i = 0; i < limit && now() - started < budgetMs; i++) {
    const step = await claim();
    if (!step) return;
    yield step;
  }
}
