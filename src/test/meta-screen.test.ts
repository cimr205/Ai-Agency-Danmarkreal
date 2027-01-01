import { describe, expect, it } from 'vitest';
import { conversionCount } from '../../supabase/functions/_shared/metaInsights';

describe('conversionCount', () => {
  it('counts lead and purchase actions only', () => {
    expect(conversionCount([{ action_type: 'link_click', value: '9' }, { action_type: 'lead', value: '2' }, { action_type: 'purchase', value: '1' }])).toBe(3);
    expect(conversionCount(undefined)).toBe(0);
  });
});
