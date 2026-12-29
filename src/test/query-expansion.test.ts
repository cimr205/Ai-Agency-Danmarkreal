import { describe, expect, it, vi } from 'vitest';
import { expandQuery, MAX_VARIANTS, parseVariants } from '../../supabase/functions/_shared/queryExpansion';

const ai = { url: 'https://ai.test/v1/chat/completions', apiKey: 'secret-key', model: 'm', models: ['m'] };
const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
const answer = (content: unknown, finish_reason = 'stop') => reply({ choices: [{ message: { content }, finish_reason }] });

describe('parseVariants', () => {
  it('puts the user\'s own search first, removes duplicates and limits the number', () => {
    expect(parseVariants('VVS', '["vvs", "blikkenslager", " Blikkenslager ", "varmepumpe"]'))
      .toEqual({ variants: ['VVS', 'blikkenslager', 'varmepumpe'], reason: 'ok' });
    const many = JSON.stringify(Array.from({ length: 40 }, (_, i) => `v${i}`));
    expect(parseVariants('VVS', many).variants).toHaveLength(MAX_VARIANTS);
  });

  it('reads lists in a code block, inside an object, and after other brackets', () => {
    for (const text of ['```json\n["a"]\n```', '{"queries": ["a"]}', 'Here are [15] ideas [see below]: ["a"]', '["a"] [note]']) {
      expect(parseVariants('VVS', text)).toEqual({ variants: ['VVS', 'a'], reason: 'ok' });
    }
  });

  it('keeps the valid variants when one item is bad (they were all lost before)', () => {
    expect(parseVariants('VVS', '["a", null, 5, {"x": 1}, "b"]')).toEqual({ variants: ['VVS', 'a', 'b'], reason: 'partial_answer' });
    expect(parseVariants('VVS', `["a", "${'x'.repeat(500)}"]`)).toEqual({ variants: ['VVS', 'a'], reason: 'partial_answer' });
  });

  it('keeps the complete variants of a cut-off answer, never half of one (they were all lost before)', () => {
    expect(parseVariants('VVS', '["a", "b", "half a var', true)).toEqual({ variants: ['VVS', 'a', 'b'], reason: 'partial_answer' });
    expect(parseVariants('VVS', '["half', true)).toEqual({ variants: ['VVS'], reason: 'no_list' });
    expect(parseVariants('VVS', '["a", "b",]')).toEqual({ variants: ['VVS', 'a', 'b'], reason: 'partial_answer' });
  });

  it.each(['null', '5', '-1.5', 'true', '{"x": "not a variant", "y": 1}', '["nested"]'])('keeps the rest when the first item is %s', (first) => {
    expect(parseVariants('VVS', `Here are [15] ideas [see below]: [${first}, "a", "b"]`))
      .toEqual({ variants: ['VVS', 'a', 'b'], reason: 'partial_answer' });
    expect(parseVariants('VVS', `[${first}, "a", "b", "half`, true))
      .toEqual({ variants: ['VVS', 'a', 'b'], reason: 'partial_answer' });
  });

  it('never uses text from inside an object, also when the answer is cut off', () => {
    expect(parseVariants('VVS', '[{"x": "wrong", "y": "wrong too"}, {"z": "also wrong", "half', true))
      .toEqual({ variants: ['VVS'], reason: 'no_list' });
    expect(parseVariants('VVS', '[see "this"] then ["a"]')).toEqual({ variants: ['VVS', 'a'], reason: 'ok' });
  });

  it('stays fast, and reports a partial answer, when the answer is far too long', () => {
    const started = performance.now();
    expect(parseVariants('VVS', '['.repeat(50_000)).reason).toBe('no_list');
    expect(parseVariants('VVS', '['.repeat(100) + '"nested"' + ']'.repeat(100)).reason).toBe('no_list');
    expect(parseVariants('VVS', `["a"]${' '.repeat(50_000)}`).reason).toBe('partial_answer');
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('handles quotes and brackets inside a variant', () => {
    expect(parseVariants('VVS', '["a [b]", "c \\"d\\""]')).toEqual({ variants: ['VVS', 'a [b]', 'c "d"'], reason: 'ok' });
  });

  it.each([
    ['', 'empty_answer'], ['  ', 'empty_answer'], ['Beklager, det kan jeg ikke.', 'no_list'],
    ['[]', 'no_list'], ['[1, 2]', 'no_list'], ['["", " "]', 'no_list'], ['["vvs"]', 'no_new_variants'],
  ])('falls back to the search for %j (%s)', (text, reason) => {
    expect(parseVariants('VVS', text)).toEqual({ variants: ['VVS'], reason });
  });
});

describe('expandQuery', () => {
  it('returns the variants of a normal answer', async () => {
    expect(await expandQuery('VVS', ai, answer('["a","b"]'))).toEqual({ variants: ['VVS', 'a', 'b'], reason: 'ok' });
    expect((await expandQuery('VVS', ai, answer('["a","b"]', 'length'))).reason).toBe('partial_answer');
  });

  it('sends the search and every fallback model', async () => {
    const fetchFn = answer('["a"]');
    await expandQuery('VVS', { ...ai, models: ['m', 'fallback'] }, fetchFn);
    const body = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({ model: 'm', models: ['m', 'fallback'] });
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'VVS' });
  });

  it.each(['', null])('tells an answer cut off before any text (%j) from a normal empty one', async (content) => {
    expect((await expandQuery('VVS', ai, answer(content, 'length'))).reason).toBe('cut_off_empty');
    expect((await expandQuery('VVS', ai, answer(content, 'stop'))).reason).toBe('empty_answer');
  });

  it('makes no request when no AI is configured', async () => {
    const fetchFn = answer('["a"]');
    expect(await expandQuery('VVS', null, fetchFn)).toEqual({ variants: ['VVS'], reason: 'not_configured' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'rate_limited'], [401, 'key_or_credit_refused'], [402, 'key_or_credit_refused'],
    [403, 'key_or_credit_refused'], [404, 'model_not_found'], [400, 'http_error'], [503, 'http_error'],
  ])('gives HTTP %i its own reason', async (status, reason) => {
    const result = await expandQuery('VVS', ai, reply({ error: { message: 'secret detail' } }, status));
    expect(result).toEqual({ variants: ['VVS'], reason });
  });

  it.each([
    ['not JSON', 'invalid_response'], [{ error: { message: 'x' } }, 'invalid_response'], [{ choices: [] }, 'invalid_response'],
    ['null', 'invalid_response'], [{ choices: [{ message: { content: [{ text: 'x' }] } }] }, 'invalid_response'],
    [{ choices: [{ message: { content: null } }] }, 'empty_answer'],
  ])('handles the HTTP 200 body %j', async (body, reason) => {
    expect(await expandQuery('VVS', ai, reply(body))).toEqual({ variants: ['VVS'], reason });
  });

  it('tells a timeout from a network error, also when the body stalls', async () => {
    const failing = vi.fn(async () => { throw new TypeError('secret-key leaked?'); }) as unknown as typeof fetch;
    expect(await expandQuery('VVS', ai, failing)).toEqual({ variants: ['VVS'], reason: 'network_error' });

    const stalled = vi.fn(async (_url: unknown, init: RequestInit) => ({
      ok: true,
      text: () => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    })) as unknown as typeof fetch;
    expect(await expandQuery('VVS', ai, stalled, 20)).toEqual({ variants: ['VVS'], reason: 'timeout' });
  });
});
