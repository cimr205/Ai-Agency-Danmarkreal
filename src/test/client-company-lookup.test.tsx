import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { vat_number?: string };

/** In-memory customers table with the filters useFinance relies on. */
const db = vi.hoisted(() => ({ rows: [] as Row[], filters: [] as Array<[string, unknown]>, inserts: 0 }));
const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/functions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/functions')>()),
  invokeFunction: (...args: unknown[]) => invoke(...args),
}));
vi.mock('@/integrations/supabase/client', () => {
  const from = (table: string) => {
    if (table === 'profiles') {
      const profile = { select: () => profile, eq: () => profile, single: async () => ({ data: { company_id: 'company-a' } }) };
      return profile;
    }
    let rows = db.rows;
    let inserted: Row | null = null;
    const query = {
      select: () => query,
      order: () => query,
      eq: (column: string, value: unknown) => {
        db.filters.push([column, value]);
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      ilike: (column: string, pattern: string) => {
        const re = new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i');
        rows = rows.filter((row) => re.test(String(row[column] ?? '')));
        return query;
      },
      insert: (row: Row) => {
        db.inserts += 1;
        inserted = { ...row, id: `id-${db.rows.length + 1}`, created_at: '2026-11-29T00:00:00Z' };
        db.rows = [...db.rows, inserted];
        return query;
      },
      single: async () => ({ data: inserted, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    return query;
  };
  return { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) }, from } };
});

import { I18nProvider } from '@/lib/i18n';
import { CvrLookupField } from '@/components/shared/CvrLookupField';
import ClientsListPage from '@/pages/app/clients/ClientsListPage';
import { mergeAutofill, normalizeVat, parseCompanyQuery, toClientFields, type ClientFormValues } from '@/lib/companyLookup';

const alpha = {
  name: 'Eksempel Firma ApS', cvr: '12345678', address: 'Eksempelvej 12', zipcode: '8900', city: 'Randers',
  phone: '12345678', email: 'kontakt@eksempel.dk', status: 'ACTIVE',
};
const beta = {
  name: 'Eksempel Holding ApS', cvr: '87654321', address: 'Havnegade 1', zipcode: '8000', city: 'Aarhus',
  phone: null, email: null, status: 'ACTIVE',
};

/** Searches return hits without contact details, like the real service. */
function answer(term: string) {
  const exact = [alpha, beta].find((company) => company.cvr === term);
  if (exact) return { results: [exact] };
  if (/^\d{8}$/.test(term)) return { results: [] };
  return { results: [alpha, beta].map((company) => ({ ...company, phone: null, email: null })) };
}

function renderPage() {
  window.history.pushState({}, '', '/da/app/clients');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/da/app/clients']}>
        <I18nProvider locale="da">
          <Routes><Route path="/:locale/app/clients" element={<ClientsListPage />} /></Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDialog() {
  const view = renderPage();
  const [button] = await screen.findAllByRole('button', { name: 'Tilføj klient' });
  fireEvent.click(button);
  await screen.findByRole('dialog');
  return view;
}

const lookup = () => screen.getByRole('combobox');
const type = (value: string) => fireEvent.change(lookup(), { target: { value } });
const field = (name: string) => document.querySelector<HTMLInputElement>(`#client-${name}`)!;
const save = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tilføj klient' }));
const searched = () => invoke.mock.calls.map(([, options]) => options.body.search);
const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  db.rows = [];
  db.filters = [];
  db.inserts = 0;
  vi.clearAllMocks();
  invoke.mockImplementation(async (_name: string, options: { body: { search: string } }) => answer(options.body.search));
});

describe('Add client: CVR number', () => {
  it.each(['12345678', 'DK12345678', 'dk 12 34 56 78'])('%s fills every field without a click and saves nothing', async (input) => {
    await openDialog();
    type(input);
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Firma ApS'));
    expect(field('email')).toHaveValue('kontakt@eksempel.dk');
    expect(field('phone')).toHaveValue('+45 12 34 56 78');
    expect(field('address')).toHaveValue('Eksempelvej 12, 8900 Randers');
    expect(field('vat')).toHaveValue('DK12345678');
    expect(screen.getByText('Virksomhedsoplysninger fundet')).toBeInTheDocument();
    expect(searched()).toEqual(['12345678']);
    await pause(50);
    expect(db.inserts).toBe(0);
  });

  it('leaves missing email and phone empty', async () => {
    await openDialog();
    type('87654321');
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Holding ApS'));
    expect(field('email')).toHaveValue('');
    expect(field('phone')).toHaveValue('');
  });

  it('explains invalid and unknown numbers, and only looks up the unknown one', async () => {
    await openDialog();
    type('123456789');
    expect(await screen.findByText('Et CVR-nummer skal have 8 cifre.')).toBeInTheDocument();
    await pause(450);
    expect(invoke).not.toHaveBeenCalled();
    type('99999999');
    expect(await screen.findByText(/Ingen virksomhed fundet/)).toBeInTheDocument();
    expect(field('name')).toHaveValue('');
  });
});

describe('Add client: name search', () => {
  it('waits for three characters, and sends one search for fast typing', async () => {
    await openDialog();
    type('Ek');
    await pause(450);
    expect(invoke).not.toHaveBeenCalled();
    for (const value of ['Eks', 'Ekse', 'Eksem', 'Eksempel']) type(value);
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    expect(searched()).toEqual(['Eksempel']);
  });

  it('shows name, CVR, city and status, never auto-selects, and fills in on click', async () => {
    await openDialog();
    type('Eksempel Firma ApS');
    const [first] = await screen.findAllByRole('option');
    expect(first).toHaveTextContent('Eksempel Firma ApS');
    expect(first).toHaveTextContent('CVR: 12345678 · Randers');
    expect(first).toHaveTextContent('Aktiv');
    fireEvent.keyDown(lookup(), { key: 'Enter' });
    await pause(50);
    expect(field('name')).toHaveValue('');

    fireEvent.click(first);
    await waitFor(() => expect(field('email')).toHaveValue('kontakt@eksempel.dk'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('says so in the list when the source does not cover every company', async () => {
    invoke.mockResolvedValue({ results: [beta], partial: true });
    await openDialog();
    type('Eksempel');
    await screen.findByRole('option');
    expect(screen.getByText(/Listen dækker ikke alle virksomheder/)).toBeInTheDocument();
  });

  it('supports the keyboard, and Escape closes the list but not the dialog', async () => {
    await openDialog();
    type('Eksempel');
    await screen.findAllByRole('option');
    fireEvent.keyDown(lookup(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(lookup(), { key: 'ArrowDown' });
    fireEvent.keyDown(lookup(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(lookup(), { key: 'Enter' });
    await waitFor(() => expect(field('vat')).toHaveValue('DK87654321'));
  });

  it('ignores a slow answer to an older search', async () => {
    let finishOld: (value: unknown) => void = () => {};
    invoke.mockImplementation((_name: string, options: { body: { search: string } }) =>
      options.body.search === 'Gammel'
        ? new Promise((resolve) => { finishOld = resolve; })
        : Promise.resolve({ results: [beta] }));
    await openDialog();
    type('Gammel');
    await waitFor(() => expect(searched()).toContain('Gammel'));
    type('Eksempel');
    await screen.findByText('Eksempel Holding ApS');
    await act(async () => finishOld({ results: [{ ...alpha, name: 'Gammel ApS' }] }));
    expect(screen.queryByText('Gammel ApS')).not.toBeInTheDocument();
    expect(screen.getByText('Eksempel Holding ApS')).toBeInTheDocument();
  });

  it('ignores a picked company when the text changes before its details arrive', async () => {
    let finishPick: (value: unknown) => void = () => {};
    invoke.mockImplementation((_name: string, options: { body: { search: string } }) =>
      options.body.search === '12345678'
        ? new Promise((resolve) => { finishPick = resolve; })
        : Promise.resolve(answer(options.body.search)));
    await openDialog();
    type('Eksempel');
    fireEvent.click((await screen.findAllByRole('option'))[0]);
    await waitFor(() => expect(searched()).toContain('12345678'));
    type('87654321');
    await waitFor(() => expect(field('vat')).toHaveValue('DK87654321'));
    await act(async () => finishPick({ results: [alpha] }));
    expect(field('vat')).toHaveValue('DK87654321');
  });
});

describe('Add client: form safety', () => {
  it('keeps manual text until the user asks for the registered values', async () => {
    await openDialog();
    fireEvent.change(field('email'), { target: { value: 'min@mail.dk' } });
    type('12345678');
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Firma ApS'));
    expect(field('email')).toHaveValue('min@mail.dk');
    fireEvent.click(screen.getByRole('button', { name: 'Brug registrerede oplysninger' }));
    expect(field('email')).toHaveValue('kontakt@eksempel.dk');
  });

  it('allows manual creation when the lookup fails, and the client survives a reload', async () => {
    invoke.mockRejectedValue(new Error('down'));
    const view = await openDialog();
    type('12345678');
    expect(await screen.findByText(/Opslaget er ikke tilgængeligt/)).toBeInTheDocument();
    fireEvent.change(field('name'), { target: { value: 'Manuel ApS' } });
    fireEvent.change(field('email'), { target: { value: 'manuel@eksempel.dk' } });
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    view.unmount();
    renderPage();
    expect(await screen.findByText('Manuel ApS')).toBeInTheDocument();
  });

  it('saves the filled-in client with all its details', async () => {
    await openDialog();
    type('12345678');
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Firma ApS'));
    save();
    await waitFor(() => expect(db.rows).toHaveLength(1));
    expect(db.rows[0]).toMatchObject({
      company_id: 'company-a', record_type: 'customer', name: 'Eksempel Firma ApS', email: 'kontakt@eksempel.dk',
      phone: '+45 12 34 56 78', address: 'Eksempelvej 12, 8900 Randers', vat_number: 'DK12345678',
    });
  });

  it('stops a duplicate in the same company, whatever format it was saved in', async () => {
    db.rows = [{ id: 'old', company_id: 'company-a', record_type: 'customer', name: 'Findes ApS', email: 'a@b.dk', vat_number: 'DK 12 34 56 78', created_at: '2026-01-01' }];
    await openDialog();
    type('12345678');
    expect(await screen.findByRole('alert')).toHaveTextContent('Findes ApS er allerede oprettet');
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Findes ApS')));
    expect(db.inserts).toBe(0);
  });

  it('scopes the duplicate check to the company, so another tenant does not block it', async () => {
    db.rows = [{ id: 'other', company_id: 'company-b', record_type: 'customer', name: 'Anden', email: 'x@y.dk', vat_number: '12345678', created_at: '2026-01-01' }];
    await openDialog();
    type('12345678');
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Firma ApS'));
    save();
    await waitFor(() => expect(db.inserts).toBe(1));
    expect(db.filters).toContainEqual(['company_id', 'company-a']);
  });
});

describe('Add client: owners and management', () => {
  const people = {
    owners: [
      { name: 'Holding ApS', role: 'Ejer', share: '50-66,66%', share_is_minimum: false },
      { name: 'Anna Ejer', role: 'Reel ejer', share: '15%', share_is_minimum: true },
    ],
    management: [{ name: 'Bo Direktør', role: 'Direktør' }],
    signature_rule: 'Selskabet tegnes af direktøren',
  };
  const section = () => screen.queryByRole('region', { name: 'Ejere og ledelse' });
  const answerWithPeople = () => invoke.mockImplementation(async (_name: string, options: { body: { search: string } }) => (
    options.body.search === alpha.cvr ? { results: [{ ...alpha, people }] } : answer(options.body.search)
  ));

  it('shows them as registered, and never saves them', async () => {
    answerWithPeople();
    await openDialog();
    type('12345678');
    await waitFor(() => expect(section()).toBeInTheDocument());
    expect(section()).toHaveTextContent('Holding ApSEjer · 50-66,66%');
    expect(section()).toHaveTextContent('Anna EjerReel ejer · mindst 15%');
    expect(section()).toHaveTextContent('Bo DirektørDirektør');
    expect(section()).toHaveTextContent('Selskabet tegnes af direktøren');
    save();
    await waitFor(() => expect(db.inserts).toBe(1));
    expect(JSON.stringify(db.rows)).not.toMatch(/Holding ApS|Anna Ejer|Bo Direktør|tegnes/);
  });

  it('shows them after picking a name, and removes them when the search changes', async () => {
    answerWithPeople();
    await openDialog();
    type('Eksempel');
    fireEvent.click(await screen.findByRole('option', { name: /Eksempel Firma/ }));
    await waitFor(() => expect(section()).toBeInTheDocument());
    type('87654321');
    expect(section()).not.toBeInTheDocument();
    await waitFor(() => expect(field('name')).toHaveValue('Eksempel Holding ApS'));
    expect(section()).not.toBeInTheDocument();
  });
});

describe('CvrLookupField', () => {
  it('hides owners and management unless the page asks for them', async () => {
    invoke.mockResolvedValue({ results: [{ ...alpha, people: { owners: [], management: [{ name: 'Bo Direktør', role: null }], signature_rule: null } }] });
    const onResult = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CvrLookupField onResult={onResult} />
      </QueryClientProvider>,
    );
    type('12345678');
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Bo Direktør')).not.toBeInTheDocument();
  });
});

describe('lookup helpers', () => {
  it('clears the previous company’s details when another company is picked', () => {
    const empty: ClientFormValues = { name: '', email: '', phone: '', address: '', vat_number: '' };
    const first = mergeAutofill(empty, {}, toClientFields(alpha));
    const second = mergeAutofill(first.values, first.autofilled, toClientFields(beta));
    expect(second.values).toMatchObject({ name: 'Eksempel Holding ApS', email: '', phone: '', vat_number: 'DK87654321' });
  });

  it('never overwrites manual text with an empty value', () => {
    const manual: ClientFormValues = { name: '', email: 'min@mail.dk', phone: '', address: '', vat_number: '' };
    expect(mergeAutofill(manual, {}, toClientFields(beta), true).values.email).toBe('min@mail.dk');
  });

  it('tells numbers, names and unfinished input apart', () => {
    expect(parseCompanyQuery('DK 1234 5678')).toEqual({ kind: 'cvr', term: '12345678' });
    expect(parseCompanyQuery('1234')).toEqual({ kind: 'incomplete' });
    expect(parseCompanyQuery('7-Eleven')).toEqual({ kind: 'name', term: '7-Eleven' });
    expect(normalizeVat('DK 12 34 56 78')).toBe(normalizeVat('12345678'));
    expect(normalizeVat('SE556677889901')).toBe('SE556677889901');
  });
});
