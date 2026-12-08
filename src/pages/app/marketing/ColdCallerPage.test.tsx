import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n';
import ColdCallerPage from './ColdCallerPage';

const logCall = vi.fn();
const createPairingSession = vi.fn();
let phoneDevices: Array<Record<string, unknown>> = [];

const leads = [
  {
    id: 'lead-poul',
    name: 'Poul Jensen',
    company_name: 'Poul ApS',
    email: 'poul@example.com',
    phone: '+45 12 34 56 78',
    notes: 'Asked about the enterprise plan.',
  },
  {
    id: 'lead-no-phone',
    name: 'No Phone',
    company_name: 'Silent ApS',
    email: 'silent@example.com',
    phone: null,
    notes: null,
  },
  {
    id: 'lead-anna',
    name: 'Anna Meyer',
    company_name: 'Anna GmbH',
    email: 'anna@example.com',
    phone: '+49 30 123456',
    notes: null,
  },
];

const recentCalls = [
  {
    id: 'call-1',
    lead_id: 'lead-poul',
    phone_number: '+4512345678',
    outcome: 'no_answer',
    dialed_at: new Date().toISOString(),
    callback_at: null,
    lead: { id: 'lead-poul', name: 'Poul Jensen', company_name: 'Poul ApS', phone: '+4512345678' },
  },
];

vi.mock('@/hooks/api/useLeads', () => ({
  useLeads: () => ({ data: { data: leads }, isLoading: false }),
}));

vi.mock('@/hooks/api/usePowerDialer', () => ({
  usePowerDialerCalls: () => ({
    data: recentCalls,
    isLoading: false,
    error: null,
  }),
  useLogPowerDialerCall: () => ({
    mutateAsync: logCall,
    isPending: false,
  }),
}));

vi.mock('@/hooks/api/usePhoneDeviceRelay', () => ({
  usePhoneDevices: () => ({ data: phoneDevices, error: null }),
  useCreatePhonePairingSession: () => ({ data: null, isPending: false, mutate: createPairingSession }),
  useRevokePhoneDevice: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useCreatePhoneCallCommand: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

let protection: Record<string, unknown> | null = null;
const protectionChecks: Array<{ leadId: string; check: boolean }> = [];
vi.mock('@/hooks/useAdvertisingProtection', () => ({
  useAdvertisingProtection: (lead: { id: string } | null, check: boolean) => {
    if (lead) protectionChecks.push({ leadId: lead.id, check });
    return lead?.id === 'lead-poul' ? protection : null;
  },
}));

const createStrategy = vi.fn();
vi.mock('@/hooks/api/useCallOutcomeStats', () => ({ useCallOutcomeStats: () => ({ data: undefined, isLoading: true, error: null }) }));
vi.mock('@/hooks/api/useCallStrategy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/api/useCallStrategy')>()),
  useCreateCallStrategy: () => ({ mutate: createStrategy, isPending: false, isError: false, error: null }),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <I18nProvider locale="en">
        <ColdCallerPage />
      </I18nProvider>
    </MemoryRouter>,
  );
}

function getCallLink(phoneNumber: string) {
  return document.querySelector<HTMLAnchorElement>(`a[href="tel:${phoneNumber}"]`);
}

// The redesign moved phone setup and call history out of the always-visible
// queue view into their own segmented-control tabs ("Setup" / "History"), so
// assertions on their content now switch tabs first.
function openSetupView() {
  fireEvent.click(screen.getByRole('tab', { name: 'Setup' }));
}

function openHistoryView() {
  fireEvent.click(screen.getByRole('tab', { name: 'History' }));
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  Object.defineProperty(window.navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
  });
  window.localStorage.setItem('crm-power-dialer-phone-v1', JSON.stringify({
    version: 1,
    deviceId: 'iphone-test-device',
    phoneNumber: '+4511223344',
    platform: 'ios',
    connectedAt: new Date().toISOString(),
  }));
  logCall.mockReset();
  protection = null;
  protectionChecks.length = 0;
  logCall.mockResolvedValue('new-call-id');
  createPairingSession.mockReset();
  phoneDevices = [];
});

describe('Device Power Dialer page', () => {
  it('builds its queue only from existing callable CRM leads and hands off with tel:', () => {
    renderPage();

    const callLink = getCallLink('+4512345678');
    expect(callLink).toBeInTheDocument();
    expect(screen.getAllByText('Poul Jensen').length).toBeGreaterThan(0);
    expect(screen.getByText('Anna Meyer')).toBeInTheDocument();
    expect(screen.queryByText('No Phone')).not.toBeInTheDocument();
    expect(screen.queryByText(/Twilio/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/keypad/i)).not.toBeInTheDocument();
    expect(screen.getByText('Phone ready')).toBeInTheDocument();

    openSetupView();
    expect(screen.getByText('Phone connected')).toBeInTheDocument();
    expect(screen.getByText('+4511223344')).toBeInTheDocument();
  });

  it('stores the handoff, logs one of four outcomes, and advances to the next lead', async () => {
    renderPage();

    const callLink = getCallLink('+4512345678');
    expect(callLink).not.toBeNull();
    callLink?.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(callLink as HTMLAnchorElement);

    expect(window.sessionStorage.getItem('crm-power-dialer-pending-v1')).toContain('lead-poul');
    expect(screen.getByRole('button', { name: 'No answer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Callback' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Interested' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not interested' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Interested' }));
    fireEvent.change(screen.getByLabelText('Call notes'), {
      target: { value: 'Send enterprise proposal.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Save & next/i }));
    });

    await waitFor(() => {
      expect(logCall).toHaveBeenCalledWith(expect.objectContaining({
        leadId: 'lead-poul',
        phoneNumber: '+45 12 34 56 78',
        outcome: 'interested',
        notes: 'Send enterprise proposal.',
        callbackAt: null,
        platform: 'ios',
        handoffMethod: 'system_tel',
      }));
    }, { timeout: 8_000 });
    await waitFor(() => expect(getCallLink('+4930123456')).toBeInTheDocument(), { timeout: 8_000 });
    expect(window.sessionStorage.getItem('crm-power-dialer-pending-v1')).toBeNull();
  }, 20_000);

  it('restores a pending call after returning from the phone app and saves a callback', async () => {
    const startedAt = Date.now() - 15_000;
    window.sessionStorage.setItem('crm-power-dialer-pending-v1', JSON.stringify({
      version: 1,
      leadId: 'lead-poul',
      startedAt,
      platform: 'ios',
      handoffMethod: 'system_tel',
    }));
    renderPage();

    expect(getCallLink('+4512345678')).not.toBeInTheDocument();
    expect(screen.getByText('Log this call')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Callback' }));
    fireEvent.change(screen.getByLabelText('Callback date and time'), {
      target: { value: '2030-01-02T10:30' },
    });
    fireEvent.change(screen.getByLabelText('Call notes'), {
      target: { value: 'Call after the board meeting.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Save & next/i }));
    });

    await waitFor(() => {
      expect(logCall).toHaveBeenCalledWith(expect.objectContaining({
        leadId: 'lead-poul',
        outcome: 'callback',
        notes: 'Call after the board meeting.',
        callbackAt: new Date('2030-01-02T10:30').toISOString(),
        platform: 'ios',
        handoffMethod: 'system_tel',
      }));
    });
  });

  it('shows recent persisted call history', () => {
    renderPage();
    openHistoryView();

    // "No answer" also labels the always-visible outcome legend in the dark
    // sidebar, so the history row's own badge is asserted via count rather
    // than a single getByText match.
    expect(screen.getAllByText('No answer').length).toBeGreaterThanOrEqual(2);
  });

  it('connects an iPhone number locally before enabling the call action', () => {
    window.localStorage.clear();
    renderPage();

    expect(getCallLink('+4512345678')).not.toBeInTheDocument();
    openSetupView();
    fireEvent.change(screen.getByLabelText('Your own mobile number'), {
      target: { value: '+45 20 30 40 50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect this phone' }));

    expect(window.localStorage.getItem('crm-power-dialer-phone-v1')).toContain('+4520304050');
    expect(screen.getByText('Phone connected')).toBeInTheDocument();

    // The call link lives in the Queue tab; Setup stays open until the user
    // switches back, matching the design requirement that setup no longer
    // occupies the main call screen.
    fireEvent.click(screen.getByRole('tab', { name: 'Queue' }));
    expect(getCallLink('+4512345678')).toBeInTheDocument();
  });

  it('starts secure desktop pairing without unlocking calls from a checklist', () => {
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    });
    renderPage();
    openSetupView();

    expect(screen.getByText('Connect a nearby phone')).toBeInTheDocument();
    expect(screen.getByText('Mac + iPhone')).toBeInTheDocument();
    expect(screen.getByText('Mac + Android')).toBeInTheDocument();
    expect(screen.getByText('Windows + iPhone')).toBeInTheDocument();
    expect(screen.getByText('Windows + Android')).toBeInTheDocument();
    expect(getCallLink('+4512345678')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start secure pairing' }));

    expect(createPairingSession).toHaveBeenCalledOnce();
    expect(getCallLink('+4512345678')).not.toBeInTheDocument();
  });

  it('unlocks desktop calling only when the backend reports a fresh phone heartbeat', async () => {
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    });
    phoneDevices = [{
      id: 'verified-android',
      display_name: 'Sales Android',
      platform: 'android',
      status: 'online',
      paired_at: new Date().toISOString(),
      last_heartbeat_at: new Date().toISOString(),
    }];
    renderPage();

    await waitFor(() => expect(getCallLink('+4512345678')).toBeInTheDocument());
    openSetupView();
    expect(screen.getByText('Verified phone online')).toBeInTheDocument();
    expect(screen.getByText(/Sales Android/)).toBeInTheDocument();
  });

  describe('reklamebeskyttelse', () => {
    it('shows a protected company in bold and blocks the call', () => {
      protection = { state: 'protected', basis: 'cvr', company: 'Poul ApS', cvr: '12345678' };
      renderPage();

      expect(screen.getByRole('alert')).toHaveTextContent('Reklamebeskyttet – do not call');
      expect(screen.getByRole('alert')).toHaveTextContent('Poul ApS (CVR 12345678)');
      expect(screen.getByRole('heading', { name: 'Poul Jensen' })).toHaveClass('font-black');
      expect(screen.getAllByText('Reklamebeskyttet – do not call').length).toBeGreaterThanOrEqual(2);

      const callLink = getCallLink('+4512345678') as HTMLAnchorElement;
      expect(callLink).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(callLink);
      expect(window.sessionStorage.getItem('crm-power-dialer-pending-v1')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Interested' })).not.toBeInTheDocument();
    });

    it('waits for the check before a call can start', () => {
      protection = { state: 'checking' };
      renderPage();

      expect(screen.getByRole('status')).toHaveTextContent('Checking reklamebeskyttelse');
      fireEvent.click(getCallLink('+4512345678') as HTMLAnchorElement);
      expect(window.sessionStorage.getItem('crm-power-dialer-pending-v1')).toBeNull();
    });

    it('warns without blocking when the register could not answer', () => {
      protection = { state: 'unknown', reason: 'no_company' };
      renderPage();

      expect(screen.getByText('Reklamebeskyttelse not checked')).toBeInTheDocument();
      const callLink = getCallLink('+4512345678') as HTMLAnchorElement;
      expect(callLink).not.toHaveAttribute('aria-disabled');
      callLink.addEventListener('click', (event) => event.preventDefault());
      fireEvent.click(callLink);
      expect(window.sessionStorage.getItem('crm-power-dialer-pending-v1')).toContain('lead-poul');
    });

    it('allows the call when the register says the company is not protected', () => {
      protection = { state: 'not_protected', basis: 'cvr', company: 'Poul ApS', cvr: '12345678' };
      renderPage();

      expect(screen.getByText('Not reklamebeskyttet in CVR')).toBeInTheDocument();
      expect(getCallLink('+4512345678')).not.toHaveAttribute('aria-disabled');
    });

    it('only looks up the lead being called, never the whole queue', () => {
      renderPage();

      expect(protectionChecks.filter((c) => c.check).every((c) => c.leadId === 'lead-poul')).toBe(true);
      expect(protectionChecks.some((c) => c.leadId === 'lead-anna' && !c.check)).toBe(true);
    });
  });

  it('shows the call strategy panel for the current lead and builds one on request', () => {
    renderPage();
    expect(screen.getByRole('region', { name: 'Call strategy' })).toBeInTheDocument();
    expect(screen.getByText(/No strategy yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create strategy' }));
    expect(createStrategy).toHaveBeenCalledWith('lead-poul', expect.anything());
  });
});
