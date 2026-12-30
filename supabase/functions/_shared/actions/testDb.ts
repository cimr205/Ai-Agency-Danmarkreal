// A recording stand-in for the Supabase client, for the action tests.
export interface Query {
  table: string;
  op: "select" | "insert" | "update" | "delete" | "rpc";
  columns?: string;
  payload?: unknown;
  filters: Array<[string, ...unknown[]]>;
}
export type Reply = { data: unknown; error: { message: string; code?: string } | null };
export type Responder = (q: Query) => Reply | undefined;

export function fakeDb(respond: Responder) {
  const queries: Query[] = [];
  const run = (q: Query): Reply => respond(q) ?? { data: null, error: null };
  function builder(table: string) {
    const q: Query = { table, op: "select", filters: [] };
    const b: Record<string, unknown> = {};
    const chain = (name: string) => (...args: unknown[]) => { q.filters.push([name, ...args]); return b; };
    for (const name of ["eq", "neq", "in", "is", "or", "lt", "lte", "gte", "limit", "order", "not"]) b[name] = chain(name);
    b.select = (columns?: string) => { q.columns = columns; return b; };
    b.insert = (payload: unknown) => { q.op = "insert"; q.payload = payload; return b; };
    b.update = (payload: unknown) => { q.op = "update"; q.payload = payload; return b; };
    const finish = () => { queries.push(q); return Promise.resolve(run(q)); };
    b.single = finish;
    b.maybeSingle = finish;
    b.then = (ok: (r: Reply) => unknown, bad?: (e: unknown) => unknown) => finish().then(ok, bad);
    return b;
  }
  return {
    queries,
    from: (table: string) => builder(table),
    rpc: (name: string, args: unknown) => {
      const q: Query = { table: name, op: "rpc", payload: args, filters: [] };
      queries.push(q);
      return Promise.resolve(run(q));
    },
  };
}

export const has = (q: Query, column: string, value: unknown) =>
  q.filters.some(([op, c, v]) => op === "eq" && c === column && v === value);
