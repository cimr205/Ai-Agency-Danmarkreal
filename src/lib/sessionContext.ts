import { supabase } from '@/integrations/supabase/client';

/**
 * The signed-in user's id from the locally stored session — no network call.
 * `auth.getUser()` asks the auth server every time (0.3–2 s on a slow line)
 * and was the first link in several request waterfalls. Data access is still
 * enforced server-side by RLS on the JWT, so the local id is only used to
 * build queries, never to grant anything.
 */
export async function getSessionUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

let cached: { userId: string; companyId: string } | null = null;

/**
 * The user's company id, looked up once per user and reused. Only a found
 * company is cached, so onboarding (no company yet) keeps re-checking.
 */
export async function getMyCompanyId(): Promise<string | null> {
  const userId = await getSessionUserId();
  if (!userId) return null;
  if (cached?.userId === userId) return cached.companyId;
  const { data } = await supabase.from('profiles').select('company_id').eq('user_id', userId).maybeSingle();
  const companyId = data?.company_id ?? null;
  if (companyId) cached = { userId, companyId };
  return companyId;
}

/** Test hook. */
export function resetSessionContextCache() {
  cached = null;
}
