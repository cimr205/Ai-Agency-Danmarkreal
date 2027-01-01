import { describe as suite, expect, it } from 'vitest';
import type { Graph } from '../../supabase/functions/_shared/metaManage';
import { describe, merge, searchInterests, updateTargeting } from '../../supabase/functions/_shared/metaTargeting';

const current = {
  age_min: 25, age_max: 55, genders: [2],
  geo_locations: { countries: ['DK'], cities: [{ key: '1' }], location_types: ['home'] },
  flexible_spec: [{ interests: [{ id: '1', name: 'Yoga' }], behaviors: [{ id: '9' }] }],
  publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed'], instagram_positions: ['story'],
  targeting_automation: { advantage_audience: 0 },
};

const fake = () => {
  const calls: Array<{ path: string; method?: string; params?: Record<string, string> }> = [];
  const graph: Graph = async (path, method, params) => {
    calls.push({ path, method, params });
    if (path.endsWith('fields=account_id')) return { account_id: '42' };
    if (path.endsWith('fields=targeting')) return { targeting: current };
    return { data: [] };
  };
  return { graph, calls };
};

suite('meta targeting', () => {
  it('keeps everything that was not changed', () => {
    const next = merge(current, { ageMin: 30, countries: ['SE'] });
    expect(next).toMatchObject({ age_min: 30, age_max: 55, genders: [2], targeting_automation: { advantage_audience: 0 }, flexible_spec: current.flexible_spec });
    expect(next.geo_locations).toEqual({ countries: ['SE'], cities: [{ key: '1' }], location_types: ['home'] });
  });
  it('replaces interests without losing behaviours', () => {
    expect(merge(current, { interests: [] }).flexible_spec).toEqual([{ behaviors: [{ id: '9' }] }]);
  });
  it('will not rewrite several interest groups', () => {
    const complex = { flexible_spec: [{}, {}] };
    expect(describe(complex).complexInterests).toBe(true);
    expect(() => merge(complex, { interests: [] })).toThrow();
  });
  it('drops positions of removed platforms', () => {
    const next = merge(current, { platforms: ['instagram'] });
    expect(next.facebook_positions).toBeUndefined();
    expect(next.instagram_positions).toEqual(['story']);
  });
  it('rejects bad ages and an empty area', () => {
    expect(() => merge(current, { ageMin: 60 })).toThrow();
    expect(() => merge(current, { ageMin: 5 })).toThrow();
    expect(() => merge({ geo_locations: { countries: ['DK'] } }, { countries: [] })).toThrow();
  });
  it('needs confirmation and the right ad account before writing', async () => {
    const a = fake();
    await expect(updateTargeting(a.graph, '42', '7', { ageMin: 30 }, false)).rejects.toThrow();
    await expect(updateTargeting(a.graph, '43', '7', { ageMin: 30 }, true)).rejects.toThrow();
    expect(a.calls.some((c) => c.method === 'POST')).toBe(false);
    await updateTargeting(a.graph, '42', '7', { ageMin: 30 }, true);
    expect(JSON.parse(a.calls.at(-1)!.params!.targeting)).toMatchObject({ age_min: 30, age_max: 55 });
  });
  it('does not search for a single letter', async () => {
    const a = fake();
    expect(await searchInterests(a.graph, 'y')).toEqual([]);
    expect(a.calls).toEqual([]);
  });
});
