/**
 * Minimal in-memory stand-in for the supabase-js calls the webhook
 * processors make. It models what matters for retry safety: the unique
 * (provider, external_event_id) constraint on provider_webhook_receipts and
 * conditional updates (eq / or filters). Real Postgres row-lock semantics are
 * covered by the integration suite (webhook-receipts.integration.test.ts).
 */
type Row = Record<string, unknown>;
type Pred = (row: Row) => boolean;

function parseOr(expr: string): Pred {
  // Supports the grammar used by claimWebhookReceipt: a,b,and(c,d)
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of expr) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  parts.push(current);
  const preds = parts.map((part): Pred => {
    if (part.startsWith('and(')) {
      const inner = part.slice(4, -1);
      const sub = inner.split(',').map(parseAtom);
      return (row) => sub.every((p) => p(row));
    }
    return parseAtom(part);
  });
  return (row) => preds.some((p) => p(row));
}

function parseAtom(atom: string): Pred {
  const [col, op, ...rest] = atom.split('.');
  const value = rest.join('.');
  if (op === 'eq') return (row) => String(row[col]) === value;
  if (op === 'lt') return (row) => String(row[col]) < value;
  throw new Error(`fake db: unsupported operator ${op}`);
}

export interface RpcHandler { (args: Record<string, unknown>): { data?: unknown; error?: { message: string; code?: string } | null } | Promise<{ data?: unknown; error?: { message: string; code?: string } | null }> }

export function createFakeWebhookDb(rpcs: Record<string, RpcHandler> = {}) {
  const tables: Record<string, Row[]> = { provider_webhook_receipts: [] };
  let seq = 0;
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  /** Optional hook to fail the next update on a table (simulates a DB blip). */
  const failNextUpdate: Record<string, string | undefined> = {};

  function builder(table: string) {
    const rows = (tables[table] ??= []);
    let mode: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    const preds: Pred[] = [];
    let returning = false;

    const run = (): { data: Row[] | null; error: { code?: string; message: string } | null } => {
      if (mode === 'insert') {
        if (table === 'provider_webhook_receipts'
          && rows.some((r) => r.provider === payload.provider && r.external_event_id === payload.external_event_id)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        const row = { id: `row-${++seq}`, status: 'received', received_at: new Date().toISOString(), ...payload };
        rows.push(row);
        return { data: [row], error: null };
      }
      const matched = rows.filter((r) => preds.every((p) => p(r)));
      if (mode === 'update') {
        const failure = failNextUpdate[table];
        if (failure) { failNextUpdate[table] = undefined; return { data: null, error: { message: failure } }; }
        for (const r of matched) Object.assign(r, Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined)));
      }
      return { data: matched.map((r) => ({ ...r })), error: null };
    };

    const api = {
      insert(row: Row) { mode = 'insert'; payload = row; return api; },
      update(row: Row) { mode = 'update'; payload = row; return api; },
      select() { returning = true; return api; },
      eq(col: string, value: unknown) { preds.push((r) => r[col] === value); return api; },
      or(expr: string) { preds.push(parseOr(expr)); return api; },
      async maybeSingle() {
        const { data, error } = run();
        if (error) return { data: null, error };
        if (data && data.length > 1) return { data: null, error: { message: 'multiple rows' } };
        return { data: data?.[0] ?? null, error: null };
      },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        const { data, error } = run();
        return Promise.resolve({ data: returning ? data : null, error }).then(resolve, reject);
      },
    };
    return api;
  }

  return {
    tables,
    rpcCalls,
    failNextUpdate,
    // Typed loosely on purpose: tests swap in their own chains for some tables.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (table: string): any => builder(table),
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      const handler = rpcs[name];
      if (!handler) return { data: null, error: { message: `fake db: no rpc ${name}` } };
      const result = await handler(args);
      return { data: result.data ?? null, error: result.error ?? null };
    },
    receipt(provider: string, eventId: string) {
      return tables.provider_webhook_receipts.find((r) => r.provider === provider && r.external_event_id === eventId);
    },
  };
}
