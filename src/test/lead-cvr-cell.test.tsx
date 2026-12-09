import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LeadCvrCell } from '@/components/leadgen/LeadCvrCell';
import { I18nProvider } from '@/lib/i18n';

const show = (cvr: unknown) => render(<I18nProvider locale="da"><LeadCvrCell result={{ metadata: cvr === undefined ? null : { cvr } }} /></I18nProvider>);

describe('LeadCvrCell', () => {
  it('shows the CVR number, the protection warning, the phone check and owners with their source date', () => {
    show({
      status: 'matched', cvr: '11111111', name: 'Holm VVS ApS', matched_on: ['domain', 'phone'], advertising_protected: true,
      phone: { status: 'confirmed', number: '+4586123456' },
      owners: [{ name: 'TEST Ejer', share: '50-66,66%', is_company: false }, { name: 'TEST Holding ApS', share: null, is_company: true }],
      owners_unknown: false, fetched_at: '2026-12-02T10:00:00Z',
    });
    expect(screen.getByText('CVR 11111111')).toBeInTheDocument();
    expect(screen.getByText('Reklamebeskyttet – ring ikke')).toBeInTheDocument();
    expect(screen.getByText(/Bekræftet på domæne \+ telefon · 2026-12-02/)).toBeInTheDocument();
    expect(screen.getByText('Telefon bekræftet (CVR + hjemmeside)')).toBeInTheDocument();
    expect(screen.getByText('TEST Ejer')).toBeInTheDocument();
    expect(screen.getByText(/selskab/)).toBeInTheDocument();
  });

  it('never presents a missing or unclear answer as confirmed', () => {
    const cases: Array<[unknown, string]> = [
      [undefined, 'Ikke slået op'],
      [{ status: 'pending' }, 'Slår op i CVR…'],
      [{ status: 'no_match', fetched_at: 'x' }, 'Ikke fundet i CVR'],
      [{ status: 'ambiguous', fetched_at: 'x' }, 'Flere mulige firmaer'],
      [{ status: 'unavailable', reason: 'rate_limited' }, 'CVR-opslag ikke muligt'],
    ];
    for (const [cvr, text] of cases) {
      const { unmount } = show(cvr);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByText(/bekræftet/i)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('shows a conflicting register number and says when owners are unknown', () => {
    show({
      status: 'matched', cvr: '11111111', name: 'X', matched_on: ['name', 'address'], advertising_protected: false,
      phone: { status: 'conflict', register: '+4586000000', website: ['+4570000000'] }, owners: [], owners_unknown: true, fetched_at: '2026-12-02',
    });
    expect(screen.getByText('CVR har et andet nummer: +4586000000')).toBeInTheDocument();
    expect(screen.getByText('Ejere ikke hentet')).toBeInTheDocument();
    expect(screen.queryByText(/Reklamebeskyttet/)).not.toBeInTheDocument();
  });
});
