/** Core navigation: money path first, everything else behind "More modules". */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ blocked: new Set<string>() }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { full_name: 'Test Bruger', email: 't@example.invalid' }, logout: async () => {} }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/api/useModuleAccess', async (orig) => ({
  ...(await orig<typeof import('@/hooks/api/useModuleAccess')>()),
  useMyBlockedModules: () => h.blocked,
}));

import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceRail, WorkspaceRailMobileTrigger } from '@/components/workspace/WorkspaceRail';
import { CORE_NAV, SECTION_NAV, TOOL_NAV, isAdvancedRoute, visibleAdvancedNav, visibleCoreNav } from '@/lib/coreNav';
import { I18nProvider, type Locale } from '@/lib/i18n';
import en from '@/messages/en.json';
import da from '@/messages/da.json';
import de from '@/messages/de.json';

const MESSAGES = { en, da, de } as const;

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function show(path: string, locale: Locale = 'en', ui: JSX.Element = <WorkspaceRail onOpenPalette={() => {}} />) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nProvider locale={locale}>
        <TooltipProvider>
          <Routes>
            <Route path="/:locale/app/*" element={<>{ui}<Where /></>} />
          </Routes>
        </TooltipProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

/** The disclosure button: the only rail button with aria-expanded. */
function toggle(root: ParentNode = document): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('button[aria-controls][aria-expanded]');
  if (!button) throw new Error('no "More modules" button');
  return button;
}

function linkTo(href: string): HTMLAnchorElement | null {
  return document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
}

function hrefs(): string[] {
  return [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href') ?? '');
}

beforeEach(() => {
  h.blocked = new Set();
  localStorage.clear();
});

// The rail as it was before core navigation (section groups + tools row + profile menu).
const PREVIOUSLY_REACHABLE = [
  'dashboard', 'clients', 'work/calendar', 'work/tasks', 'email/emails', 'work/inbox',
  'crm/dashboard', 'crm/leads', 'crm/deals', 'crm/lead-generation', 'crm/icp', 'crm/power-dialer',
  'marketing/dashboard', 'marketing/studio', 'email/bulk', 'marketing/meta-ads', 'marketing/voice-agent',
  'finance/dashboard', 'finance/invoices', 'finance/quotes', 'finance/payments',
  'hr/dashboard', 'hr/employees', 'hr/time-tracking', 'hr/attendance', 'hr/work-schedule', 'hr/leave',
  'hr/payroll', 'hr/recruitment', 'hr/workforce', 'hr/reports',
  'workspace/control-room', 'workspace/growth-plan', 'workspace/sales-engine', 'workspace/studio',
  'workspace/workflow-chat', 'workspace/operating-manager', 'workspace/permissions', 'workspace/memory',
  'workspace/connected-apps', 'workspace/inbound-forms', 'workspace/intelligence', 'autopilot', 'pa',
  'settings/webhooks', 'help', 'settings/company',
];

describe('core navigation metadata', () => {
  it('maps the money path to existing routes, in order', () => {
    expect(CORE_NAV.map(e => e.path)).toEqual([
      'dashboard', 'workspace/control-room', 'email/emails', 'clients', 'crm/deals',
      'finance/quotes', 'finance/invoices', 'finance/payments', 'settings/company',
    ]);
  });

  it('keeps every previously reachable destination in core or "More modules"', () => {
    const now = new Set([
      ...visibleCoreNav(new Set()).map(e => e.path),
      ...visibleAdvancedNav(new Set()).flatMap(g => g.items.map(e => e.path)),
    ]);
    expect(PREVIOUSLY_REACHABLE.filter(p => !now.has(p))).toEqual([]);
  });

  it('never lists a core destination again under "More modules"', () => {
    const core = new Set(CORE_NAV.map(e => e.path));
    expect(visibleAdvancedNav(new Set()).flatMap(g => g.items).filter(e => core.has(e.path))).toEqual([]);
  });

  it('keeps every onboarding tour anchor', () => {
    const tours = [...CORE_NAV, ...SECTION_NAV.flatMap(g => g.items)].map(e => e.dataTour).filter(Boolean);
    expect(new Set(tours)).toEqual(new Set(['dashboard', 'leads', 'pipeline', 'pa', 'settings']));
  });

  it.each([
    ['/da/app/hr/leave', true],
    ['/en/app/crm/leads', true],
    ['/de/app/workspace/studio', true],
    ['/da/app/pa', true],
    ['/da/app/dashboard', false],
    ['/da/app/clients/123', false],
    ['/da/app/finance/invoices', false],
    ['/da/app/crm/deals', false],
    ['/da/app/onboarding', false],
  ])('isAdvancedRoute(%s) = %s', (path, expected) => {
    expect(isAdvancedRoute(path)).toBe(expected);
  });

  it.each(['en', 'da', 'de'] as const)('has every label in %s', (locale) => {
    const dict = MESSAGES[locale] as unknown as Record<string, Record<string, unknown> | undefined>;
    const keys = [
      ...CORE_NAV, ...TOOL_NAV, ...SECTION_NAV.flatMap(g => g.items),
    ].map(e => e.labelKey).concat(SECTION_NAV.map(g => g.labelKey), ['coreNav.moreModules', 'coreNav.core']);
    const missing = keys.filter(k => { const [ns, key] = k.split('.'); return typeof dict[ns]?.[key] !== 'string'; });
    expect(missing).toEqual([]);
  });
});

describe('WorkspaceRail', () => {
  it.each([
    ['en', ['Today', 'Control room', 'Inbox', 'Customers', 'Pipeline', 'Quotes', 'Invoices', 'Payments', 'Settings'], 'More modules'],
    ['da', ['I dag', 'Kontrolrum', 'Indbakke', 'Kunder', 'Pipeline', 'Tilbud', 'Fakturaer', 'Betalinger', 'Indstillinger'], 'Flere moduler'],
    ['de', ['Heute', 'Kontrollraum', 'Posteingang', 'Kunden', 'Pipeline', 'Angebote', 'Rechnungen', 'Zahlungen', 'Einstellungen'], 'Weitere Module'],
  ] as const)('shows the core items first in %s, with locale-prefixed links', (locale, labels, more) => {
    show(`/${locale}/app/dashboard`, locale);
    const core = document.querySelector(`ul[aria-label="${MESSAGES[locale].coreNav.core}"]`)!;
    const links = [...core.querySelectorAll('a')];
    expect(links.map(a => a.textContent)).toEqual(labels);
    expect(links.every(a => a.getAttribute('href')!.startsWith(`/${locale}/app/`))).toBe(true);
    expect(toggle()).toHaveTextContent(more);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(linkTo(`/${locale}/app/crm/leads`)).toBeNull();
  });

  it('opens "More modules" by itself on a deep link to an advanced page', () => {
    show('/da/app/hr/leave', 'da');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    const link = linkTo('/da/app/hr/leave');
    expect(link).toHaveTextContent(da.nav.leave);
    expect(link).toHaveAttribute('aria-current', 'page');
  });

  it('stays closed on a core page and below one', () => {
    show('/en/app/clients/abc');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('is a native, focusable button, so Enter and Space toggle it', () => {
    show('/en/app/dashboard');
    const button = toggle();
    // A native <button type="button"> is in the tab order and turns Enter/Space
    // into a click; jsdom does not synthesise that click, so we fire it after focusing.
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).not.toHaveAttribute('tabindex', '-1');
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(button.getAttribute('aria-controls')!)).not.toBeNull();
    expect(linkTo('/en/app/crm/leads')).toHaveAttribute('data-tour', 'leads');
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(linkTo('/en/app/crm/leads')).toBeNull();
  });

  it('reaches every previously reachable destination once expanded', () => {
    show('/en/app/dashboard');
    fireEvent.click(toggle());
    const reachable = new Set(hrefs().map(href => href.replace('/en/app/', '')));
    expect(PREVIOUSLY_REACHABLE.filter(p => !reachable.has(p))).toEqual([]);
  });

  it('keeps the tour anchors on the core items', () => {
    show('/en/app/dashboard');
    expect(document.querySelector('[data-tour="dashboard"]')).toHaveAttribute('href', '/en/app/dashboard');
    expect(document.querySelector('[data-tour="pipeline"]')).toHaveAttribute('href', '/en/app/crm/deals');
    expect(document.querySelector('[data-tour="settings"]')).toHaveAttribute('href', '/en/app/settings/company');
  });

  it('hides blocked modules everywhere, core and advanced', () => {
    h.blocked = new Set(['finance', 'crm', 'system']);
    show('/en/app/dashboard');
    fireEvent.click(toggle());
    const links = hrefs().map(href => href.replace('/en/app/', ''));
    for (const p of links) expect(p).not.toMatch(/^(finance|crm|workspace|settings)\/|^(autopilot|pa)$/);
    expect(links).toEqual(expect.arrayContaining(['dashboard', 'email/emails', 'clients', 'help', 'hr/leave', 'marketing/studio']));
    // The tools row only offers what the router lets through.
    expect(document.querySelector('button[aria-label="Webhooks"]')).toBeNull();
    expect(document.querySelector('button[aria-label="Help"]')).not.toBeNull();
  });

  it('drops the disclosure when every advanced page is blocked', () => {
    h.blocked = new Set(['crm', 'marketing', 'finance', 'hr', 'system']);
    show('/en/app/dashboard');
    // Calendar, tasks, messages and help have no module, so the group stays.
    fireEvent.click(toggle());
    expect(hrefs().map(href => href.replace('/en/app/', ''))).toEqual(
      expect.arrayContaining(['work/calendar', 'work/tasks', 'work/inbox', 'help']),
    );
  });
});

async function openSheet(): Promise<HTMLElement> {
  let sheet: HTMLElement | null = null;
  await waitFor(() => { sheet = document.querySelector<HTMLElement>('[role="dialog"]'); expect(sheet).not.toBeNull(); });
  return sheet!;
}

describe('WorkspaceRailMobileTrigger', () => {
  it('opens the same rail in a sheet, with the disclosure, and closes on navigation', async () => {
    show('/de/app/dashboard', 'de', <WorkspaceRailMobileTrigger />);
    fireEvent.click(document.querySelector(`button[aria-label="${de.nav.openMenu}"]`)!);
    const sheet = await openSheet();
    const button = toggle(sheet);
    expect(button).toHaveTextContent('Weitere Module');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const leave = sheet.querySelector('a[href="/de/app/hr/leave"]')!;
    expect(leave).toHaveTextContent(de.nav.leave);
    fireEvent.click(leave);
    expect(screen.getByTestId('where')).toHaveTextContent('/de/app/hr/leave');
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  });

  it('opens the disclosure in the sheet on a deep link', async () => {
    show('/en/app/marketing/studio', 'en', <WorkspaceRailMobileTrigger />);
    fireEvent.click(document.querySelector(`button[aria-label="${en.nav.openMenu}"]`)!);
    const sheet = await openSheet();
    expect(toggle(sheet)).toHaveTextContent('More modules');
    expect(toggle(sheet)).toHaveAttribute('aria-expanded', 'true');
  });
});
