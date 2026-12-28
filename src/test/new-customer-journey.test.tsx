/** New customer journey: access check, sign-up, onboarding and settings (simulated backend). */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  user: { user_id: 'u1', company_id: 'c1' as string | null, full_name: 'Test Bruger', email: 't@example.invalid' },
  roles: [{ role: 'company_admin' }] as Array<{ role: string }>,
  gateCalls: 0,
  gate: null as null | Record<string, unknown>,
  signup: vi.fn(async () => ({ needsEmailConfirmation: true })),
  isAuthenticated: true,
  invoke: vi.fn(),
  toast: vi.fn(),
  resend: vi.fn(async () => {}),
}));
const makeAuth = vi.hoisted(() => () => ({
  user: h.isAuthenticated ? h.user : null, profile: h.user, roles: h.roles, isAuthenticated: h.isAuthenticated,
  isLoading: false, isAdmin: h.roles.some((r) => r.role === 'company_admin'), signup: h.signup, resendConfirmation: h.resend,
  loginWithGoogle: async () => {}, refreshProfile: async () => {},
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: makeAuth }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: makeAuth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: h.toast }), toast: h.toast }));
vi.mock('@/components/settings/AccountingConnections', () => ({ AccountingConnections: () => null }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock('@/lib/productEvents', () => ({ logProductEvent: vi.fn(), logFirstValueActionOnce: vi.fn() }));
vi.mock('@/lib/functions', async (orig) => ({
  ...(await orig<typeof import('@/lib/functions')>()),
  invokeFunction: (...a: unknown[]) => h.invoke(...a),
}));
vi.mock('@/integrations/supabase/client', () => {
  const from = () => {
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q,
      single: async () => { h.gateCalls += 1; return h.gate ? { data: h.gate, error: null } : { data: null, error: { message: 'network' } }; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(ok),
    };
    return q;
  };
  return { supabase: { from, rpc: vi.fn(async () => ({ data: null, error: null })), auth: { getSession: async () => ({ data: { session: null } }) } } };
});

import { ProtectedRoute } from '@/components/ProtectedRoute';
import { OnboardingChecklist } from '@/components/onboarding/OnboardingChecklist';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import CompanySettingsPage from '@/pages/app/settings/CompanySettings';
import { pathToModule } from '@/hooks/api/useModuleAccess';
import { I18nProvider } from '@/lib/i18n';
import SignupPage from '@/pages/auth/Signup';

// jsdom has no ResizeObserver, which the Radix checkbox needs.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

function show(element: JSX.Element, path = '/da/app/dashboard') {
  window.history.pushState({}, '', path);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="da">
          <Routes>
            <Route path="/:locale/app/subscription" element={<p>BETALINGSSIDE</p>} />
            <Route path="/:locale/*" element={element} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.user.company_id = 'c1';
  h.roles = [{ role: 'company_admin' }];
  h.gateCalls = 0;
  h.gate = null;
  h.isAuthenticated = true;
  h.invoke.mockResolvedValue({});
});

describe('access check', () => {
  it('control: lets a paying company in', async () => {
    h.gate = { disabled: false, subscription_status: 'active', trial_ends_at: null };
    show(<ProtectedRoute><p>APP</p></ProtectedRoute>);
    expect(await screen.findByText('APP')).toBeInTheDocument();
  });

  it('control: sends a company without access to the payment page', async () => {
    h.gate = { disabled: false, subscription_status: 'canceled', trial_ends_at: null };
    show(<ProtectedRoute><p>APP</p></ProtectedRoute>);
    expect(await screen.findByText('BETALINGSSIDE')).toBeInTheDocument();
  });

  it('shows an error instead of the payment page when the check fails, and can retry', async () => {
    show(<ProtectedRoute><p>APP</p></ProtectedRoute>);
    await waitFor(() => expect(h.gateCalls).toBe(4), { timeout: 6000 });
    await act(() => new Promise<void>((r) => setTimeout(r, 100)));
    expect(screen.queryByText('BETALINGSSIDE')).not.toBeInTheDocument();
    expect(screen.queryByText('APP')).not.toBeInTheDocument();
    expect(screen.getByText(/Dit abonnement er ikke ændret/)).toBeInTheDocument();
    h.gate = { disabled: false, subscription_status: 'active', trial_ends_at: null };
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText('APP')).toBeInTheDocument();
  }, 10_000);
});

it('never blocks the profile or help centre, but still blocks other system pages', () => {
  expect([pathToModule('settings/profile'), pathToModule('help')]).toEqual([null, null]);
  expect([pathToModule('settings/company'), pathToModule('pa'), pathToModule('workspace/studio')]).toEqual(['system', 'system', 'system']);
});

it('sign-up: keeps showing that the email must be confirmed', async () => {
  h.isAuthenticated = false;
  const { container } = show(<SignupPage />, '/da/auth/signup');
  const set = (i: number, v: string) => fireEvent.change(container.querySelectorAll('form input:not([type="checkbox"])')[i], { target: { value: v } });
  ['Test', 'Bruger', 't@example.invalid', 'Qa-simuleret-Pass1!', 'Qa-simuleret-Pass1!'].forEach((v, i) => set(i, v));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.submit(container.querySelector('form')!);
  await waitFor(() => expect(h.signup).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('t@example.invalid')).toBeInTheDocument();
  expect(container.textContent).toMatch(/bekræftelsesmailen/);
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  expect(container.querySelector('input[type="password"]')).toBeNull();
  // Resending has to wait, so it can't be used to flood an inbox.
  expect(screen.getByRole('button', { name: /Send mailen igen/ })).toBeDisabled();
  expect(h.resend).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Brug en anden email' }));
  expect(container.querySelector('form')).not.toBeNull();
});

it('onboarding: keeps optional steps visible after the required ones are done', async () => {
  h.invoke.mockResolvedValue({ subscribed: true, status: 'active' });
  const { container } = show(<OnboardingChecklist />);
  await waitFor(() => expect(h.invoke).toHaveBeenCalled());
  await act(() => new Promise<void>((r) => setTimeout(r, 100)));
  expect(container.querySelectorAll('li').length).toBeGreaterThan(0);
  const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
  expect(links).toEqual(['/da/app/settings/invitations', '/da/app/workspace/connected-apps', '/da/app/work/tasks']);
  fireEvent.click(screen.getByRole('button', { name: 'Skjul listen' }));
  expect(container.querySelectorAll('li')).toHaveLength(0);
});

const skipWebsite = () => fireEvent.click(screen.getByRole('button', { name: 'Spring dette trin over' }));

it('onboarding: starts by asking for the website, and the step can be skipped', () => {
  h.user.company_id = null;
  show(<OnboardingWizard onComplete={() => {}} />, '/da/app/onboarding');
  expect(screen.getByText('Hvad er jeres hjemmeside?')).toBeInTheDocument();
  expect(document.querySelector('#company-name')).toBeNull();
  skipWebsite();
  expect(document.querySelector('#company-name')).not.toBeNull();
});

it('onboarding: fills in the company from the website analysis', async () => {
  h.user.company_id = null;
  const profile = {
    company_name: 'Firma fra siden', one_liner: 'Vinduespolering for erhverv', description: null, industry: 'Rengøring',
    services: [{ name: 'Vinduespolering', description: 'Hver måned', target_customers: 'Kontorer', price_note: null }],
    target_industries: ['Kontorer'], target_company_size: { min_employees: null, max_employees: null }, target_regions: [],
    target_roles: [], pain_points: [], usp: [], value_proposition: null, tone: null, language: 'da', competitors: [],
    reference_customers: [], sources: { services: ['https://firma.dk/ydelser'] }, missing: ['competitors'],
  };
  h.invoke.mockImplementation(async (_n: string, o?: { body?: { action?: string } }) => {
    if (o?.body?.action === 'start') return { id: '00000000-0000-0000-0000-000000000001', website: 'https://firma.dk' };
    if (o?.body?.action === 'status') {
      return {
        id: '00000000-0000-0000-0000-000000000001', website: 'https://firma.dk', status: 'done', progress: 100,
        progress_label: 'Færdig', error_message: null, pages: [{ url: 'https://firma.dk/', title: 'Forside', read: true }],
        facts: { emails: [], phones: [], cvr: '12345678', registry: { name: 'Firma ApS' } }, profile,
      };
    }
    return { results: [] };
  });
  show(<OnboardingWizard onComplete={() => {}} />, '/da/app/onboarding');
  fireEvent.change(screen.getByLabelText('Hjemmeside'), { target: { value: 'firma.dk' } });
  fireEvent.click(screen.getByRole('button', { name: /Analysér min hjemmeside/ }));
  await screen.findByText('Det har vi fundet', undefined, { timeout: 5000 });
  expect(screen.getByDisplayValue('Vinduespolering')).toBeInTheDocument();
  expect(screen.getByText(/Ikke fundet på hjemmesiden: Konkurrenter/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Ser rigtigt ud/ }));
  expect(document.querySelector<HTMLInputElement>('#company-name')).toHaveValue('Firma ApS');
  expect(screen.getByText('CVR 12345678 · Udfyldt fra jeres hjemmeside')).toBeInTheDocument();
});

it('onboarding: choosing another company also replaces the autofilled name', async () => {
  h.user.company_id = null;
  const company = (cvr: string, name: string) => ({ name, cvr, status: 'ACTIVE' });
  h.invoke.mockImplementation(async (_n: string, o?: { body?: { search?: string } }) => ({
    results: o?.body?.search === '11111111' ? [company('11111111', 'Firma A ApS')] : o?.body?.search === '22222222' ? [company('22222222', 'Firma B ApS')] : [],
  }));
  show(<OnboardingWizard onComplete={() => {}} />, '/da/app/onboarding');
  skipWebsite();
  const name = () => document.querySelector<HTMLInputElement>('#company-name')!;
  fireEvent.change(screen.getByPlaceholderText(/Indtast CVR-nummer/), { target: { value: '11111111' } });
  await waitFor(() => expect(name()).toHaveValue('Firma A ApS'));
  fireEvent.change(screen.getByPlaceholderText(/Indtast CVR-nummer/), { target: { value: '22222222' } });
  await waitFor(() => expect(h.invoke.mock.calls.some(([, o]) => o?.body?.search === '22222222')).toBe(true));
  await screen.findByText('Virksomhedsoplysninger fundet');
  expect(name()).toHaveValue('Firma B ApS');
});

it('onboarding: keeps a company name that the user typed', async () => {
  h.user.company_id = null;
  h.invoke.mockResolvedValue({ results: [{ name: 'Firma A ApS', cvr: '11111111', status: 'ACTIVE' }] });
  show(<OnboardingWizard onComplete={() => {}} />, '/da/app/onboarding');
  skipWebsite();
  const name = document.querySelector<HTMLInputElement>('#company-name')!;
  fireEvent.change(name, { target: { value: 'Mit eget navn' } });
  fireEvent.change(screen.getByPlaceholderText(/Indtast CVR-nummer/), { target: { value: '11111111' } });
  await screen.findByText('Virksomhedsoplysninger fundet');
  expect(name).toHaveValue('Mit eget navn');
});

it('onboarding: every drop-down is named by its visible label', () => {
  h.user.company_id = null;
  show(<OnboardingWizard onComplete={() => {}} />, '/da/app/onboarding');
  skipWebsite();
  for (const label of [/^Land$/, /^Tidszone$/, /^Antal medarbejdere/, /^Din rolle i virksomheden/]) {
    expect(screen.getByRole('combobox', { name: label })).toBeInTheDocument();
  }
});

it('sign-up: can resend the email once the wait is over', async () => {
  h.isAuthenticated = false;
  const { container } = show(<SignupPage />, '/da/auth/signup');
  ['Test', 'Bruger', 't@example.invalid', 'Qa-simuleret-Pass1!', 'Qa-simuleret-Pass1!'].forEach((v, i) =>
    fireEvent.change(container.querySelectorAll('form input:not([type="checkbox"])')[i], { target: { value: v } }));
  fireEvent.click(screen.getByRole('checkbox'));
  vi.useFakeTimers();
  try {
    fireEvent.submit(container.querySelector('form')!);
    await act(() => vi.advanceTimersByTimeAsync(0));
    const button = () => screen.getByRole('button', { name: /Send mailen igen/ });
    expect(button()).toBeDisabled();
    for (let i = 0; i < 60; i += 1) await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(button()).toBeEnabled();
    fireEvent.click(button());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(h.resend).toHaveBeenCalledWith('t@example.invalid');
    expect(button()).toBeDisabled();
  } finally {
    vi.useRealTimers();
  }
});

describe('company settings', () => {
  const settings = () => {
    h.gate = { id: 'c1', name: 'Testfirma', status: 'active', mode: 'live' };
    return show(<CompanySettingsPage />, '/da/app/settings/company');
  };

  it('links admins to invitations and the subscription', async () => {
    const { container } = settings();
    await waitFor(() => expect(container.querySelector('a[href="/da/app/settings/invitations"]')).not.toBeNull());
    expect(container.querySelector('a[href="/da/app/subscription"]')).not.toBeNull();
  });

  it('does not show those links to other roles', async () => {
    h.roles = [{ role: 'employee' }];
    const { container } = settings();
    await act(() => new Promise<void>((r) => setTimeout(r, 100)));
    expect(container.querySelector('a[href="/da/app/settings/invitations"]')).toBeNull();
    expect(container.querySelector('a[href="/da/app/subscription"]')).toBeNull();
  });
});


it('sign-up fields retain labels after input and password visibility is keyboard reachable', () => {
  h.isAuthenticated = false;
  show(<SignupPage />, '/da/auth/signup');
  for (const name of ['Fornavn', 'Efternavn', 'Email', 'Adgangskode', 'Bekræft adgangskode']) {
    const input = screen.getByLabelText(name, { exact: true });
    fireEvent.change(input, { target: { value: 'Test12345' } });
    expect(screen.getByLabelText(name, { exact: true })).toBe(input);
  }
  const toggle = screen.getAllByRole('button', { name: 'Vis adgangskode' })[0];
  expect(toggle.tabIndex).toBe(0);
  fireEvent.click(toggle);
  expect(screen.getByLabelText('Adgangskode', { exact: true })).toHaveAttribute('type', 'text');
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
});
