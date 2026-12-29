import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// QA RC-015: a customer could not remove an old search (lead-gen-api had
// DELETE /sessions/:id but the page never offered it).
const h = vi.hoisted(() => ({
  del: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  sessions: [] as Array<Record<string, unknown>>,
}));

// jsdom has no ResizeObserver; Radix Slider needs one.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

vi.mock('sonner', () => ({ toast: h.toast }));
const idle = { mutate: vi.fn(), isPending: false };
vi.mock('@/hooks/api/useLeadGen', () => ({
  useLeadGenSessions: () => ({ data: h.sessions, isLoading: false }),
  useLeadGenSession: () => ({ data: undefined, isLoading: false }),
  useSavedSearches: () => ({ data: [], isLoading: false }),
  useCreateSession: () => idle,
  useCancelSession: () => idle,
  useDeleteSession: () => ({ mutate: h.del, isPending: false }),
  useImportResults: () => idle,
  useSaveSearch: () => idle,
  useDeleteSavedSearch: () => idle,
  useStartCvrLookup: () => idle,
  cvrLookupNeeded: () => false,
  leadCvr: () => null,
}));
vi.mock('@/hooks/api/useLeads', () => ({
  useLeadFolders: () => ({ data: [] }),
  useCreateLeadFolder: () => idle,
}));

vi.mock('@/hooks/api/useGrowthPlan', () => ({ useGrowthMissions: () => ({ data: [] }) }));
vi.mock('@/hooks/api/useSalesEngine', () => ({ useQualifyLeads: () => idle }));

import { I18nProvider } from '@/lib/i18n';
import LeadGenerationPage from '@/pages/app/crm/LeadGenerationPage';

function show() {
  window.history.pushState({}, '', '/da/app/crm/lead-generation');
  return render(
    <MemoryRouter initialEntries={['/da/app/crm/lead-generation']}>
      <I18nProvider locale="da"><LeadGenerationPage /></I18nProvider>
    </MemoryRouter>,
  );
}

async function openHistory() {
  fireEvent.click(screen.getByRole('button', { name: /Søgehistorik/ }));
  return screen.findByText('VVS');
}

beforeEach(() => {
  vi.clearAllMocks();
  h.sessions = [
    { id: 's-done', query: 'VVS', created_at: '2026-12-01T10:00:00Z', results_count: 53, status: 'done' },
    { id: 's-run', query: 'Tømrer', created_at: '2026-12-02T10:00:00Z', results_count: 0, status: 'running' },
  ];
});

describe('Lead Generation search history', () => {
  it('shows translated statuses and deletes a finished search only after confirming', async () => {
    show();
    await openHistory();
    expect(screen.getByText('Færdig')).toBeInTheDocument();
    expect(screen.getByText('Kører')).toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: 'Slet søgning' });
    expect(buttons).toHaveLength(2);
    expect(buttons[1]).toBeDisabled(); // a running search cannot be deleted

    fireEvent.click(buttons[0]);
    expect(await screen.findByText('Slet søgningen?')).toBeInTheDocument();
    expect(h.del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Slet' }));
    await waitFor(() => expect(h.del).toHaveBeenCalledTimes(1));
    expect(h.del.mock.calls[0][0]).toBe('s-done');

    h.del.mock.calls[0][1].onSuccess();
    expect(h.toast.success).toHaveBeenCalledWith('Søgningen er slettet');
  });

  it('cancel keeps the search', async () => {
    show();
    await openHistory();
    fireEvent.click(screen.getAllByRole('button', { name: 'Slet søgning' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Annuller' }));
    await waitFor(() => expect(screen.queryByText('Slet søgningen?')).not.toBeInTheDocument());
    expect(h.del).not.toHaveBeenCalled();
  });

  it('explains in Danish why a search with imported leads cannot be deleted', async () => {
    show();
    await openHistory();
    fireEvent.click(screen.getAllByRole('button', { name: 'Slet søgning' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Slet' }));
    await waitFor(() => expect(h.del).toHaveBeenCalled());
    h.del.mock.calls[0][1].onError(new Error('This search has imported leads and cannot be deleted'));
    expect(h.toast.error).toHaveBeenCalledWith('Søgningen kan ikke slettes, fordi der er importeret leads fra den.');
  });
});
