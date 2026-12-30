import { describe, expect, it } from 'vitest';
import { missingBuyerVat, storedVat, suggestVat, vatChoice } from '../lib/vatTreatment';
import { assertSupportedVat } from '../../supabase/functions/_shared/accountingPush';

describe('VAT treatment', () => {
  it('suggests from the customer and leaves the choice to the user', () => {
    expect(suggestVat('DK', 'business')).toMatchObject({ treatment: 'dk', rate: 25 });
    expect(suggestVat('DE', 'business')).toMatchObject({ treatment: 'reverse_charge', rate: 0 });
    expect(suggestVat('DE', 'private')).toMatchObject({ treatment: 'dk', rate: 25 });
    expect(suggestVat('US', 'business')).toMatchObject({ treatment: 'export', rate: 0 });
    expect(suggestVat(undefined, undefined)).toMatchObject({ treatment: 'dk', rate: 25 });
  });

  it('fixes the rate for named treatments only', () => {
    expect(vatChoice('exempt', 12).rate).toBe(0);
    expect(vatChoice('custom', 12).rate).toBe(12);
  });

  it('reads rows written before the choice existed', () => {
    expect(storedVat({ vat_rate: 25 })).toMatchObject({ treatment: 'dk', rate: 25 });
    expect(storedVat({ vat_rate: 0, vat_note: 'x' })).toMatchObject({ treatment: 'custom', rate: 0, note: 'x' });
  });

  it('requires the buyer VAT number for reverse charge', () => {
    expect(missingBuyerVat(vatChoice('reverse_charge'), ' ')).toBe(true);
    expect(missingBuyerVat(vatChoice('reverse_charge'), 'DE1')).toBe(false);
    expect(missingBuyerVat(vatChoice('export'), null)).toBe(false);
  });

  it('sends only Danish 25 % to accounting', () => {
    expect(() => assertSupportedVat({ vat_rate: 25 })).not.toThrow();
    expect(() => assertSupportedVat({ vat_rate: '25.00', vat_treatment: 'dk' })).not.toThrow();
    expect(() => assertSupportedVat({ vat_rate: 0, vat_treatment: 'reverse_charge' })).toThrow(/25%/);
    expect(() => assertSupportedVat({ vat_rate: 0 })).toThrow(/25%/);
  });
});
