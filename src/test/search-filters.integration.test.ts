/**
 * Search filters against a real PostgREST (isolated local Supabase in
 * qa-release.yml). Self-skips without SUPABASE_SERVICE_ROLE_KEY or when the
 * URL is not local — never run it against production.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { orIlike, ilikeContains, searchTerm } from '@/lib/postgrestFilter';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(SUPABASE_URL ?? '');
const describeIfLocal = SERVICE_ROLE_KEY && isLocal ? describe : describe.skip;

const NAMES = [
  'Hansen, Jens', 'Ørsted (Holding) A/S', "O'Brien ApS", 'Firma "Nord" ApS', '100% Rengøring', 'snake_case IVS',
  'C:\\temp ApS', 'Æble Øl Å', 'Bo Larsen', '+45 12 34 56 78',
];

describeIfLocal('search filters on real PostgREST', () => {
  let admin: SupabaseClient;
  let user: SupabaseClient;
  let companyId: string;
  let otherCompanyId: string;
  const ids: string[] = [];
  const created: string[] = [];
  const password = 'TestPassword123!';

  async function tenant(label: string) {
    const email = `search-${label}-${Date.now()}@example.com`;
    const { data } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    created.push(data.user!.id);
    const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email, password });
    const { data: id } = await client.rpc('bootstrap_company' as never, { _name: `Search ${label}`, _full_name: label } as never) as unknown as { data: string };
    return { client, id, userId: data.user!.id };
  }

  beforeAll(async () => {
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY as string, { auth: { persistSession: false } });
    const a = await tenant('a');
    const b = await tenant('b');
    user = a.client; companyId = a.id; otherCompanyId = b.id;
    const rows = NAMES.map((name) => ({ company_id: companyId, name, email: `${name.length}@example.com`, record_type: 'lead', created_by: a.userId }));
    rows.push({ company_id: otherCompanyId, name: 'Hansen, Jens', email: 'other@example.com', record_type: 'lead', created_by: b.userId });
    const { data, error } = await admin.from('customers').insert(rows).select('id');
    expect(error).toBeNull();
    ids.push(...(data ?? []).map((r) => r.id as string));
  });

  afterAll(async () => {
    if (ids.length) await admin.from('customers').delete().in('id', ids);
    for (const id of [companyId, otherCompanyId]) if (id) await admin.from('companies').delete().eq('id', id);
    for (const id of created) await admin.auth.admin.deleteUser(id);
  });

  it('reproduces the original defect: a raw comma breaks the filter', async () => {
    const like = '%Hansen, Jens%';
    const { error } = await user.from('customers').select('id').or(`name.ilike.${like},email.ilike.${like}`);
    expect(error).not.toBeNull();
  });

  it('finds every tricky name exactly, only in the own tenant', async () => {
    for (const name of NAMES) {
      const term = searchTerm(name)!;
      const { data, error } = await user.from('customers').select('name, company_id').eq('record_type', 'lead')
        .or(orIlike(['name', 'email', 'company_name'], term));
      expect(error, name).toBeNull();
      expect(data?.map((r) => r.name), name).toEqual([name]);
      expect(data?.every((r) => r.company_id === companyId)).toBe(true);
    }
  });

  it('cannot widen the filter with injected PostgREST syntax', async () => {
    for (const attack of ['a),id.neq.00000000-0000-0000-0000-000000000000', 'x",name.neq."']) {
      const { data, error } = await user.from('customers').select('id').or(orIlike(['name', 'email'], attack));
      expect(error, attack).toBeNull();
      expect(data, attack).toEqual([]);
    }
  });

  it('treats LIKE wildcards as literal characters — matching only names that actually contain them', async () => {
    // %, _ and \ are escaped to literals, so each matches exactly the seeded
    // name that contains that character (not "everything", not "nothing").
    const cases: Array<[string, string]> = [['%', '100% Rengøring'], ['_', 'snake_case IVS'], ['\\', 'C:\\temp ApS']];
    for (const [attack, expected] of cases) {
      const { data, error } = await user.from('customers').select('name').eq('record_type', 'lead')
        .or(orIlike(['name', 'email'], attack));
      expect(error, attack).toBeNull();
      expect(data?.map((r) => r.name), attack).toEqual([expected]);
    }
    const { data } = await user.from('customers').select('name').ilike('name', ilikeContains('100%'));
    expect(data?.map((r) => r.name)).toEqual(['100% Rengøring']);
  });
});
