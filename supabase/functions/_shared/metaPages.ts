// Links a customer's Facebook Pages to their workspace so that lead-form
// submissions can be routed back to them. The Page id is what Meta sends with a
// lead, so a Page belongs to exactly one workspace and is never taken over.
// No URL imports: the tests load this file directly.

// deno-lint-ignore no-explicit-any
type Db = any;

export type Graph = (path: string, token: string, method?: 'GET' | 'POST' | 'DELETE') => Promise<Record<string, unknown>>;

export interface MetaPage { id: string; name?: string; access_token?: string }

interface Deps {
  db: Db;
  graph: Graph;
  appId: string;
  companyId: string;
}

export function graphClient(version: string): Graph {
  return async (path, token, method = 'GET') => {
    const response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
      method, headers: { Authorization: `Bearer ${token}` },
    });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? `Meta request failed (${response.status})`);
    return body;
  };
}

export async function listPages(graph: Graph, userToken: string): Promise<MetaPage[]> {
  const pages: MetaPage[] = [];
  let after = '';
  for (let i = 0; i < 20; i++) {
    const body = await graph(`me/accounts?fields=id,name,access_token&limit=100${after}`, userToken);
    pages.push(...((body.data ?? []) as MetaPage[]));
    const paging = body.paging as { next?: string; cursors?: { after?: string } } | undefined;
    if (!paging?.next || !paging.cursors?.after) return pages;
    after = `&after=${encodeURIComponent(paging.cursors.after)}`;
  }
  return pages;
}

/** The fields this app already receives for a Page; a new subscription replaces the list. */
async function subscribedFields(graph: Graph, pageId: string, token: string, appId: string): Promise<string[]> {
  let after = '';
  for (let i = 0; i < 20; i++) {
    const body = await graph(`${pageId}/subscribed_apps?fields=id,subscribed_fields&limit=100${after}`, token);
    const own = ((body.data ?? []) as Array<{ id?: string; subscribed_fields?: string[] }>).find((app) => app.id === appId);
    if (own) return own.subscribed_fields ?? [];
    const paging = body.paging as { next?: string; cursors?: { after?: string } } | undefined;
    if (!paging?.next || !paging.cursors?.after) return [];
    after = `&after=${encodeURIComponent(paging.cursors.after)}`;
  }
  // Guessing an empty list here would overwrite or delete what is subscribed.
  throw new Error('Meta subscription list is too long to read');
}

export async function connectPages(
  { db, graph, appId, companyId }: Deps,
  connectionId: string,
  pages: MetaPage[],
  encrypt: (token: string) => Promise<{ ciphertext: string; iv: string }>,
): Promise<{ connected: number; failed: number; taken: number }> {
  const result = { connected: 0, failed: 0, taken: 0 };
  for (const page of pages) {
    if (!page.access_token) { result.failed++; continue; }
    try {
      const secret = await encrypt(page.access_token);
      // Claiming also creates the routing row, so no lead is unmatched once Meta starts sending.
      const { data: owned, error: claimError } = await db.rpc('claim_meta_page', {
        p_company_id: companyId, p_connection_id: connectionId, p_page_id: page.id, p_page_name: page.name ?? null,
        p_token_ciphertext: secret.ciphertext, p_token_iv: secret.iv,
      });
      if (claimError) throw new Error(claimError.message);
      if (!owned) {
        result.taken++;
        continue;
      }
      const fields = new Set([...await subscribedFields(graph, page.id, page.access_token, appId), 'leadgen']);
      await graph(`${page.id}/subscribed_apps?subscribed_fields=${[...fields].join(',')}`, page.access_token, 'POST');
      const { error } = await db.from('meta_pages').update({ leadgen_subscribed: true, leadgen_subscribed_at: new Date().toISOString() })
        .eq('page_id', page.id).eq('company_id', companyId);
      if (error) throw new Error(error.message);
      result.connected++;
    } catch (cause) {
      console.error('Meta page could not be connected', cause instanceof Error ? cause.message : String(cause));
      result.failed++;
    }
  }
  return result;
}

/** Adds comment and message events to the Pages this workspace owns, keeping what is there. */
export async function subscribeComments({ db, graph, appId, companyId }: Deps, pages: MetaPage[]): Promise<void> {
  const { data, error } = await db.from('meta_pages').select('page_id').eq('company_id', companyId);
  if (error) throw new Error(error.message);
  const owned = new Set(((data ?? []) as Array<{ page_id: string }>).map((row) => row.page_id));
  for (const page of pages) {
    if (!page.access_token || !owned.has(page.id)) continue;
    try {
      const fields = new Set([...await subscribedFields(graph, page.id, page.access_token, appId), 'feed', 'messages']);
      await graph(`${page.id}/subscribed_apps?subscribed_fields=${[...fields].join(',')}`, page.access_token, 'POST');
    } catch (cause) {
      console.error('Meta page comments could not be subscribed', cause instanceof Error ? cause.message : String(cause));
    }
  }
}

/**
 * Removes the workspace\'s Pages, except those in `keep`. Meta is told first:
 * while the rows exist no other workspace can claim the Page and have its new
 * subscription removed by this one. Unsubscribing is best effort, and once the
 * rows are gone no lead can reach the workspace.
 */
export async function removePages(
  { db, graph, appId, companyId }: Deps,
  decrypt: (ciphertext: string, iv: string) => Promise<string>,
  keep: string[] = [],
): Promise<void> {
  const { data, error } = await db.from('meta_pages')
    .select('page_id,page_access_token_ciphertext,page_token_iv').eq('company_id', companyId);
  if (error) throw new Error(error.message);
  for (const page of (data ?? []) as Array<{ page_id: string; page_access_token_ciphertext: string | null; page_token_iv: string | null }>) {
    if (keep.includes(page.page_id)) continue;
    if (page.page_access_token_ciphertext && page.page_token_iv) {
      try {
        const token = await decrypt(page.page_access_token_ciphertext, page.page_token_iv);
        const rest = (await subscribedFields(graph, page.page_id, token, appId)).filter((field) => field !== 'leadgen');
        if (rest.length) await graph(`${page.page_id}/subscribed_apps?subscribed_fields=${rest.join(',')}`, token, 'POST');
        else await graph(`${page.page_id}/subscribed_apps`, token, 'DELETE');
      } catch (cause) {
        console.error('Meta page could not be unsubscribed', cause instanceof Error ? cause.message : String(cause));
      }
    }
    for (const table of ['meta_webhook_sources', 'meta_pages']) {
      const { error: deleteError } = await db.from(table).delete().eq('company_id', companyId).eq('page_id', page.page_id);
      if (deleteError) throw new Error(`${table}: ${deleteError.message}`);
    }
  }
}
