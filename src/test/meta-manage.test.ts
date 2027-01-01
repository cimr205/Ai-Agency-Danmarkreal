import { describe, expect, it } from 'vitest';
import {
  breakdownReport, copyObject, dailyInsights, deleteObject, listObjects, previewAd, updateObject, type Graph,
} from '../../supabase/functions/_shared/metaManage';

function fake(responses: (path: string) => Record<string, unknown> = () => ({ success: true })) {
  const calls: { path: string; method: string; params?: Record<string, string> }[] = [];
  const graph: Graph = async (path, method = 'GET', params) => {
    calls.push({ path, method, params });
    if (path.endsWith('?fields=account_id')) return { account_id: path.startsWith('999') ? '2' : '1' };
    return responses(path);
  };
  return { calls, graph, writes: () => calls.filter((c) => c.method !== 'GET') };
}

describe('listObjects', () => {
  it('joins Meta numbers to each object and converts budgets from minor units', async () => {
    const { graph } = fake((path) => path.includes('/insights')
      ? { data: [{ campaign_id: '10', spend: '12.5', clicks: '4', actions: [{ action_type: 'lead', value: '2' }, { action_type: 'onsite_conversion.lead_grouped', value: '2' }] }] }
      : { data: [{ id: '10', name: 'A', status: 'PAUSED', daily_budget: '5000' }, { id: '11', name: 'B', status: 'ACTIVE' }] });
    const rows = await listObjects(graph, '1', 'DKK', 'campaign', 'last_30d');
    expect(rows[0]).toMatchObject({ dailyBudget: 50, spend: 12.5, clicks: 4, leads: 2 });
    expect(rows[1]).toMatchObject({ dailyBudget: null, spend: 0 });
  });

  it('follows pages and refuses unknown input', async () => {
    let page = 0;
    const { graph } = fake((path) => path.includes('/insights') ? { data: [] }
      : page++ === 0 ? { data: [{ id: '1' }], paging: { next: 'x', cursors: { after: 'c' } } } : { data: [{ id: '2' }] });
    await expect(listObjects(graph, '1', 'DKK', 'ad', 'today')).resolves.toHaveLength(2);
    await expect(listObjects(graph, '1', 'DKK', 'account', 'today')).rejects.toThrow('level');
    await expect(listObjects(graph, '1', 'DKK', 'ad', 'forever')).rejects.toThrow('date range');
  });
});

describe('updateObject', () => {
  it.each([{ status: 'ACTIVE' }, { dailyBudget: 100 }, { endTime: '2999-01-01' }])('needs confirmation for %o', async (change) => {
    const { graph, writes } = fake();
    await expect(updateObject(graph, '1', 'DKK', '10', change)).rejects.toThrow('confirmed');
    expect(writes()).toHaveLength(0);
  });

  it('pauses without confirmation', async () => {
    const { graph, writes } = fake();
    await updateObject(graph, '1', 'DKK', '10', { status: 'PAUSED' });
    expect(writes()).toEqual([{ path: '10', method: 'POST', params: { status: 'PAUSED' } }]);
  });

  it('sends the budget in the currency\'s smallest unit', async () => {
    const dkk = fake();
    await updateObject(dkk.graph, '1', 'DKK', '10', { dailyBudget: 49.5, confirmed: true });
    expect(dkk.writes()[0].params).toEqual({ daily_budget: '4950' });
    const jpy = fake();
    await updateObject(jpy.graph, '1', 'JPY', '10', { dailyBudget: 500, confirmed: true });
    expect(jpy.writes()[0].params).toEqual({ daily_budget: '500' });
  });

  it('never touches another ad account or a made-up id', async () => {
    const { graph, writes } = fake();
    await expect(updateObject(graph, '1', 'DKK', '999', { status: 'PAUSED' })).rejects.toThrow('Unknown object');
    await expect(updateObject(graph, '1', 'DKK', '10/copies', { status: 'PAUSED' })).rejects.toThrow('Unknown object');
    await expect(deleteObject(graph, '1', '999', true)).rejects.toThrow('Unknown object');
    await expect(copyObject(graph, '1', 'campaign', '999')).rejects.toThrow('Unknown object');
    expect(writes()).toHaveLength(0);
  });

  it('refuses empty, negative and past values', async () => {
    const { graph } = fake();
    for (const change of [{}, { dailyBudget: -1, confirmed: true }, { name: '  ' }, { status: 'DELETED' }, { endTime: '2000-01-01', confirmed: true }]) {
      await expect(updateObject(graph, '1', 'DKK', '10', change)).rejects.toThrow();
    }
  });
});

describe('copy, delete, preview, report', () => {
  it('copies paused, deleting needs confirmation', async () => {
    const { graph, writes } = fake(() => ({ copied_campaign_id: '77' }));
    await expect(copyObject(graph, '1', 'campaign', '10')).resolves.toEqual({ copiedId: '77' });
    expect(writes()[0].params).toEqual({ status_option: 'PAUSED', deep_copy: 'true' });
    await expect(deleteObject(graph, '1', '10', false)).rejects.toThrow('confirmed');
    await deleteObject(graph, '1', '10', true);
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', path: '10' });
  });

  it('only passes on a Facebook preview address', async () => {
    const good = fake(() => ({ data: [{ body: '<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=1&amp;t=2"></iframe>' }] }));
    await expect(previewAd(good.graph, '1', '10', 'MOBILE_FEED_STANDARD')).resolves.toEqual({ url: 'https://www.facebook.com/ads/api/preview_iframe.php?d=1&t=2' });
    const bad = fake(() => ({ data: [{ body: '<iframe src="https://evil.example/x"></iframe>' }] }));
    await expect(previewAd(bad.graph, '1', '10', 'MOBILE_FEED_STANDARD')).resolves.toEqual({ url: null });
  });

  it('asks Meta for platform together with position', async () => {
    const { graph, calls } = fake(() => ({ data: [{ publisher_platform: 'instagram', platform_position: 'feed', spend: '3' }] }));
    await expect(breakdownReport(graph, '1', 'platform_position', 'last_7d')).resolves.toMatchObject([{ segment: 'instagram · feed', spend: 3 }]);
    expect(decodeURIComponent(calls[0].path)).toContain('breakdowns=publisher_platform,platform_position');
  });
});

describe('dailyInsights', () => {
  it('returns one row per day and the period total from Meta', async () => {
    const { graph } = fake((path) => path.includes('time_increment=1')
      ? { data: [{ date_start: '2027-01-01', spend: '5', actions: [{ action_type: 'lead', value: '1' }] }] }
      : { data: [{ spend: '5', reach: '40' }] });
    const result = await dailyInsights(graph, '1', 'last_7d');
    expect(result.days[0]).toMatchObject({ date: '2027-01-01', spend: 5, leads: 1 });
    expect(result.total).toMatchObject({ reach: 40 });
    await expect(dailyInsights(graph, '1', 'forever')).rejects.toThrow('Unknown date range');
  });
});
