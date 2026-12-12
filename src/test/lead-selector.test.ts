/**
 * Regression guard for RC-INDEP-01: smart-assistant lead bulk actions
 * (add_tags_to_leads, update_lead_status, move_leads_to_folder, delete_leads)
 * must refuse a call that targets no specific leads, otherwise the query runs
 * against every lead in the tenant. hasLeadSelector is the predicate those
 * tools gate on; this pins its contract.
 */
import { describe, it, expect } from 'vitest';
import { hasLeadSelector } from '../../supabase/functions/_shared/leadSelector.ts';

describe('hasLeadSelector — un-targeted bulk actions are rejected', () => {
  it('is false when nothing selects any lead', () => {
    expect(hasLeadSelector({})).toBe(false);
    expect(hasLeadSelector({ lead_ids: [], filter_tags: [] })).toBe(false);
    expect(
      hasLeadSelector({
        lead_ids: [],
        filter_industry: undefined,
        filter_status: '',
        filter_search: '',
        filter_tags: [],
        filter_folder_name: undefined,
      }),
    ).toBe(false);
  });

  it('is true for an explicit id list', () => {
    expect(hasLeadSelector({ lead_ids: ['00000000-0000-0000-0000-000000000001'] })).toBe(true);
  });

  it('is true for any single applied filter', () => {
    expect(hasLeadSelector({ filter_industry: 'craftsman' })).toBe(true);
    expect(hasLeadSelector({ filter_status: 'new' })).toBe(true);
    expect(hasLeadSelector({ filter_search: 'acme' })).toBe(true);
    expect(hasLeadSelector({ filter_tags: ['vip'] })).toBe(true);
    expect(hasLeadSelector({ filter_folder_name: 'Archive' })).toBe(true);
  });

  it('ignores a filter that was not passed to it (no bypass via an un-applied field)', () => {
    // add_tags_to_leads never applies filter_folder_name, so it must not pass
    // that field in — proving an un-applied filter cannot satisfy the guard.
    expect(hasLeadSelector({ lead_ids: [], filter_industry: '', filter_status: '', filter_search: '' })).toBe(false);
  });
});
