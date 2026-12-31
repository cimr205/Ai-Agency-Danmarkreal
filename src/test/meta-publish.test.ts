import { describe, expect, it } from 'vitest';
import { chooseOne, MetaRejected, publishCampaign, publishPlan as plan, stableText, UncertainPublish, type GraphSend } from '../../supabase/functions/_shared/metaPublish';

const body = {
  campaign_name: 'Spring',
  objective: 'OUTCOME_TRAFFIC',
  budget_level: 'adset',
  budget_amount: 50,
  status: 'ACTIVE',
  ad_variants: [
    { name: 'A', primary_text: 'One', headline: 'H', link_url: 'https://example.dk/a' },
    { name: 'B', primary_text: 'Two', headline: 'H', link_url: 'https://example.dk/b' },
  ],
};

const publishPlan = (input: Record<string, unknown>, currency: string | null = 'DKK') => plan(input, currency);

function fakeGraph(failOn?: string, failDelete = false) {
  const calls: { path: string; params?: Record<string, string>; method: string }[] = [];
  let next = 0;
  const send: GraphSend = async (path, params, method = 'POST') => {
    calls.push({ path, params, method });
    if (method === 'DELETE') {
      if (failDelete) throw new Error('delete refused');
      return { success: true };
    }
    if (failOn && path.endsWith(failOn)) throw new Error('refused');
    return { id: `id${++next}` };
  };
  return { calls, send };
}

describe('publishPlan', () => {
  it.each([undefined, 0, -1, NaN, '50'])('refuses budget %s', (budget_amount) => {
    expect(() => publishPlan({ ...body, budget_amount })).toThrow(/dagsbudget/);
  });

  it('converts to the smallest unit of the account currency and refuses an unknown one', () => {
    expect(publishPlan({ ...body, budget_amount: 49.5 }, 'USD').dailyBudget).toBe(4950);
    expect(publishPlan({ ...body, budget_amount: 500 }, 'JPY').dailyBudget).toBe(500);
    expect(() => publishPlan(body, null)).toThrow(/valuta/);
  });

  it.each(['OUTCOME_LEADS', 'OUTCOME_SALES', 'OUTCOME_ENGAGEMENT'])('refuses %s, which cannot be set up correctly yet', (objective) => {
    expect(() => publishPlan({ ...body, objective })).toThrow(/endnu/);
  });

  it('refuses images that only exist in the browser and missing links', () => {
    expect(() => publishPlan({ ...body, ad_variants: [{ ...body.ad_variants[0], image_url: 'blob:https://x/1' }] })).toThrow(/https/);
    expect(() => publishPlan({ ...body, ad_variants: [{ primary_text: 'x' }] })).toThrow(/link/);
  });

  it('refuses free-text interests', () => {
    expect(() => publishPlan({ ...body, targeting: { interests: ['Fitness'] } })).toThrow(/Interesser/);
  });
});

describe('publishCampaign', () => {
  it('creates everything paused, one ad per variant, whatever the request says', async () => {
    const { calls, send } = fakeGraph();
    const result = await publishCampaign(send, 'act_1', 'page1', publishPlan(body));
    expect(calls.filter((c) => c.params?.status).map((c) => c.params!.status)).toEqual(['PAUSED', 'PAUSED', 'PAUSED', 'PAUSED']);
    expect(result.ad_ids).toHaveLength(2);
    expect(calls[0].path).toBe('act_1/campaigns');
    expect(calls[1].params!.daily_budget).toBe('5000');
    expect(JSON.parse(calls[2].params!.object_story_spec).page_id).toBe('page1');
  });

  it('puts a campaign budget on the campaign only', async () => {
    const { calls, send } = fakeGraph();
    await publishCampaign(send, '1', 'p', publishPlan({ ...body, budget_level: 'campaign', budget_amount: 90 }));
    expect(calls[0].params!.daily_budget).toBe('9000');
    expect(calls[1].params!.daily_budget).toBeUndefined();
  });

  it('deletes the campaign again when a later step fails', async () => {
    const { calls, send } = fakeGraph('/ads');
    await expect(publishCampaign(send, '1', 'p', publishPlan(body))).rejects.toThrow('refused');
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['id1', 'id3']);
  });

  it('names the campaign left behind when it cannot be deleted', async () => {
    const { send } = fakeGraph('/adsets', true);
    await expect(publishCampaign(send, '1', 'p', publishPlan(body))).rejects.toThrow(/id1/);
  });

  it('marks a lost campaign answer as uncertain, but not a refusal', async () => {
    const lost: GraphSend = async () => { throw new Error('network'); };
    await expect(publishCampaign(lost, '1', 'p', publishPlan(body))).rejects.toBeInstanceOf(UncertainPublish);
    const refused: GraphSend = async () => { throw new MetaRejected('no'); };
    await expect(publishCampaign(refused, '1', 'p', publishPlan(body))).rejects.toBeInstanceOf(MetaRejected);
  });
});

describe('chooseOne', () => {
  const rows = ['a', 'b'];
  const pick = (list: string[], wanted?: string) => chooseOne(list, (x) => x, wanted, 'missing', 'choose');

  it('never guesses between several and never accepts an unknown id', () => {
    expect(() => pick(rows)).toThrow('choose');
    expect(() => pick(rows, 'c')).toThrow('missing');
    expect(() => pick([])).toThrow('missing');
    expect(pick(rows, 'b')).toBe('b');
    expect(pick(['a'])).toBe('a');
  });
});

describe('stableText', () => {
  it('ignores key order and notices a changed value', () => {
    expect(stableText({ a: 1, b: [{ c: 2, d: 3 }] })).toBe(stableText({ b: [{ d: 3, c: 2 }], a: 1 }));
    expect(stableText({ a: 1 })).not.toBe(stableText({ a: 2 }));
  });
});
