/**
 * Warms the code for the main app sections after sign-in, one chunk at a
 * time while the browser is idle, so the first click on CRM / Finance / HR
 * doesn't wait for dozens of JS files (CRM alone pulled 32 on first visit).
 * The specifiers must match the lazy() imports in App.tsx so Vite reuses
 * the same chunks.
 */
const loaders: Array<() => Promise<unknown>> = [
  () => import('@/pages/app/crm/LeadsPage'),
  () => import('@/pages/app/crm/DealsPage'),
  () => import('@/pages/app/crm/CrmDashboard'),
  () => import('@/pages/app/clients/ClientsListPage'),
  () => import('@/pages/app/work/TasksPage'),
  () => import('@/pages/app/work/CalendarPage'),
  () => import('@/pages/app/email/EmailsPage'),
  () => import('@/pages/app/finance/InvoicesPage'),
  () => import('@/pages/app/finance/FinanceDashboard'),
  () => import('@/pages/app/hr/EmployeesPage'),
  () => import('@/pages/app/hr/HrDashboard'),
  () => import('@/pages/app/marketing/MarketingDashboard'),
  () => import('@/pages/app/workspace/ControlRoomDashboard'),
];

let started = false;

type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };

function whenIdle(cb: () => void) {
  const w = window as IdleWindow;
  if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 3000 });
  else setTimeout(cb, 300);
}

export function prefetchAppRoutes() {
  if (started || typeof window === 'undefined') return;
  // Respect data-saver / slow connections.
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;
  started = true;
  let i = 0;
  const next = () => {
    if (i >= loaders.length) return;
    const load = loaders[i++];
    whenIdle(() => { load().catch(() => {}).finally(next); });
  };
  // Let the current page finish its own work first.
  setTimeout(next, 2500);
}
