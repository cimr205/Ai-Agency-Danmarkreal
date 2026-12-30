import {
  type Icon,
  SquaresFour, Buildings, CalendarBlank, ListChecks, Tray, ChatCircle, Gauge,
  Crosshair, Briefcase, Funnel, UserFocus,
  PhoneCall, PaperPlaneTilt, Megaphone, Microphone, FilmSlate,
  Receipt, FileText, CreditCard,
  UsersThree, Clock, CalendarCheck, CalendarDots, AirplaneTilt, Money, UserPlus, ChartBar, ChartPieSlice,
  TreeStructure, ChatCenteredDots, ShieldCheck, PlugsConnected, Brain, Lightning, Robot, LinkSimple, Lifebuoy, GearSix, Target,
  Handshake,
} from '@phosphor-icons/react';
import { pathToModule, type ModuleKey } from '@/hooks/api/useModuleAccess';
import { relativeAppPath, type SectionId } from '@/lib/sections';

/** A rail destination. `path` is relative to /:locale/app. */
export interface NavEntry {
  labelKey: string;
  path: string;
  icon: Icon;
  /** Onboarding tour anchor (GuidedTour looks these up by `[data-tour=…]`). */
  dataTour?: string;
}

export interface NavGroupDef {
  section: SectionId;
  labelKey: string;
  accent: string;
  items: NavEntry[];
}

export const CORE_ACCENT = '#C7CDD6';

/**
 * The money path, shown first in the rail: today's work, the inbox where
 * replies land, customers, pipeline, quote → invoice → payment, and settings.
 * Every entry is an existing route; nothing here creates a page.
 */
export const CORE_NAV: NavEntry[] = [
  { labelKey: 'coreNav.today', path: 'dashboard', icon: SquaresFour, dataTour: 'dashboard' },
  { labelKey: 'coreNav.controlRoom', path: 'workspace/control-room', icon: Gauge },
  { labelKey: 'coreNav.inbox', path: 'email/emails', icon: Tray },
  { labelKey: 'coreNav.customers', path: 'clients', icon: Buildings },
  { labelKey: 'coreNav.pipeline', path: 'crm/deals', icon: Briefcase, dataTour: 'pipeline' },
  { labelKey: 'coreNav.quotes', path: 'finance/quotes', icon: FileText },
  { labelKey: 'coreNav.invoices', path: 'finance/invoices', icon: Receipt },
  { labelKey: 'coreNav.payments', path: 'finance/payments', icon: CreditCard },
  { labelKey: 'coreNav.settings', path: 'settings/company', icon: GearSix, dataTour: 'settings' },
];

/** Every section's pages. Core destinations are listed too; the rail drops them from "More modules". */
export const SECTION_NAV: NavGroupDef[] = [
  {
    section: 'home', labelKey: 'coreNav.groupWork', accent: '#C7CDD6',
    items: [
      { labelKey: 'nav.dashboard', path: 'dashboard', icon: SquaresFour },
      { labelKey: 'nav.clients', path: 'clients', icon: Buildings },
      { labelKey: 'nav.calendar', path: 'work/calendar', icon: CalendarBlank },
      { labelKey: 'nav.tasks', path: 'work/tasks', icon: ListChecks },
      { labelKey: 'nav.smartInbox', path: 'email/emails', icon: Tray },
      { labelKey: 'nav.messages', path: 'work/inbox', icon: ChatCircle },
    ],
  },
  {
    section: 'crm', labelKey: 'nav.crm', accent: '#5B8DEF',
    items: [
      { labelKey: 'nav.crmDashboard', path: 'crm/dashboard', icon: SquaresFour },
      { labelKey: 'nav.leads', path: 'crm/leads', icon: Crosshair, dataTour: 'leads' },
      { labelKey: 'nav.deals', path: 'crm/deals', icon: Briefcase },
      { labelKey: 'nav.leadGeneration', path: 'crm/lead-generation', icon: Funnel },
      { labelKey: 'nav.icp', path: 'crm/icp', icon: UserFocus },
      { labelKey: 'nav.coldCaller', path: 'crm/power-dialer', icon: PhoneCall },
    ],
  },
  {
    section: 'marketing', labelKey: 'nav.marketing', accent: '#A78BFA',
    items: [
      { labelKey: 'nav.marketingDashboard', path: 'marketing/dashboard', icon: SquaresFour },
      { labelKey: 'nav.studio', path: 'marketing/studio', icon: FilmSlate },
      { labelKey: 'nav.bulkEmail', path: 'email/bulk', icon: PaperPlaneTilt },
      { labelKey: 'nav.metaAds', path: 'marketing/meta-ads', icon: Megaphone },
      { labelKey: 'nav.voiceAgent', path: 'marketing/voice-agent', icon: Microphone },
    ],
  },
  {
    section: 'finance', labelKey: 'nav.finance', accent: '#34D399',
    items: [
      { labelKey: 'nav.financeDashboard', path: 'finance/dashboard', icon: SquaresFour },
      { labelKey: 'nav.invoices', path: 'finance/invoices', icon: Receipt },
      { labelKey: 'nav.quotes', path: 'finance/quotes', icon: FileText },
      { labelKey: 'nav.payments', path: 'finance/payments', icon: CreditCard },
    ],
  },
  {
    section: 'hr', labelKey: 'nav.hr', accent: '#F6B44D',
    items: [
      { labelKey: 'nav.hrDashboard', path: 'hr/dashboard', icon: SquaresFour },
      { labelKey: 'nav.employees', path: 'hr/employees', icon: UsersThree },
      { labelKey: 'nav.timeTracking', path: 'hr/time-tracking', icon: Clock },
      { labelKey: 'nav.attendance', path: 'hr/attendance', icon: CalendarCheck },
      { labelKey: 'nav.workSchedule', path: 'hr/work-schedule', icon: CalendarDots },
      { labelKey: 'nav.leave', path: 'hr/leave', icon: AirplaneTilt },
      { labelKey: 'nav.payroll', path: 'hr/payroll', icon: Money },
      { labelKey: 'nav.recruitment', path: 'hr/recruitment', icon: UserPlus },
      { labelKey: 'nav.workforceDashboard', path: 'hr/workforce', icon: ChartBar },
      { labelKey: 'nav.workforceReports', path: 'hr/reports', icon: ChartPieSlice },
    ],
  },
  {
    section: 'control', labelKey: 'nav.controlRoom', accent: '#22D3EE',
    items: [
      { labelKey: 'nav.controlRoomDashboard', path: 'workspace/control-room', icon: SquaresFour },
      { labelKey: 'nav.growthPlan', path: 'workspace/growth-plan', icon: Target },
      { labelKey: 'nav.salesEngine', path: 'workspace/sales-engine', icon: Handshake },
      { labelKey: 'nav.workflowStudio', path: 'workspace/studio', icon: TreeStructure },
      { labelKey: 'nav.workflowChat', path: 'workspace/workflow-chat', icon: ChatCenteredDots },
      { labelKey: 'nav.operatingManager', path: 'workspace/operating-manager', icon: ShieldCheck },
      { labelKey: 'nav.aiPermissions', path: 'workspace/permissions', icon: ShieldCheck },
      { labelKey: 'nav.businessMemory', path: 'workspace/memory', icon: Brain },
      { labelKey: 'nav.connectedApps', path: 'workspace/connected-apps', icon: PlugsConnected },
      { labelKey: 'nav.inboundForms', path: 'workspace/inbound-forms', icon: LinkSimple },
      { labelKey: 'nav.insights', path: 'workspace/intelligence', icon: Brain },
      { labelKey: 'nav.automation', path: 'autopilot', icon: Lightning },
      { labelKey: 'nav.assistant', path: 'pa', icon: Robot, dataTour: 'pa' },
      { labelKey: 'nav.webhooks', path: 'settings/webhooks', icon: LinkSimple },
      { labelKey: 'nav.help', path: 'help', icon: Lifebuoy },
      { labelKey: 'nav.settings', path: 'settings/company', icon: GearSix },
    ],
  },
];

/** Quick-access tool buttons at the bottom of the rail. */
export const TOOL_NAV: NavEntry[] = [
  { labelKey: 'nav.settings', path: 'settings/company', icon: GearSix },
  { labelKey: 'nav.connectedApps', path: 'workspace/connected-apps', icon: PlugsConnected },
  { labelKey: 'nav.webhooks', path: 'settings/webhooks', icon: LinkSimple },
  { labelKey: 'nav.help', path: 'help', icon: Lifebuoy },
];

const CORE_PATHS = new Set(CORE_NAV.map(e => e.path));

/** Same gate the router applies (ModuleAccessGuard), so the rail never offers a link that would bounce. */
export function isAllowed(path: string, blocked: Set<string>): boolean {
  const module: ModuleKey | null = pathToModule(path);
  return !module || !blocked.has(module);
}

export function visibleCoreNav(blocked: Set<string>): NavEntry[] {
  return CORE_NAV.filter(e => isAllowed(e.path, blocked));
}

/** "More modules": every section page that is not a core destination, without empty groups. */
export function visibleAdvancedNav(blocked: Set<string>): NavGroupDef[] {
  return SECTION_NAV
    .map(g => ({ ...g, items: g.items.filter(e => !CORE_PATHS.has(e.path) && isAllowed(e.path, blocked)) }))
    .filter(g => g.items.length > 0);
}

function within(rel: string, path: string): boolean {
  return rel === path || rel.startsWith(path + '/');
}

/**
 * True when the URL is one of the "More modules" pages (or below one), so the
 * disclosure opens itself on a deep link. Core pages and unlisted routes
 * (onboarding, subscription, …) leave it as it is.
 */
export function isAdvancedRoute(pathname: string): boolean {
  const rel = relativeAppPath(pathname).toLowerCase();
  if (CORE_NAV.some(e => within(rel, e.path))) return false;
  return SECTION_NAV.some(g => g.items.some(e => !CORE_PATHS.has(e.path) && within(rel, e.path)));
}

/**
 * The onboarding tour points at rail anchors (data-tour); some, like Leads and
 * the Assistant, sit behind "More modules". Before a step, the tour asks the
 * rail to show its anchor, and the rail opens the disclosure if it holds it.
 */
export const TOUR_REVEAL_EVENT = 'crater:tour-reveal';

export function requestTourAnchor(anchor: string): void {
  window.dispatchEvent(new CustomEvent<string>(TOUR_REVEAL_EVENT, { detail: anchor }));
}
