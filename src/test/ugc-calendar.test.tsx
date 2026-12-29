import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UgcCalendarPage from '@/pages/app/marketing/UgcCalendarPage';
import { fromCopenhagenInput, toCopenhagenInput } from '@/lib/copenhagenTime';
import { I18nProvider } from '@/lib/i18n';

const { rpc, state } = vi.hoisted(() => ({
  rpc: vi.fn(async (..._args: unknown[]) => ({ error: null as null | { message: string } })),
  state: { role: 'owner', items: [] as unknown[], presenters: [] as unknown[], jobs: [] as unknown[] },
}));

vi.mock('@/lib/functions', () => ({ AppError: class extends Error {}, invokeFunction: vi.fn(async () => ({ topic: 'Bad', script: 'Hej fra murerne.', model: 'x:free' })) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ roles: [{ role: state.role }] }) }));
vi.mock('@/integrations/supabase/client', () => {
  const query = (result: () => unknown) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'neq', 'gte', 'is']) q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown) => resolve({ data: result(), error: null });
    q.maybeSingle = async () => ({ data: result(), error: null });
    q.order = async () => ({ data: result(), error: null });
    return q;
  };
  const data = (table: string) => (table === 'ugc_plans' ? null : table === 'ugc_items' ? state.items : table === 'ugc_presenters' ? state.presenters : table === 'ugc_render_jobs' ? state.jobs : []);
  const storage = { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://files.test/x' } }) }) };
  return { supabase: { rpc, storage, from: (table: string) => query(() => data(table)) } };
});

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <I18nProvider locale="da"><UgcCalendarPage /></I18nProvider>
  </QueryClientProvider>,
);

beforeEach(() => {
  rpc.mockClear();
  state.role = 'owner';
  state.items = [];
  state.presenters = [];
  state.jobs = [];
});

describe('video calendar', () => {
  it('saves the dial value and says what still needs setting up', async () => {
    renderPage();
    expect(await screen.findByText(/først, når videomotor og Instagram er sat op/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Flere videoer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gem plan' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('ugc_save_plan', expect.objectContaining({ p_version: 0, p_videos_per_week: 4 })));
  });

  it('lets an employee read the plan but not change or approve', async () => {
    state.role = 'employee';
    state.items = [{ id: 'i1', scheduled_for: '2027-01-04T10:00:00Z', topic: 'Tag', script: 'Hej', status: 'scripted', version: 2 }];
    renderPage();
    expect(await screen.findByText('Manuskript klar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gem plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Godkend' })).not.toBeInTheDocument();
  });

  it('puts an AI draft in the editor without saving it', async () => {
    state.items = [{ id: 'i1', scheduled_for: '2027-01-04T10:00:00Z', topic: '', script: '', status: 'planned', version: 1 }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Redigér' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skriv udkast med AI' }));
    expect(await screen.findByDisplayValue('Hej fra murerne.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('ugc_update_item', expect.anything());
  });

  it('cannot approve a text while it is being edited', async () => {
    state.items = [{ id: 'i1', scheduled_for: '2027-01-04T10:00:00Z', topic: 'Tag', script: 'Hej', status: 'scripted', version: 2 }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Redigér' }));
    expect(screen.queryByRole('button', { name: 'Godkend' })).not.toBeInTheDocument();
  });

  it('registers no face without consent', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: 'Tilføj mit ansigt' })).toBeDisabled();
  });

  it('releases a finished video for posting', async () => {
    state.items = [{ id: 'i1', scheduled_for: '2027-01-04T10:00:00Z', topic: 'Tag', script: 'Hej', status: 'approved', version: 2, voice_path: null }];
    state.jobs = [{ id: 'j1', item_id: 'i1', item_version: 2, status: 'done', output_path: 'c/videos/j1.mp4', error: null }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Godkend video og planlæg' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('ugc_approve_video', { p_job: 'j1', p_caption: 'Tag' }));
  });

  it('keeps Danish wall time through summer and winter time', () => {
    expect(fromCopenhagenInput('2027-01-15T11:00')).toBe('2027-01-15T10:00:00.000Z');
    expect(fromCopenhagenInput('2027-07-15T11:00')).toBe('2027-07-15T09:00:00.000Z');
    expect(toCopenhagenInput('2027-07-15T09:00:00.000Z')).toBe('2027-07-15T11:00');
  });
});
