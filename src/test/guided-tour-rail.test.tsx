/** The onboarding tour reaches anchors behind "More modules" (Leads, Assistant). */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { full_name: 'Test Bruger', email: 't@example.invalid', company_id: 'c1' }, logout: async () => {} }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/api/useModuleAccess', async (orig) => ({
  ...(await orig<typeof import('@/hooks/api/useModuleAccess')>()),
  useMyBlockedModules: () => new Set<string>(),
}));

import { GuidedTour } from '@/components/onboarding/GuidedTour';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceRail } from '@/components/workspace/WorkspaceRail';
import { requestTourAnchor } from '@/lib/coreNav';
import { I18nProvider } from '@/lib/i18n';

function show(ui: JSX.Element) {
  return render(
    <MemoryRouter initialEntries={['/en/app/dashboard']}>
      <I18nProvider locale="en">
        <TooltipProvider>
          <Routes><Route path="/:locale/app/*" element={ui} /></Routes>
        </TooltipProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

const anchor = (name: string) => document.querySelector(`[data-tour="${name}"]`);
const disclosure = () => document.querySelector<HTMLButtonElement>('button[aria-controls][aria-expanded]')!;

beforeEach(() => localStorage.clear());

describe('tour anchors behind "More modules"', () => {
  it('the rail opens the disclosure when the tour asks for an anchor inside it', () => {
    show(<WorkspaceRail onOpenPalette={() => {}} />);
    expect(disclosure()).toHaveAttribute('aria-expanded', 'false');
    expect(anchor('leads')).toBeNull();
    expect(anchor('pa')).toBeNull();

    act(() => requestTourAnchor('leads'));
    expect(disclosure()).toHaveAttribute('aria-expanded', 'true');
    expect(anchor('leads')).not.toBeNull();
    expect(anchor('pa')).not.toBeNull();
  });

  it('a core anchor or an unknown one leaves it closed', () => {
    show(<WorkspaceRail onOpenPalette={() => {}} />);
    act(() => requestTourAnchor('dashboard'));
    act(() => requestTourAnchor('nothing-here'));
    expect(disclosure()).toHaveAttribute('aria-expanded', 'false');
    expect(anchor('dashboard')).not.toBeNull();
  });

  it('the tour highlights Leads and the Assistant with the disclosure closed', async () => {
    show(<><WorkspaceRail onOpenPalette={() => {}} /><GuidedTour /></>);
    expect(disclosure()).toHaveAttribute('aria-expanded', 'false');
    // The tour starts after 2 s.
    await screen.findByText('Your Dashboard', {}, { timeout: 3000 });
    await waitFor(() => expect(anchor('dashboard')).toHaveClass('ring-2'));

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText('Leads & CRM')).toBeInTheDocument();
    await waitFor(() => expect(anchor('leads')).toHaveClass('ring-2'));
    expect(anchor('dashboard')).not.toHaveClass('ring-2');

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText('AI Assistant')).toBeInTheDocument();
    await waitFor(() => expect(anchor('pa')).toHaveClass('ring-2'));
  }, 10_000);
});
