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
  const body = await graph(`${pageId}/subscribed_apps`, token);
  const own = ((body.data ?? []) as Array<{ id?: string; subscribed_fields?: string[] }>).find((app) => app.id === appId);
  return own?.subscribed_fields ?? [];
}

/** Writes the company row for a Page. False when another workspace holds it. */
async function claim(db: Db, table: 'meta_pages' | 'meta_webhook_sources', companyId: string, pageId: string, values: Record<string, unknown>): Promise<boolean> {
  const { error } = await db.from(table).insert({ ...values, company_id: companyId, page_id: pageId });
  if (!error) return true;
  if (error.code !== '23505') throw new Error(`${table}: ${error.message}`);
  const { data, error: updateError } = await db.from(table).update(values)
    .eq('page_id', pageId).eq('company_id', companyId).select('id');
  if (updateError) throw new Error(`${table}: ${updateError.message}`);
  return Array.isArray(data) && data.length > 0;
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
      const owned = await claim(db, 'meta_pages', companyId, page.id, {
        meta_connection_id: connectionId, page_name: page.name ?? null,
        page_access_token_ciphertext: secret.ciphertext, page_token_iv: secret.iv,
        leadgen_subscribed: false, updated_at: new Date().toISOString(),
      });
      // The routing row exists before Meta starts sending, so no lead is unmatched.
      if (!owned || !await claim(db, 'meta_webhook_sources', companyId, page.id, { meta_connection_id: connectionId })) {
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

/**
 * Removes the workspace\'s Pages, except those in `keep`. Unsubscribing at Meta
 * is best effort: once the rows are gone no lead can reach the workspace.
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
    for (const table of ['meta_webhook_sources', 'meta_pages']) {
      const { error: deleteError } = await db.from(table).delete().eq('company_id', companyId).eq('page_id', page.page_id);
      if (deleteError) throw new Error(`${table}: ${deleteError.message}`);
    }
    if (!page.page_access_token_ciphertext || !page.page_token_iv) continue;
    try {
      const token = await decrypt(page.page_access_token_ciphertext, page.page_token_iv);
      const rest = (await subscribedFields(graph, page.page_id, token, appId)).filter((field) => field !== 'leadgen');
      if (rest.length) await graph(`${page.page_id}/subscribed_apps?subscribed_fields=${rest.join(',')}`, token, 'POST');
      else await graph(`${page.page_id}/subscribed_apps`, token, 'DELETE');
    } catch (cause) {
      console.error('Meta page could not be unsubscribed', cause instanceof Error ? cause.message : String(cause));
    }
  }
}
