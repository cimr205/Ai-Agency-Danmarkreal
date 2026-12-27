import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  importMutate: vi.fn(), qualifyMutate: vi.fn(), qualifyAsync: vi.fn(), consent: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  journeys: [] as Array<Record<string, unknown>>,
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
// Radix Select uses pointer capture and scrolling, which jsdom lacks.
Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => {}, releasePointerCapture: () => {}, scrollIntoView: () => {} });
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const idle = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const none = { data: undefined, isLoading: false };
const result = (id: string) => ({ id, company_name: `Firma ${id}`, imported: false, metadata: {} });

vi.mock('@/hooks/api/useLeadGen', async (orig) => ({
  ...(await orig<typeof import('@/hooks/api/useLeadGen')>()),
  useLeadGenSessions: () => ({ data: [{ id: 's1', query: 'VVS', created_at: '2026-12-01T10:00:00Z', results_count: 3, status: 'done' }], isLoading: false }),
  useLeadGenSession: () => ({ data: { session: { id: 's1', status: 'done', query: 'VVS' }, results: ['r1', 'r2', 'r3'].map(result) }, isLoading: false }),
  useSavedSearches: () => ({ data: [], isLoading: false }),
  useCreateSession: () => idle, useCancelSession: () => idle, useDeleteSession: () => idle, useSaveSearch: () => idle,
  useDeleteSavedSearch: () => idle, useStartCvrLookup: () => idle,
  useImportResults: () => ({ mutate: h.importMutate, isPending: false }),
}));
vi.mock('@/hooks/api/useLeads', () => ({ useLeadFolders: () => ({ data: [] }), useCreateLeadFolder: () => idle }));
vi.mock('@/hooks/api/useGrowthPlan', () => ({
  useGrowthMissions: () => ({ data: [{ id: 'm1', title: 'Find 20 leads', status: 'active' }, { id: 'm2', title: 'Stoppet mål', status: 'stopped' }] }),
}));
vi.mock('@/hooks/api/useSalesEngine', () => ({
  useQualifyLeads: () => ({ mutate: h.qualifyMutate, mutateAsync: h.qualifyAsync, isPending: false }),
  useRecordConsent: () => ({ mutateAsync: h.consent, isPending: false }),
  useSalesJourneys: () => ({ data: h.journeys, isLoading: false }),
  useControlRoomRequests: () => ({ data: [], isLoading: false }),
  useJourneySteps: () => none, useMeetings: () => ({ data: [], isLoading: false }), useBookingSettings: () => none, useAutopilotSettings: () => none,
  useStrategies: () => none, useMerchantAccount: () => none, useDecideRequest: () => idle, useCompleteMeeting: () => idle, useCancelMeeting: () => idle,
  useSaveBookingSettings: () => idle, useSetAutopilot: () => idle, useRollbackStrategy: () => idle, useConnectStripe: () => idle, useDisconnectStripe: () => idle,
}));

import { I18nProvider } from '@/lib/i18n';
import LeadGenerationPage from '@/pages/app/crm/LeadGenerationPage';
import SalesEnginePage from '@/pages/app/workspace/SalesEnginePage';

const show = (page: React.ReactNode) => {
  window.history.pushState({}, '', '/da/app');
  return render(<MemoryRouter initialEntries={['/da/app']}><I18nProvider locale="da">{page}</I18nProvider></MemoryRouter>);
};
const choose = async (trigger: HTMLElement, option: string) => {
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
};
const journey = (id: string, stage: string, email: string | null, record_type = 'lead') => ({
  id: `j-${id}`, customer_id: id, stage, blocked_reason: null, next_action: null, next_action_at: '2026-12-01T10:00:00Z',
  customers: { name: `Firma ${id}`, email, record_type },
});

beforeEach(() => vi.clearAllMocks());

describe('lead search import to a growth goal', () => {
  async function importWith(goal: string | null) {
    show(<LeadGenerationPage />);
    fireEvent.click(screen.getByRole('button', { name: /Søgehistorik/ }));
    fireEvent.click(within((await screen.findByText('VVS')).closest('tr')!).getAllByRole('button')[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Importér alle/ }));
    const select = await screen.findByLabelText('Mål i vækstmotoren (valgfrit)');
    if (goal) await choose(select, goal);
    fireEvent.click(screen.getByRole('button', { name: 'Importér' }));
    h.importMutate.mock.calls[0][1].onSuccess({ imported_count: 1, failed: ['r2'], duplicates: ['r3'] });
  }
  it('adds only the leads that were really imported', async () => {
    await importWith('Find 20 leads');
    expect(h.qualifyMutate.mock.calls[0][0]).toEqual({ customerIds: ['r1'], missionId: 'm1' });
  });
  it('leaves the leads unapproved when no goal is chosen', async () => {
    await importWith(null);
    expect(h.importMutate).toHaveBeenCalledTimes(1);
    expect(h.qualifyMutate).not.toHaveBeenCalled();
  });
});

describe('sales engine customers', () => {
  const openCustomers = () => {
    show(<SalesEnginePage />);
    const tab = screen.getByRole('tab', { name: /Kunder/ });
    fireEvent.mouseDown(tab); fireEvent.click(tab);
  };
  it('approves only found leads, not customers or leads already further on', async () => {
    h.journeys = [journey('a', 'discovered', 'a@x.dk'), journey('b', 'discovered', null), journey('c', 'responded', 'c@x.dk'), journey('d', 'discovered', 'd@x.dk', 'customer')];
    h.qualifyAsync.mockResolvedValue({ qualified: 2 });
    openCustomers();
    fireEvent.click(await screen.findByRole('button', { name: 'Godkend alle 2' }));
    await waitFor(() => expect(h.qualifyAsync).toHaveBeenCalledWith({ customerIds: ['a', 'b'], missionId: undefined }));
  });
  it('needs a source and a description before a consent can be saved', async () => {
    h.journeys = [journey('a', 'qualified', 'a@x.dk'), journey('b', 'qualified', null)];
    h.consent.mockResolvedValue(undefined);
    openCustomers();
    expect(await screen.findByText(/Tilføj en e-mailadresse/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Registrér samtykke' })); // only the lead with an address has it
    const save = await screen.findByRole('button', { name: 'Gem samtykke' });
    fireEvent.change(screen.getByLabelText('Hvad sagde personen ja til?'), { target: { value: 'Ville gerne have tilbud på mail' } });
    expect(save).toBeDisabled();
    await choose(screen.getByLabelText('Hvordan blev det givet?'), 'I telefonen');
    fireEvent.click(save);
    await waitFor(() => expect(h.consent).toHaveBeenCalledTimes(1));
    const sent = h.consent.mock.calls[0][0];
    expect(sent).toMatchObject({ customerId: 'a', how: 'phone', statement: 'Ville gerne have tilbud på mail' });
    expect(new Date(sent.obtainedAt).getTime()).toBeLessThanOrEqual(Date.now());
  });
});
