import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ inserts: [] as Row[], updates: [] as Row[], leads: [] as Row[], customer: {} as Row }));
const invoke = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { user_id: 'user-1' }, roles: [] }) }));
vi.mock('@/lib/functions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/functions')>()),
  invokeFunction: (...args: unknown[]) => invoke(...args),
}));
vi.mock('@/integrations/supabase/client', () => {
  const from = (table: string) => {
    let single: Row | null = table === 'profiles' ? { company_id: 'company-a' } : null;
    const query: Record<string, unknown> = new Proxy({}, {
      get: (_target, method) => {
        if (method === 'then') return (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
        if (method === 'single' || method === 'maybeSingle') {
          return async () => ({ data: single ?? (table === 'customers' ? db.customer : null), error: null });
        }
        return (value: Row) => {
          if (table === 'customers' && method === 'insert') { db.inserts.push(value); single = { ...value, id: 'new' }; }
          if (table === 'customers' && method === 'update') { db.updates.push(value); single = { ...value, id: 'lead-1' }; }
          return query;
        };
      },
    });
    return query;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return {
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }),
        getUser: async () => ({ data: { user: { id: 'user-1' } } }),
      },
      from,
      rpc: async (name: string, args?: { p_input?: Row }) => {
        if (name !== 'create_manual_lead') return { data: { items: db.leads, total_count: db.leads.length }, error: null };
        db.inserts.push(args!.p_input!);
        return { data: { ...args!.p_input, id: 'new', company_id: 'company-a' }, error: null };
      },
      channel: () => channel,
      removeChannel: () => {},
    },
  };
});

import { ClientCompanyCard } from '@/components/clients/ClientCompanyCard';
import { TooltipProvider } from '@/components/ui/tooltip';
import { CurrencyProvider } from '@/contexts/CurrencyContext';
import { danishCvr, isValidVat } from '@/lib/companyLookup';
import { I18nProvider } from '@/lib/i18n';
import ClientView from '@/pages/app/clients/ClientView';
import LeadsPage from '@/pages/app/crm/LeadsPage';
import InvoicesPage from '@/pages/app/finance/InvoicesPage';

const company = {
  name: 'Eksempel Firma ApS', cvr: '12345678', address: 'Eksempelvej 12', zipcode: '8900', city: 'Randers',
  phone: '12345678', email: 'kontakt@eksempel.dk', status: 'ACTIVE', companyform: 'Anpartsselskab',
  people: {
    owners: [{ name: 'Anna Ejer', role: 'Ejer', share: '50-66,66%', share_is_minimum: false }],
    management: [{ name: 'Bo Direktør', role: 'Direktør' }],
    signature_rule: null,
  },
};
const lookups = () => invoke.mock.calls.filter(([name]) => name === 'cvr-search');

function open(element: JSX.Element, route = '', path = '*') {
  window.history.pushState({}, '', `/da/app/${route}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/da/app/${route}`]}>
        <I18nProvider locale="da">
          <CurrencyProvider>
            <TooltipProvider>
              <Routes><Route path={`/:locale/app/${path}`} element={element} /></Routes>
            </TooltipProvider>
          </CurrencyProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const lookupInput = (container: HTMLElement) => within(container).getByPlaceholderText(/Indtast CVR-nummer/);
const inputAfter = (container: HTMLElement, label: RegExp) =>
  within(container).getByText(label, { selector: 'label' }).parentElement!.querySelector('input')!;

beforeEach(() => {
  db.inserts = [];
  db.updates = [];
  db.leads = [];
  db.customer = {};
  vi.clearAllMocks();
  invoke.mockImplementation(async (name: string) => (name === 'cvr-search' ? { results: [company] } : {}));
});

describe('Client page', () => {
  const show = () => fireEvent.click(screen.getByRole('button', { name: 'Vis ejere og ledelse' }));

  it('looks nothing up until asked, hides again, and reuses the answer', async () => {
    open(<ClientCompanyCard cvr="12345678" />);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(lookups()).toHaveLength(0);
    show();
    expect(await screen.findByText('Anna Ejer')).toBeInTheDocument();
    expect(screen.getByText('Aktiv · Anpartsselskab')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skjul ejere og ledelse' }));
    expect(screen.queryByText('Anna Ejer')).not.toBeInTheDocument();
    show();
    expect(await screen.findByText('Anna Ejer')).toBeInTheDocument();
    expect(lookups()).toHaveLength(1);
    expect(db.inserts.concat(db.updates)).toEqual([]);
  });

  it('does not claim a company has no owners, and explains errors without mentioning a form', async () => {
    invoke.mockResolvedValueOnce({ results: [{ ...company, people: undefined }] });
    const first = open(<ClientCompanyCard cvr="12345678" />);
    show();
    expect(await screen.findByText(/Det betyder ikke, at der ikke er nogen/)).toBeInTheDocument();
    first.unmount();
    invoke.mockRejectedValueOnce(new Error('down'));
    open(<ClientCompanyCard cvr="12345678" />);
    show();
    expect(await screen.findByText('Opslaget er ikke tilgængeligt lige nu. Prøv igen senere.')).toBeInTheDocument();
  });

  it.each([
    ['DK12345678', 'DK', true],
    ['SE556677889901', 'SE', false],
    [null, 'DK', false],
  ])('with VAT %s the box is shown: %s %s', async (vat_number, country, shown) => {
    db.customer = {
      id: 'c1', company_id: 'company-a', record_type: 'customer', name: 'Kunde ApS', email: 'k@k.dk',
      vat_number, country, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    };
    open(<ClientView />, 'clients/c1', 'clients/:id');
    expect((await screen.findAllByText('Kunde ApS')).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: 'Vis ejere og ledelse' })).toHaveLength(shown ? 1 : 0);
    expect(lookups()).toHaveLength(0);
  });
});

describe('New lead', () => {
  async function openLeadDialog() {
    open(<LeadsPage />, 'crm/leads');
    const [button] = await screen.findAllByRole('button', { name: 'Tilføj Lead' });
    fireEvent.click(button);
    return screen.findByRole('dialog');
  }

  it('fills in and saves the company with its CVR number, but never its owners', async () => {
    const dialog = await openLeadDialog();
    fireEvent.change(lookupInput(dialog), { target: { value: '12345678' } });
    await waitFor(() => expect(dialog.querySelector('#lead-vat')).toHaveValue('DK12345678'));
    expect(dialog.querySelector('#lead-address')).toHaveValue('Eksempelvej 12, 8900 Randers');
    expect(screen.queryByText('Anna Ejer')).not.toBeInTheDocument();
    expect(db.inserts).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tilføj Lead' }));
    await waitFor(() => expect(db.inserts).toHaveLength(1));
    expect(db.inserts[0]).toMatchObject({
      name: 'Eksempel Firma ApS', company_name: 'Eksempel Firma ApS',
      email: 'kontakt@eksempel.dk', vat_number: 'DK12345678', address: 'Eksempelvej 12, 8900 Randers',
    });
    expect(JSON.stringify(db.inserts)).not.toMatch(/Anna Ejer|Bo Direktør/);
  });

  it('keeps a contact name that was typed first', async () => {
    const dialog = await openLeadDialog();
    const name = inputAfter(dialog, /^Navn/);
    fireEvent.change(name, { target: { value: 'Kim Kontakt' } });
    fireEvent.change(lookupInput(dialog), { target: { value: '12345678' } });
    await waitFor(() => expect(dialog.querySelector('#lead-vat')).toHaveValue('DK12345678'));
    expect(name).toHaveValue('Kim Kontakt');
  });

  it('rejects an invalid CVR number', async () => {
    const dialog = await openLeadDialog();
    fireEvent.change(dialog.querySelector('#lead-vat')!, { target: { value: '123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tilføj Lead' }));
    expect(await within(dialog).findByText(/gyldigt CVR-nummer/)).toBeInTheDocument();
    expect(db.inserts).toHaveLength(0);
  });
});

describe('Reklamebeskyttelse on the leads page', () => {
  const lead = {
    id: 'lead-1', company_id: 'company-a', record_type: 'lead', name: 'TEST Lead', company_name: 'Eksempel Firma ApS',
    email: 'kontakt@eksempel.dk', phone: '+4512345678', vat_number: 'DK12345678', country: 'DK', status: 'new',
    tags: [], score: 50, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };

  it('checks only an opened lead, blocks its call button, and then marks the row in bold', async () => {
    db.leads = [lead];
    invoke.mockImplementation(async (name: string) => (name === 'cvr-search' ? { results: [{ ...company, advertising_protected: true }] } : {}));
    open(<LeadsPage />, 'crm/leads');
    const [name] = await screen.findAllByText('TEST Lead');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(lookups()).toHaveLength(0);

    fireEvent.click(name);
    expect(await screen.findByRole('alert')).toHaveTextContent('Reklamebeskyttet – ring ikke');
    expect(lookups()).toEqual([['cvr-search', { body: { search: '12345678' } }]]);
    const call = screen.getByRole('button', { name: /Ring/ }).closest('a')!;
    expect(call).toHaveAttribute('aria-disabled', 'true');
    expect(call).toHaveClass('pointer-events-none');

    const row = within(screen.getByRole('table', { hidden: true })).getByText('TEST Lead');
    expect(row).toHaveClass('font-black');
    expect(within(screen.getByRole('table', { hidden: true })).getByText('Reklamebeskyttet – ring ikke')).toBeInTheDocument();
    expect(lookups()).toHaveLength(1);
  });

  it('leaves calling open, with a warning, when the register does not know', async () => {
    db.leads = [lead];
    invoke.mockImplementation(async (name: string) => (name === 'cvr-search' ? { results: [{ ...company, advertising_protected: null }] } : {}));
    open(<LeadsPage />, 'crm/leads');
    fireEvent.click((await screen.findAllByText('TEST Lead'))[0]);
    expect(await screen.findByText('Reklamebeskyttelse ikke tjekket')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ring/ }).closest('a')).not.toHaveAttribute('aria-disabled');
  });
});

describe('New customer on an invoice', () => {
  it('fills in the customer and sets the VAT country, without showing owners', async () => {
    open(<InvoicesPage />, 'finance/invoices?create=true');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /ny kunde|opret kunde/i }));
    const country = within(dialog).getByPlaceholderText('DK');
    fireEvent.change(country, { target: { value: 'SE' } });
    fireEvent.change(lookupInput(dialog), { target: { value: 'DK12345678' } });
    await waitFor(() => expect(within(dialog).getByDisplayValue('Eksempel Firma ApS')).toBeInTheDocument());
    expect(within(dialog).getAllByDisplayValue('DK12345678').length).toBe(2);
    expect(country).toHaveValue('DK');
    expect(within(dialog).queryByText('Anna Ejer')).not.toBeInTheDocument();
    expect(db.inserts).toHaveLength(0);
  });
});

describe('CVR helpers', () => {
  it.each([
    ['DK 12 34 56 78', 'SE', '12345678'],
    ['12345678', 'Danmark', '12345678'],
    ['12345678', null, '12345678'],
    ['12345678', 'FI', null],
    ['FI12345678', 'DK', null],
    ['', 'DK', null],
  ])('reads %s in %s as %s', (vat, country, expected) => {
    expect(danishCvr(vat, country)).toBe(expected);
  });

  it('accepts Danish and foreign numbers, but not fragments', () => {
    expect(['', 'DK12345678', '12 34 56 78', 'SE556677889901'].every(isValidVat)).toBe(true);
    expect(['123', 'DK123', '123456789'].some(isValidVat)).toBe(false);
  });
});

describe('Leads without an email', () => {
  const lead = { id: 'lead-1', name: 'Bo Hansen', company_name: 'Firma ApS', phone: '+4586123456', status: 'new', record_type: 'lead', created_at: '2026-12-01T10:00:00Z' };

  async function openLead(email: string) {
    db.leads = [{ ...lead, email }];
    const view = open(<LeadsPage />, 'crm/leads');
    fireEvent.click((await screen.findAllByText('Bo Hansen'))[0]);
    return { ...view, panel: await screen.findByRole('dialog') };
  }

  it.each(['', '  ', 'noemail-1a2b3c4d@placeholder.local', 'firma@ukendt.dk'])('turns off every mail action for "%s", says why, and leaves phone actions alone', async (email) => {
    const { panel } = await openLead(email);
    expect(document.querySelectorAll('a[href^="mailto:"]')).toHaveLength(0);
    expect(within(panel).getByRole('button', { name: /Skriv mail/ })).toBeDisabled();
    expect(within(panel).getByText('Ingen email')).toBeInTheDocument();
    expect(within(panel).getByText(/Leadet har ingen email/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /AI.*mail/i })).toBeDisabled();
    expect(document.querySelectorAll('a[href="tel:+4586123456"]').length).toBeGreaterThan(0);
  });

  it('keeps the mail actions for a lead with an email', async () => {
    const { panel } = await openLead('bo@firma.dk');
    expect(document.querySelectorAll('a[href="mailto:bo@firma.dk"]').length).toBeGreaterThan(1);
    expect(within(panel).getByRole('button', { name: /AI.*mail/i })).toBeEnabled();
    expect(within(panel).queryByText('Ingen email')).not.toBeInTheDocument();
  });
});
