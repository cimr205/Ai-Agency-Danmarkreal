import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { billsPerHead, MODULE_PRICE_IDS_DKK, PRICE_ID_DKK } from '../../supabase/functions/_shared/stripeBilling';

const sub = (prices: string[], billing_mode?: string) =>
  ({ metadata: billing_mode ? { billing_mode } : {}, items: { data: prices.map((id) => ({ price: { id } })) } });

describe('head-count seat sync (BILL-3)', () => {
  it('never applies to a module subscription, also with a single module', () => {
    expect(billsPerHead(sub([MODULE_PRICE_IDS_DKK.crm], 'per_module'), 'per_module')).toBe(false);
    // The company row can say full_suite after an abandoned checkout; the price decides.
    expect(billsPerHead(sub([MODULE_PRICE_IDS_DKK.hr]), 'full_suite')).toBe(false);
    expect(billsPerHead(sub(['price_old'], 'per_module'), 'full_suite')).toBe(false);
    expect(billsPerHead(sub(['price_old']), 'per_module')).toBe(false);
  });

  it('applies to the full suite, whatever a later abandoned checkout stored', () => {
    expect(billsPerHead(sub([PRICE_ID_DKK], 'full_suite'), 'per_module')).toBe(true);
    expect(billsPerHead(sub(['price_old']), 'full_suite')).toBe(true);
  });

  it('is what check-subscription asks before changing or reporting a quantity', () => {
    const source = readFileSync('supabase/functions/check-subscription/index.ts', 'utf8');
    expect(source.match(/billsPerHead\(sub, company\.billing_mode\)/g)).toHaveLength(2);
    expect(source).not.toContain('items.data.length');
  });
});
