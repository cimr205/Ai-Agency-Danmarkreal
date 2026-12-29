import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { refuseDeactivated, userIdFromAuthorization } from '../../supabase/functions/_shared/deactivatedGuard';

const token = (claims: object) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.s`;
const user = token({ sub: 'u1', role: 'authenticated' });
const request = (authorization?: string, method = 'POST') =>
  new Request('https://x.test/f', { method, headers: authorization ? { authorization } : {} });
const lookup = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

function guarded(fetchFn: ReturnType<typeof lookup>) {
  const handler = vi.fn(async (_req: Request) => new Response('ran'));
  return { handler, run: refuseDeactivated(handler, { url: 'https://db.test', serviceKey: 'k', fetchFn }) };
}

describe('deactivated employee guard', () => {
  it('refuses a deactivated user before the function runs, with or without the Bearer prefix', async () => {
    for (const header of [`Bearer ${user}`, `bearer ${user}`, user]) {
      const { handler, run } = guarded(lookup(true));
      expect((await run(request(header))).status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it('lets an active user through', async () => {
    const { handler, run } = guarded(lookup(false));
    expect((await run(request(`Bearer ${user}`))).status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('refuses when membership cannot be checked', async () => {
    const { handler, run } = guarded(lookup({ message: 'down' }, 500));
    expect((await run(request(`Bearer ${user}`))).status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not look up service, anonymous, provider or preflight requests', async () => {
    const fetchFn = lookup(true);
    const { run } = guarded(fetchFn);
    for (const req of [request(), request(`Bearer ${token({ role: 'service_role' })}`), request(`Bearer ${token({ role: 'anon' })}`),
      request('Bearer shared-secret'), request('Basic a.b.c'), request(`Bearer ${user}`, 'OPTIONS')]) {
      expect((await run(req)).status).toBe(200);
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(userIdFromAuthorization(`Bearer ${user}`)).toBe('u1');
  });

  it('covers every function except those that take only an internal secret', () => {
    const root = 'supabase/functions';
    const unguarded = readdirSync(root).filter((name) => {
      const entry = `${root}/${name}/index.ts`;
      return !name.startsWith('_') && existsSync(entry) && !readFileSync(entry, 'utf8').includes('withSentry(');
    });
    expect(unguarded.sort()).toEqual(['ai-router', 'journey-tick', 'social-status-sync']);
  });
});
