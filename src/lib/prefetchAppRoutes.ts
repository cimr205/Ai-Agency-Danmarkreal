/**
 * Warms the code for the main app sections after sign-in, one chunk at a
 * time while the browser is idle, so the first click on CRM / Finance / HR
 * doesn't wait for dozens of JS files (CRM alone pulled 32 on first visit).
 * The specifiers must match the lazy() imports in App.tsx so Vite reuses
 * the same chunks.
 */
const routes: Record<string, () => Promise<unknown>> = {
  dashboard: () => import('@/pages/app/Dashboard'),
  'crm/leads': () => import('@/pages/app/crm/LeadsPage'),
  'crm/deals': () => import('@/pages/app/crm/DealsPage'),
  'crm/dashboard': () => import('@/pages/app/crm/CrmDashboard'),
  clients: () => import('@/pages/app/clients/ClientsListPage'),
  'work/tasks': () => import('@/pages/app/work/TasksPage'),
  'work/calendar': () => import('@/pages/app/work/CalendarPage'),
  'work/inbox': () => import('@/pages/app/work/InboxPage'),
  'email/emails': () => import('@/pages/app/email/EmailsPage'),
  'finance/invoices': () => import('@/pages/app/finance/InvoicesPage'),
  'finance/dashboard': () => import('@/pages/app/finance/FinanceDashboard'),
  'hr/employees': () => import('@/pages/app/hr/EmployeesPage'),
  'hr/dashboard': () => import('@/pages/app/hr/HrDashboard'),
  'marketing/dashboard': () => import('@/pages/app/marketing/MarketingDashboard'),
  'workspace/control-room': () => import('@/pages/app/workspace/ControlRoomDashboard'),
};
const loaders = Object.values(routes);

/**
 * Called before the first render: the page being opened downloads
 * alongside the app instead of one after another once React has started.
 */
export function preloadRoute(pathname: string) {
  const page = pathname.match(/^\/[a-z]{2}\/app\/([^?#]+?)\/?$/)?.[1];
  if (!page) return;
  routes[page]?.().catch(() => {});
}

/** Loads the page chunk for an in-app link as soon as the pointer is over it. */
function onPointerOver(e: Event) {
  const a = (e.target as Element | null)?.closest?.('a[href]');
  const m = a?.getAttribute('href')?.match(/^\/[a-z]{2}\/app\/([^?#]+)/);
  const load = m && routes[m[1]];
  if (load) load().catch(() => {});
}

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
  document.addEventListener('pointerover', onPointerOver, { passive: true });
  document.addEventListener('focusin', onPointerOver);
  // Phones and slower links only fetch a page when the user reaches for it.
  if (conn?.effectiveType === '3g' || window.innerWidth < 768) return;
  let i = 0;
  const next = () => {
    if (i >= loaders.length) return;
    const load = loaders[i++];
    whenIdle(() => { load().catch(() => {}).finally(next); });
  };
  // Let the current page finish its own work first.
  setTimeout(next, 2500);
}
