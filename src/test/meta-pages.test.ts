import { describe, expect, it, vi } from 'vitest';
import { connectPages, removePages, subscribeComments, type Graph } from '../../supabase/functions/_shared/metaPages';

type Row = Record<string, unknown>;

/** Just enough of the query builder; claim_meta_page is covered for real in the database tests. */
function fakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = { meta_pages: [], meta_webhook_sources: [], ...seed };
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let change: Row | null = null;
    let remove = false;
    const run = () => {
      const rows = tables[table].filter((row) => filters.every(([k, v]) => row[k] === v));
      if (change) rows.forEach((row) => Object.assign(row, change));
      if (remove) tables[table] = tables[table].filter((row) => !rows.includes(row));
      return { data: rows, error: null };
    };
    const chain = {
      update: (values: Row) => { change = values; return chain; },
      delete: () => { remove = true; return chain; },
      select: () => chain,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return chain; },
      then: (resolve: (value: unknown) => unknown) => resolve(run()),
    };
    return chain;
  };
  const rpc = async (_name: string, args: Row) => {
    if (tables.meta_pages.some((r) => r.page_id === args.p_page_id && r.company_id !== args.p_company_id)) return { data: false, error: null };
    tables.meta_pages.push({ company_id: args.p_company_id, page_id: args.p_page_id, page_access_token_ciphertext: args.p_token_ciphertext, leadgen_subscribed: false });
    tables.meta_webhook_sources.push({ company_id: args.p_company_id, page_id: args.p_page_id });
    return { data: true, error: null };
  };
  return { tables, from, rpc };
}

const encrypt = async (token: string) => ({ ciphertext: `enc:${token}`, iv: 'iv' });
const decrypt = async (ciphertext: string) => ciphertext.slice(4);
const graph = (fields: string[] = []) => vi.fn<Graph>(async (path, _token, method = 'GET') =>
  method === 'GET' && path.includes('/subscribed_apps?fields=') ? { data: [{ id: 'app', subscribed_fields: fields }] } : { success: true });

describe('Meta page linking', () => {
  it('routes the page to the company and keeps the fields already subscribed', async () => {
    const db = fakeDb();
    const call = graph(['feed']);
    const result = await connectPages({ db, graph: call, appId: 'app', companyId: 'co-1' }, 'conn-1', [{ id: '1', name: 'Side', access_token: 'tok' }], encrypt);
    expect(result).toEqual({ connected: 1, failed: 0, taken: 0 });
    expect(db.tables.meta_webhook_sources[0]).toMatchObject({ company_id: 'co-1', page_id: '1' });
    expect(db.tables.meta_pages[0]).toMatchObject({ page_access_token_ciphertext: 'enc:tok', leadgen_subscribed: true });
    expect(call).toHaveBeenCalledWith('1/subscribed_apps?subscribed_fields=feed,leadgen', 'tok', 'POST');
  });

  it('adds comment events only to pages the company owns, keeping the lead subscription', async () => {
    const db = fakeDb({ meta_pages: [{ page_id: '1', company_id: 'co-1' }, { page_id: '2', company_id: 'other' }] });
    const call = graph(['leadgen']);
    await subscribeComments({ db, graph: call, appId: 'app', companyId: 'co-1' }, [{ id: '1', access_token: 'tok' }, { id: '2', access_token: 'tok2' }]);
    expect(call).toHaveBeenCalledWith('1/subscribed_apps?subscribed_fields=leadgen,feed,messages', 'tok', 'POST');
    expect(call.mock.calls.every(([path]) => path.startsWith('1/'))).toBe(true);
  });

  it('never takes over a page that another company holds', async () => {
    const db = fakeDb({ meta_pages: [{ page_id: '1', company_id: 'other', page_access_token_ciphertext: 'theirs' }] });
    const call = graph();
    const result = await connectPages({ db, graph: call, appId: 'app', companyId: 'co-1' }, 'conn-1', [{ id: '1', access_token: 'tok' }], encrypt);
    expect(result).toEqual({ connected: 0, failed: 0, taken: 1 });
    expect(db.tables.meta_pages[0]).toMatchObject({ company_id: 'other', page_access_token_ciphertext: 'theirs' });
    expect(db.tables.meta_webhook_sources).toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('reports a page Meta refuses to subscribe without marking it as receiving', async () => {
    const db = fakeDb();
    const call = vi.fn<Graph>(async () => { throw new Error('no permission'); });
    const result = await connectPages({ db, graph: call, appId: 'app', companyId: 'co-1' }, 'conn-1', [{ id: '1', access_token: 'tok' }], encrypt);
    expect(result).toEqual({ connected: 0, failed: 1, taken: 0 });
    expect(db.tables.meta_pages[0].leadgen_subscribed).toBe(false);
  });

  it('removes only the pages of the company, even when Meta cannot be reached', async () => {
    const mine = { page_id: '1', company_id: 'co-1', page_access_token_ciphertext: 'enc:tok', page_token_iv: 'iv' };
    const theirs = { page_id: '2', company_id: 'other' };
    const db = fakeDb({ meta_pages: [mine, theirs], meta_webhook_sources: [{ page_id: '1', company_id: 'co-1' }] });
    const call = vi.fn<Graph>(async () => { throw new Error('down'); });
    await removePages({ db, graph: call, appId: 'app', companyId: 'co-1' }, decrypt);
    expect(db.tables.meta_pages).toEqual([theirs]);
    expect(db.tables.meta_webhook_sources).toHaveLength(0);
  });

  it('unsubscribes before it releases the page, keeping the other fields', async () => {
    const mine = { page_id: '1', company_id: 'co-1', page_access_token_ciphertext: 'enc:tok', page_token_iv: 'iv' };
    const db = fakeDb({ meta_pages: [mine] });
    const heldWhileCalling: number[] = [];
    const inner = graph(['feed', 'leadgen']);
    const call = vi.fn<Graph>(async (path, token, method) => {
      heldWhileCalling.push(db.tables.meta_pages.length);
      return inner(path, token, method);
    });
    await removePages({ db, graph: call, appId: 'app', companyId: 'co-1' }, decrypt);
    expect(call).toHaveBeenCalledWith('1/subscribed_apps?subscribed_fields=feed', 'tok', 'POST');
    expect(heldWhileCalling).toEqual([1, 1]);
    expect(db.tables.meta_pages).toHaveLength(0);
  });
});
