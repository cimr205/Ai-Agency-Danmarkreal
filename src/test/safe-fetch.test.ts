import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  isPublicIp,
  isSafeWebhookUrl,
  readCapped,
  safeFetch,
  UnresolvedHostError,
  UnsafeUrlError,
} from '../../supabase/functions/_shared/safeFetch';

const resolves = (a: string[], aaaa: string[] = []) => async (_h: string, type: 'A' | 'AAAA') => (type === 'A' ? a : aaaa);

describe('safeFetch', () => {
  it('refuses literal private addresses, including alternative spellings', () => {
    for (const url of [
      'http://example.com/', 'https://localhost/', 'https://127.0.0.1/', 'https://2130706433/', 'https://169.254.169.254/',
      'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://[64:ff9b::a9fe:a9fe]/', 'https://user:pw@example.com/', 'https://intranet/',
    ]) expect(isSafeWebhookUrl(url), url).toBe(false);
    expect(isSafeWebhookUrl('https://hooks.zapier.com/hooks/1')).toBe(true);
    expect(isPublicIp('2606:4700::1111')).toBe(true);
    expect(isPublicIp('fd00::1')).toBe(false);
  });

  it('refuses a public name that resolves to a private address, without sending anything', async () => {
    const fetch = vi.fn();
    for (const dns of [resolves(['10.0.0.5']), resolves(['93.184.216.34'], ['::1'])]) {
      await expect(safeFetch('https://rebind.example.com/', {}, { fetch, resolveDns: dns })).rejects.toBeInstanceOf(UnsafeUrlError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a failed lookup apart from an unsafe address, and still sends nothing', async () => {
    const fetch = vi.fn();
    const noResolver = async () => { throw new Error('DNS lookup is not available in this runtime'); };
    for (const resolveDns of [resolves([]), noResolver]) {
      const error = await safeFetch('https://example.com/', {}, { fetch, resolveDns }).catch((e) => e);
      expect(error).toBeInstanceOf(UnresolvedHostError);
      expect(error).not.toBeInstanceOf(UnsafeUrlError);
      expect(error).toMatchObject({ retryable: true, uncertain: false });
    }
    await expect(safeFetch('https://example.com/', {}, { fetch, resolveDns: noResolver })).rejects.toThrow('not available');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never follows a redirect', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }));
    const res = await safeFetch('https://example.com/', { method: 'POST' }, { fetch, resolveDns: resolves(['93.184.216.34']) });
    expect(res.ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('https://example.com/', { method: 'POST', redirect: 'manual' });
  });

  it('caps the response it reads', async () => {
    expect(await readCapped(new Response('x'.repeat(10_000)), 500)).toHaveLength(500);
  });

  it('is what every tenant webhook path uses', () => {
    for (const [file, raw] of [
      ['mcp-server/index.ts', /fetch\(url,/],
      ['workflow-runner/index.ts', /await fetch\(wf\.webhook_url/],
      ['workflow-assistant/index.ts', /await fetch\(wf\.webhook_url/],
      ['webhook-dispatch/index.ts', /await fetch\(webhook\.url/],
      ['_shared/workflowActionRegistry.ts', /await fetch\(String\(input\.url\)/],
    ] as const) {
      const source = readFileSync(`supabase/functions/${file}`, 'utf8');
      expect(source, file).toContain('safeFetch(');
      expect(source, file).not.toMatch(raw);
    }
  });

  it('webhook-dispatch only lets an owner or admin emit signed events', () => {
    const source = readFileSync('supabase/functions/webhook-dispatch/index.ts', 'utf8');
    expect(source.indexOf('isCompanyManager(supabase, user.id)')).toBeGreaterThan(0);
    expect(source.indexOf('isCompanyManager(supabase, user.id)')).toBeLessThan(source.indexOf('await req.json()'));
  });
});
