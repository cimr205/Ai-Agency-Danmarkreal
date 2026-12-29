// The company's connected Facebook Pages, and the Page that answers for a
// Facebook Page id or an Instagram professional account id.

import { decryptMetaToken } from "./metaToken.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
export interface Page { pageId: string; name: string | null; token: string }

/** `secret` is for the Node worker; edge functions read the key from Deno. */
export async function companyPages(db: Db, companyId: string, secret?: string): Promise<Page[]> {
  const { data: connection } = await db.from("meta_connections").select("status").eq("company_id", companyId).maybeSingle();
  if (connection?.status !== "connected") return [];
  const { data } = await db.from("meta_pages").select("page_id,page_name,page_access_token_ciphertext,page_token_iv").eq("company_id", companyId);
  const rows = (data ?? []).filter((r: Record<string, string | null>) => r.page_access_token_ciphertext && r.page_token_iv);
  return await Promise.all(rows.map(async (r: Record<string, string>) => ({
    pageId: r.page_id, name: r.page_name, token: await decryptMetaToken(r.page_access_token_ciphertext, r.page_token_iv, secret),
  })));
}

export async function graphGet<T>(path: string, token: string, version: string): Promise<T> {
  const res = await fetch(`https://graph.facebook.com/${version}/${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Meta request failed: ${res.status}`);
  return await res.json() as T;
}

export async function instagramId(page: Page, version: string): Promise<string | null> {
  const r = await graphGet<{ instagram_business_account?: { id: string } }>(`${encodeURIComponent(page.pageId)}?fields=instagram_business_account`, page.token, version);
  return r.instagram_business_account?.id ?? null;
}

export async function pageForAccount(db: Db, companyId: string, platform: string, accountId: string, version: string, secret?: string): Promise<Page> {
  for (const page of await companyPages(db, companyId, secret)) {
    // One Page that cannot be asked must not stop the reply from the right one.
    if (platform === "facebook" ? page.pageId === accountId : await instagramId(page, version).catch(() => null) === accountId) return page;
  }
  throw new Error(`No connected Page for this ${platform} account`);
}
