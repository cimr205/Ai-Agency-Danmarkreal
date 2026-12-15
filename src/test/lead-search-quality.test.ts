import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ENOUGH_VARIANTS, expandQueryWithRetry } from '../../supabase/functions/_shared/queryExpansion';
import { describeSkips } from '../../supabase/functions/_shared/leadSources';

const ai = { url: 'https://ai.test/v1/chat/completions', apiKey: 'k', model: 'm', models: ['m'] };
const reply = (content: string, status = 200) =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }), { status });
const many = JSON.stringify(['tømrerfirma', 'tømrermester', 'snedker', 'byggefirma', 'tagdækker', 'vinduesmontør']);

describe('expandQueryWithRetry', () => {
  it('asks again when the first answer gives only the search itself, and uses the better answer', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(reply('["tømrer"]'))
      .mockResolvedValueOnce(reply(many)) as unknown as typeof fetch;
    const result = await expandQueryWithRetry('tømrer', ai, fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.attempts).toBe(2);
    expect(result.reason).toBe('ok');
    expect(result.variants.length).toBeGreaterThanOrEqual(ENOUGH_VARIANTS);
    expect(result.variants[0]).toBe('tømrer');
  });

  it('keeps the first answer when the second is worse', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(reply('["a","b"]'))
      .mockResolvedValueOnce(new Response('{}', { status: 503 })) as unknown as typeof fetch;
    const result = await expandQueryWithRetry('VVS', ai, fetchFn);
    expect(result).toEqual({ variants: ['VVS', 'a', 'b'], reason: 'ok', attempts: 2 });
  });

  it('asks once when the first answer is good enough', async () => {
    const fetchFn = vi.fn().mockResolvedValue(reply(many)) as unknown as typeof fetch;
    expect((await expandQueryWithRetry('tømrer', ai, fetchFn)).attempts).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([401, 404])('never asks again when the key or model is wrong (HTTP %i)', async (status) => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('{}', { status })) as unknown as typeof fetch;
    expect((await expandQueryWithRetry('VVS', ai, fetchFn)).attempts).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('makes no request without AI', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    expect(await expandQueryWithRetry('VVS', null, fetchFn)).toEqual({ variants: ['VVS'], reason: 'not_configured', attempts: 1 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('gives the model room for a full Danish answer', async () => {
    const fetchFn = vi.fn().mockResolvedValue(reply(many)) as unknown as typeof fetch;
    await expandQueryWithRetry('tømrer', ai, fetchFn);
    const body = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
    expect(body.max_tokens).toBeGreaterThanOrEqual(1200);
  });
});

describe('describeSkips', () => {
  it('lists codes and counts in a fixed order', () => {
    expect(describeSkips({ off_topic: 2, no_email: 6 })).toBe('no_email=6 off_topic=2');
    expect(describeSkips({})).toBe('none');
  });
});

describe('lead-gen-api wiring', () => {
  const src = readFileSync('supabase/functions/lead-gen-api/index.ts', 'utf8');

  it('uses the retrying expansion and the shared variant limit', () => {
    expect(src).toContain('await expandQueryWithRetry(cleanQuery');
    expect(src).toContain('queryVariants.length >= ENOUGH_VARIANTS');
    expect(src).not.toMatch(/queryVariants\.length >= 5/);
  });

  it('counts every skip under a reason', () => {
    expect(src.match(/totalSkipped\+\+/g)).toHaveLength(1);
    expect(src).toContain('skipped: ${describeSkips(skipReasons)}');
  });
});
