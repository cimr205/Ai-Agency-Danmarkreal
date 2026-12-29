/**
 * PostgREST returns at most 1000 rows per request and says nothing when it
 * cuts off, so any total computed in the browser must read every page.
 * Callers need a stable order (add a unique column last), or pages can overlap.
 */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < size) return out;
  }
}

/** `.in()` filters travel in the URL; long id lists must be split. */
export async function allRowsIn<T>(ids: string[], page: (ids: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, idsPerRequest = 200): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += idsPerRequest) {
    const chunk = ids.slice(i, i + idsPerRequest);
    out.push(...await allRows<T>((from, to) => page(chunk, from, to)));
  }
  return out;
}
