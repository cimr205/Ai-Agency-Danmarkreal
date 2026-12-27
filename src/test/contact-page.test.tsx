import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, SUPPORTED_LOCALES, translate, type Locale } from '@/lib/i18n';
import { buildContactMessage, CONTACT_INDUSTRIES, type ContactIndustry } from '@/lib/contactSubmission';
import da from '@/messages/da.json';
import de from '@/messages/de.json';
import en from '@/messages/en.json';

const insert = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => ({ insert: (row: unknown) => insert(table, row) }) } }));
vi.mock('@/components/landing/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/landing/Footer', () => ({ Footer: () => null }));
import ContactPage from '@/pages/public/ContactPage';

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
beforeEach(() => { insert.mockReset().mockResolvedValue({ error: null }); });

const show = (locale: Locale = 'da') => render(
  <MemoryRouter initialEntries={[`/${locale}/kontakt`]}>
    <I18nProvider locale={locale}><Routes><Route path="/:locale/kontakt" element={<ContactPage />} /></Routes></I18nProvider>
  </MemoryRouter>,
);

async function fill() {
  fireEvent.change(screen.getByLabelText('Navn'), { target: { value: 'Test Person' } });
  fireEvent.change(screen.getByLabelText('Virksomhed'), { target: { value: 'Test VVS' } });
  fireEvent.change(screen.getByLabelText('Telefon'), { target: { value: '+45 12 34 56 78' } });
  fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'test@example.com' } });
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Branche' }), { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: 'Håndværk og service' }), { key: 'Enter' });
  fireEvent.change(screen.getByLabelText('Hvad har du brug for?'), { target: { value: 'Overblik over tilbud' } });
}
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send henvendelse' }));

// Radix Select is slow in jsdom on a busy machine.
describe('contact page', { timeout: 20_000 }, () => {
  it('saves the request with consent off by default', async () => {
    show();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    await fill();
    send();
    expect(await screen.findByRole('heading', { name: 'Tak, vi har modtaget din henvendelse' })).toHaveFocus();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith('contact_submissions', {
      name: 'Test Person', email: 'test@example.com', phone: '+45 12 34 56 78',
      message: 'Virksomhed: Test VVS\nBranche: Håndværk og service\nMarkedsføringssamtykke: NEJ\nSprog: da\n\nOverblik over tilbud',
    });
  });

  it('stores the consent text when it is ticked', async () => {
    show();
    await fill();
    fireEvent.click(screen.getByRole('checkbox'));
    send();
    await waitFor(() => expect(insert).toHaveBeenCalled());
    expect(insert.mock.calls[0][1].message).toContain(`Markedsføringssamtykke: JA – "${da.contactPage.consent}"`);
  });

  it('marks missing fields and sends nothing', () => {
    show();
    send();
    expect(insert).not.toHaveBeenCalled();
    expect(screen.getByText('Vælg en branche.')).toBeInTheDocument();
    expect(screen.getByLabelText('Navn')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(da.contactPage.errorFields);
  });

  it('keeps what was written when saving fails, and never shows success', async () => {
    insert.mockResolvedValueOnce({ error: { message: 'Rate limit exceeded. Please try again later.' } }).mockRejectedValueOnce(new Error('offline'));
    show();
    await fill();
    send();
    expect(await screen.findByText(da.contactPage.errorRateLimited)).toBeInTheDocument();
    send();
    expect(await screen.findByText(da.contactPage.errorGeneric)).toBeInTheDocument();
    expect(screen.getByLabelText('Navn')).toHaveValue('Test Person');
    expect(screen.queryByText(da.contactPage.successTitle)).not.toBeInTheDocument();
  });
});

describe('contact copy and message', () => {
  it('fits the 1000-character database limit in every language', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const industry of Object.keys(CONTACT_INDUSTRIES) as ContactIndustry[]) {
        const msg = buildContactMessage({ company: 'x'.repeat(120), industry, need: 'y'.repeat(600), consent: true, locale });
        expect(msg.length).toBeLessThanOrEqual(1000);
      }
    }
  });

  it('exists in all three languages', () => {
    for (const m of [da, de]) {
      expect(Object.keys(m.contactPage).sort()).toEqual(Object.keys(en.contactPage).sort());
      expect(Object.keys(m.landing).sort()).toEqual(Object.keys(en.landing).sort());
    }
    for (const key of Object.values(CONTACT_INDUSTRIES)) expect(translate('de', key)).not.toBe(translate('en', key));
  });
});
