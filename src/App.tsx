import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { tx } from "@/lib/inlineI18n";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useParams, Outlet, useLocation } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { useAuth } from "@/hooks/useAuth";
import { ThemeProvider } from "next-themes";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { prefetchAppRoutes } from "@/lib/prefetchAppRoutes";
import { applyGA4RoutePolicy, redactAnalyticsUrl } from "@/lib/analytics";
import { I18nProvider, isLocale } from "@/lib/i18n";
import { TenantProvider } from "@/contexts/TenantContext";
import { CurrencyProvider } from "@/contexts/CurrencyContext";
import RoleGate from "@/components/RoleGate";
import { ErrorBoundary } from "@/components/ErrorBoundary";
// CommandPalette removed — now embedded inside WorkspaceShell
const CookieConsentLazy = lazy(() => import("@/components/shared/CookieConsent").then(m => ({ default: m.CookieConsent })));
import { useMyModuleAccess, pathToModule } from '@/hooks/api/useModuleAccess';
import { SeoManager } from '@/components/SeoManager';
import { reportError, withSentryRouting } from '@/lib/sentry';

// Lazy-load ALL pages for fast initial load
const NotFound = lazy(() => import("./pages/NotFound"));
const LoginPage = lazy(() => import("@/pages/auth/Login"));
const SignupPage = lazy(() => import("@/pages/auth/Signup"));
const OAuthCallbackPage = lazy(() => import("@/pages/auth/OAuthCallback"));
const MetaOAuthCallbackPage = lazy(() => import("@/pages/auth/MetaOAuthCallback"));
const DashboardPage = lazy(() => import("@/pages/app/Dashboard"));
const CrmDashboardPage = lazy(() => import("@/pages/app/crm/CrmDashboard"));
const MarketingDashboardPage = lazy(() => import("@/pages/app/marketing/MarketingDashboard"));
const FinanceDashboardPage = lazy(() => import("@/pages/app/finance/FinanceDashboard"));
const HrDashboardPage = lazy(() => import("@/pages/app/hr/HrDashboard"));
const ControlRoomDashboardPage = lazy(() => import("@/pages/app/workspace/ControlRoomDashboard"));
const ActionPermissionsPage = lazy(() => import("@/pages/app/workspace/ActionPermissionsPage"));
const BusinessMemoryPage = lazy(() => import("@/pages/app/workspace/BusinessMemoryPage"));
const GrowthPlanPage = lazy(() => import("@/pages/app/workspace/GrowthPlanPage"));
const SalesEnginePage = lazy(() => import("@/pages/app/workspace/SalesEnginePage"));
const InboundFormsPage = lazy(() => import("@/pages/app/workspace/InboundFormsPage"));
const LeadsPage = lazy(() => import("@/pages/app/crm/LeadsPage"));
const DealsPage = lazy(() => import("@/pages/app/crm/DealsPage"));
const ColdCallerPage = lazy(() => import("@/pages/app/marketing/ColdCallerPage"));
const ContactPage = lazy(() => import("@/pages/public/ContactPage"));
const PhoneCompanionPage = lazy(() => import("@/pages/PhoneCompanionPage"));
const QuoteAcceptPage = lazy(() => import("@/pages/public/QuoteAcceptPage"));
const PortalPage = lazy(() => import("@/pages/public/PortalPage"));
const PortalOfferPage = lazy(() => import("@/pages/public/PortalOfferPage"));
const PortalCompanyPage = lazy(() => import("@/pages/public/PortalCompanyPage"));
const PortalPrivacyPage = lazy(() => import("@/pages/public/PortalPrivacyPage"));
const VoiceAgentPage = lazy(() => import("@/pages/app/marketing/VoiceAgentPage"));
const LeadGenerationPage = lazy(() => import("@/pages/app/crm/LeadGenerationPage"));
const IcpPage = lazy(() => import("@/pages/app/crm/IcpPage"));
const LinkedInOutreachPage = lazy(() => import("@/pages/app/crm/LinkedInOutreachPage"));
const EmployeesPage = lazy(() => import("@/pages/app/hr/EmployeesPage"));
const AttendancePage = lazy(() => import("@/pages/app/hr/AttendancePage"));
const TimeTrackingPage = lazy(() => import("@/pages/app/hr/TimeTrackingPage"));
const WorkSchedulePage = lazy(() => import("@/pages/app/hr/WorkSchedulePage"));
const WorkforceDashboardPage = lazy(() => import("@/pages/app/hr/WorkforceDashboardPage"));
const WorkforceReportsPage = lazy(() => import("@/pages/app/hr/WorkforceReportsPage"));
const PayrollPage = lazy(() => import("@/pages/app/hr/PayrollPage"));
const LeavePage = lazy(() => import("@/pages/app/hr/LeavePage"));
const RecruitmentPage = lazy(() => import("@/pages/app/hr/RecruitmentPage"));

const InvoicesPage = lazy(() => import("@/pages/app/finance/InvoicesPage"));
const PaymentsPage = lazy(() => import("@/pages/app/finance/PaymentsPage"));
const TasksPage = lazy(() => import("@/pages/app/work/TasksPage"));
const CalendarPage = lazy(() => import("@/pages/app/work/CalendarPage"));
const InboxPage = lazy(() => import("@/pages/app/work/InboxPage"));
const EmailsPage = lazy(() => import("@/pages/app/email/EmailsPage"));
const ClowdBotPage = lazy(() => import("@/pages/app/ClowdBot"));
const AutopilotPage = lazy(() => import("@/pages/app/AutopilotPage"));
const BulkEmailPage = lazy(() => import("@/pages/app/email/BulkEmailPage"));
const CompanySettingsPage = lazy(() => import("@/pages/app/settings/CompanySettings"));
const ProfilePage = lazy(() => import("@/pages/app/settings/ProfilePage"));
const InvitationsPage = lazy(() => import("@/pages/app/settings/InvitationsPage"));
const AdminOverviewPage = lazy(() => import("@/pages/app/admin/Overview"));
const AdminCompaniesPage = lazy(() => import("@/pages/app/admin/AdminCompanies"));
const AdminGatePage = lazy(() => import("@/pages/AdminGate"));
const AdminContactSubmissions = lazy(() => import("@/pages/app/admin/AdminContactSubmissions"));
const AdminDataDeletionRequests = lazy(() => import("@/pages/app/admin/AdminDataDeletionRequests"));
const AdminUsersPage = lazy(() => import("@/pages/app/admin/AdminUsers"));
const AdminSettingsPage = lazy(() => import("@/pages/app/admin/AdminSettings"));
const OnboardingPage = lazy(() => import("@/pages/app/Onboarding"));
const QuotesPage = lazy(() => import("@/pages/app/finance/QuotesPage"));
const EmailTemplatesPage = lazy(() => import("@/pages/app/email/EmailTemplatesPage"));
const AutomationPage = lazy(() => import("@/pages/app/Workflows"));
const OperatingManagerPanel = lazy(() =>
  import("@/components/workspace/OperatingManagerPanel").then((m) => ({ default: m.OperatingManagerPanel }))
);
const WebhooksPage = lazy(() => import("@/pages/app/settings/WebhooksPage"));
const AIConnectionPage = lazy(() => import("@/pages/app/settings/AIConnectionPage"));
const MetaAdsManagePage = lazy(() => import("@/pages/app/marketing/MetaAdsManagePage"));
const StudioPage = lazy(() => import("@/pages/app/marketing/StudioPage"));
const SocialPublishingPage = lazy(() => import("@/pages/app/marketing/SocialPublishingPage"));
const ContentEnginePage = lazy(() => import("@/pages/app/marketing/ContentEnginePage"));
const MonitoringPage = lazy(() => import("@/pages/app/MonitoringPage"));
const GrowthOsPage = lazy(() => import("@/pages/app/growth-os/GrowthOsPage"));
const HelpCenterPage = lazy(() => import("@/pages/app/HelpCenterPage"));
const SubscriptionPage = lazy(() => import("@/pages/app/SubscriptionPage"));
const IndexPage = lazy(() => import("@/pages/Index"));
const AcceptInvitePage = lazy(() => import("@/pages/auth/AcceptInvite"));
const JoinCompanyPage = lazy(() => import("@/pages/auth/JoinCompany"));
const ForgotPasswordPage = lazy(() => import("@/pages/auth/ForgotPassword"));
const ResetPasswordPage = lazy(() => import("@/pages/auth/ResetPassword"));
const PrivacyPolicyPage = lazy(() => import("@/pages/legal/PrivacyPolicy"));
const GuidePage = lazy(() => import("@/pages/public/GuidePage"));
const TermsOfServicePage = lazy(() => import("@/pages/legal/TermsOfService"));
const DataProcessingAgreementPage = lazy(() => import("@/pages/legal/DataProcessingAgreement"));

// Lazy-load layouts
const WorkspaceShell = lazy(() => import("@/components/workspace/WorkspaceShell"));

// Deep link into the app (reload, bookmark, return from Stripe): start
// downloading the shell and the dashboard now, in parallel with the auth and
// subscription checks, instead of only after they finish.
if (typeof window !== "undefined" && /^\/[a-z]{2}\/app(\/|$)/.test(window.location.pathname)) {
  void import("@/components/workspace/WorkspaceShell").catch(() => {});
  if (/\/app\/dashboard/.test(window.location.pathname)) void import("@/pages/app/Dashboard").catch(() => {});
}
const AdminLayout = lazy(() => import("@/components/admin/AdminLayout"));
const ClientView = lazy(() => import("@/pages/app/clients/ClientView"));
const ClientsListPage = lazy(() => import("@/pages/app/clients/ClientsListPage"));
const ConnectedAppsPage = lazy(() => import("@/pages/app/workspace/ConnectedAppsPage"));
const DocumentsPage = lazy(() => import("@/pages/app/workspace/DocumentsPage"));
const WorkflowStudioPage = lazy(() => import("@/pages/app/workspace/WorkflowStudioPage"));
const IntelligencePage = lazy(() => import("@/pages/app/workspace/IntelligencePage"));

// Parameterised route names for Sentry tracing (`/:locale/app/clients/:id`
// instead of one transaction per customer id). Renders identically to <Routes>.
const SentryRoutes = withSentryRouting(Routes);

const queryClient = new QueryClient({
  // Central error reporting for every query/mutation in the app. Only the
  // first key segment is sent — later segments hold ids and search terms.
  // Expected failures (validation, 4xx, RLS denials) are dropped in reportError.
  queryCache: new QueryCache({
    onError: (error, query) =>
      reportError(error, { action: 'query', extra: { queryKey: String(query.queryKey[0] ?? '') } }),
  }),
  mutationCache: new MutationCache({
    // Deals, tasks, invoices and payments all feed the dashboard totals.
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] }); },
    onError: (error, _variables, _context, mutation) =>
      reportError(error, {
        action: 'mutation',
        extra: { mutationKey: String(mutation.options.mutationKey?.[0] ?? '') },
      }),
  }),
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,      // 5 min — don't refetch fresh data
      gcTime: 10 * 60 * 1000,         // 10 min cache
      refetchOnWindowFocus: false,     // no flicker on tab switch
      retry: 1,                        // fast fail
    },
  },
});

// Minimal spinner for Suspense boundaries
const PageLoader = () => (
  <div className="min-h-screen grid place-items-center bg-background">
    <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

const ContentLoader = () => (
  <div className="min-h-[40vh] grid place-items-center">
    <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

const CookieConsentWrapper = () => {
  // Only show cookie consent on public marketing/auth pages. Once the user is
  // inside `/app/`, hide it so it doesn't cover the rail, logout menu, or form
  // submit buttons (especially on mobile viewports).
  const location = useLocation();
  // GA4 must send nothing from private pages (CRM workspace, auth), even if it was loaded on a public page.
  useEffect(() => { applyGA4RoutePolicy(location.pathname); }, [location.pathname]);
  if (location.pathname.includes('/app/')) return null;
  const loc = location.pathname.split('/')[1];
  const locale = isLocale(loc) ? loc : 'en';
  return (
    <I18nProvider locale={locale}>
      <Suspense fallback={null}><CookieConsentLazy /></Suspense>
    </I18nProvider>
  );
};

const LocaleLayout = () => {
  const params = useParams();
  // `:locale` greedily matches any single path segment (e.g. /foobar), so an
  // unrecognized segment must render 404 here rather than fall through to the
  // index route — otherwise every unknown one-segment URL silently renders
  // the homepage instead of a real 404.
  if (!isLocale(params.locale)) {
    return (
      <Suspense fallback={<PageLoader />}>
        <NotFound />
      </Suspense>
    );
  }
  return (
    <I18nProvider locale={params.locale}>
      <Suspense fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    </I18nProvider>
  );
};

// Gates direct URL navigation the same way the sidebar is gated — hiding a
// nav item is cosmetic on its own; a restricted user could otherwise still
// reach the page by typing/bookmarking the URL.
// Redirect that keeps ?query and #hash, so old links (e.g. phone pairing
// QR codes with ?connectPhone=1) still work after a route moves.
const KeepQueryRedirect = ({ to }: { to: string }) => {
  const location = useLocation();
  return <Navigate to={`${to}${location.search}${location.hash}`} replace />;
};

const ModuleAccessGuard = ({ children }: { children: ReactNode }) => {
  const params = useParams();
  const location = useLocation();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  const access = useMyModuleAccess();

  const base = `/${locale}/app/`;
  const relativePath = location.pathname.toLowerCase().startsWith(base) ? location.pathname.slice(base.length) : '';
  const module = pathToModule(relativePath);

  // Not known yet, or the lookup failed: show neither the page nor a redirect.
  if (module && access.isLoading) return <ContentLoader />;
  if (module && access.isError) {
    return (
      <div role="alert" className="min-h-[40vh] grid place-items-center text-center">
        <div className="space-y-3">
          <p className="text-muted-foreground">{tx('Vi kunne ikke tjekke din adgang.', 'We could not check your access.')}</p>
          <button type="button" className="text-primary underline" onClick={access.retry}>{tx('Prøv igen', 'Try again')}</button>
        </div>
      </div>
    );
  }
  if (module && access.blocked.has(module)) {
    return <Navigate to={`/${locale}/app/dashboard`} replace />;
  }
  return <>{children}</>;
};

const AppRouteLayout = () => {
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  useEffect(() => { prefetchAppRoutes(); }, []);
  return (
    <Suspense fallback={<PageLoader />}>
      <WorkspaceShell basePath={`/${locale}/app`}>
        <ModuleAccessGuard>
          {/* Own boundary for pages: loading a page's code must not swap
              the whole shell (sidebar, top bar) for a full-screen spinner. */}
          <Suspense fallback={<ContentLoader />}>
            <Outlet />
          </Suspense>
        </ModuleAccessGuard>
      </WorkspaceShell>
    </Suspense>
  );
};

const AdminRouteLayout = () => {
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  // system_admin is a real, database-enforced role (public.has_role), the
  // same one every admin RLS policy already trusts — not a shared secret.
  const { isSystemAdmin, isLoading } = useAuth();
  if (isLoading) {
    return <PageLoader />;
  }
  if (!isSystemAdmin) {
    return <Navigate to={`/${locale}/admin`} replace />;
  }
  return (
    <Suspense fallback={<PageLoader />}>
      <AdminLayout basePath={`/${locale}`}>
        <Outlet />
      </AdminLayout>
    </Suspense>
  );
};

const App = () => (
  <ErrorBoundary>
  <ThemeProvider attribute="class" themes={["midnight", "daylight", "graphite"]} defaultTheme="daylight" enableSystem={false} enableColorScheme={false}>
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <AuthProvider>
        <TenantProvider>
        <CurrencyProvider>
          <Toaster />
          <Sonner />
          <Analytics beforeSend={(event) => ({ ...event, url: redactAnalyticsUrl(event.url) })} />
          <SpeedInsights />
          <BrowserRouter>
            <SeoManager />
            <SentryRoutes>
              <Route path="/" element={<Navigate to="/da" replace />} />
              <Route path="/auth/meta/callback" element={<Suspense fallback={<PageLoader />}><MetaOAuthCallbackPage /></Suspense>} />
              {/* TEMP — visual QA only, removed before this change ships. Unauthenticated
                  preview of ColdCallerPage's ?demo=1 states for screenshotting. */}
              {import.meta.env.DEV ? (
                <Route path="/__qa_preview/dialer" element={<I18nProvider locale="en"><Suspense fallback={<PageLoader />}><ColdCallerPage /></Suspense></I18nProvider>} />
              ) : null}
              <Route path="/:locale" element={<LocaleLayout />}>
                <Route path="" element={<IndexPage />} />
                <Route path="admin">
                  <Route index element={<AdminGatePage />} />
                  <Route element={<AdminRouteLayout />}>
                    <Route path="overview" element={<AdminOverviewPage />} />
                    <Route path="companies" element={<AdminCompaniesPage />} />
                    <Route path="contacts" element={<AdminContactSubmissions />} />
                    <Route path="data-deletion-requests" element={<AdminDataDeletionRequests />} />
                    <Route path="users" element={<AdminUsersPage />} />
                    <Route path="settings" element={<AdminSettingsPage />} />
                  </Route>
                </Route>
                <Route path="q/:token" element={<QuoteAcceptPage />} />
                <Route path="tilbud" element={<Suspense fallback={<PageLoader />}><PortalPage /></Suspense>} />
                <Route path="tilbud/:slug" element={<Suspense fallback={<PageLoader />}><PortalCompanyPage /></Suspense>} />
                <Route path="tilbud/:slug/privatliv" element={<Suspense fallback={<PageLoader />}><PortalPrivacyPage /></Suspense>} />
                <Route path="tilbud/:slug/:offerId" element={<Suspense fallback={<PageLoader />}><PortalOfferPage /></Suspense>} />
                <Route path="auth/login" element={<LoginPage />} />
                <Route path="auth/signup" element={<SignupPage />} />
                <Route path="auth/callback" element={<OAuthCallbackPage />} />
                <Route path="auth/meta/callback" element={<MetaOAuthCallbackPage />} />
                <Route path="auth/register-company" element={<Navigate to="../auth/signup" replace />} />
                <Route path="auth/join-company" element={<JoinCompanyPage />} />
                <Route path="auth/join" element={<JoinCompanyPage />} />
                <Route path="auth/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="auth/reset-password" element={<ResetPasswordPage />} />
                <Route path="invite" element={<AcceptInvitePage />} />
                <Route path="kontakt" element={<ContactPage />} />
                <Route path="contact" element={<Navigate to="../kontakt" replace />} />
                <Route path="privacy" element={<PrivacyPolicyPage />} />
                <Route path="terms" element={<TermsOfServicePage />} />
                <Route path="dpa" element={<DataProcessingAgreementPage />} />
                <Route path="guide" element={<Suspense fallback={<PageLoader />}><GuidePage /></Suspense>} />
                <Route path="guide/*" element={<Suspense fallback={<PageLoader />}><GuidePage /></Suspense>} />
                <Route path="phone-companion" element={<Suspense fallback={<PageLoader />}><PhoneCompanionPage /></Suspense>} />
                <Route
                  path="app"
                  element={
                    <ProtectedRoute>
                      <AppRouteLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route path="dashboard" element={<ErrorBoundary><DashboardPage /></ErrorBoundary>} />
                  <Route path="onboarding" element={<OnboardingPage />} />
                  <Route path="crm/dashboard" element={<ErrorBoundary><CrmDashboardPage /></ErrorBoundary>} />
                  <Route path="marketing/dashboard" element={<ErrorBoundary><MarketingDashboardPage /></ErrorBoundary>} />
                  <Route path="finance/dashboard" element={<ErrorBoundary><FinanceDashboardPage /></ErrorBoundary>} />
                  <Route path="hr/dashboard" element={<ErrorBoundary><HrDashboardPage /></ErrorBoundary>} />
                  <Route path="workspace/control-room" element={<ErrorBoundary><ControlRoomDashboardPage /></ErrorBoundary>} />
                  <Route path="workspace/permissions" element={<ErrorBoundary><ActionPermissionsPage /></ErrorBoundary>} />
                  <Route path="workspace/memory" element={<ErrorBoundary><BusinessMemoryPage /></ErrorBoundary>} />
                  <Route path="workspace/growth-plan" element={<ErrorBoundary><GrowthPlanPage /></ErrorBoundary>} />
                  <Route path="workspace/sales-engine" element={<ErrorBoundary><SalesEnginePage /></ErrorBoundary>} />
                  <Route path="workspace/inbound-forms" element={<ErrorBoundary><InboundFormsPage /></ErrorBoundary>} />
                  <Route path="crm/leads" element={<ErrorBoundary><LeadsPage /></ErrorBoundary>} />
                  <Route path="crm/pipeline" element={<Navigate to="../crm/deals?view=board" replace />} />
                  <Route path="crm/deals" element={<ErrorBoundary><DealsPage /></ErrorBoundary>} />
                  <Route path="crm/lead-generation" element={<ErrorBoundary><LeadGenerationPage /></ErrorBoundary>} />
                  <Route path="crm/icp" element={<ErrorBoundary><IcpPage /></ErrorBoundary>} />
                  <Route path="crm/linkedin-outreach" element={<ErrorBoundary><LinkedInOutreachPage /></ErrorBoundary>} />
                  <Route path="clients" element={<ErrorBoundary><ClientsListPage /></ErrorBoundary>} />
                  <Route path="clients/:id" element={<ErrorBoundary><ClientView /></ErrorBoundary>} />

                  <Route path="finance/invoices" element={<ErrorBoundary><InvoicesPage /></ErrorBoundary>} />
                  <Route path="finance/quotes" element={<ErrorBoundary><QuotesPage /></ErrorBoundary>} />
                  <Route path="finance/payments" element={<ErrorBoundary><PaymentsPage /></ErrorBoundary>} />
                  <Route path="hr/employees" element={<RoleGate role="company_admin" allowedRoles={['company_admin', 'system_admin', 'manager']}><ErrorBoundary><EmployeesPage /></ErrorBoundary></RoleGate>} />
                  <Route path="hr/attendance" element={<ErrorBoundary><AttendancePage /></ErrorBoundary>} />
                  <Route path="hr/time-tracking" element={<ErrorBoundary><TimeTrackingPage /></ErrorBoundary>} />
                  <Route path="hr/work-schedule" element={<ErrorBoundary><WorkSchedulePage /></ErrorBoundary>} />
                  <Route path="hr/workforce" element={<RoleGate role="company_admin" allowedRoles={['company_admin', 'system_admin', 'manager']}><ErrorBoundary><WorkforceDashboardPage /></ErrorBoundary></RoleGate>} />
                  <Route path="hr/reports" element={<RoleGate role="company_admin" allowedRoles={['company_admin', 'system_admin', 'manager']}><ErrorBoundary><WorkforceReportsPage /></ErrorBoundary></RoleGate>} />
                  <Route path="hr/payroll" element={<RoleGate role="company_admin" allowedRoles={['company_admin', 'system_admin']}><ErrorBoundary><PayrollPage /></ErrorBoundary></RoleGate>} />
                  <Route path="hr/leave" element={<ErrorBoundary><LeavePage /></ErrorBoundary>} />
                  <Route path="hr/recruitment" element={<RoleGate role="company_admin" allowedRoles={['company_admin', 'system_admin', 'manager']}><ErrorBoundary><RecruitmentPage /></ErrorBoundary></RoleGate>} />
                  <Route path="work/tasks" element={<ErrorBoundary><TasksPage /></ErrorBoundary>} />
                  <Route path="work/calendar" element={<ErrorBoundary><CalendarPage /></ErrorBoundary>} />
                  <Route path="work/inbox" element={<ErrorBoundary><InboxPage /></ErrorBoundary>} />
                  <Route path="email/emails" element={<ErrorBoundary><EmailsPage /></ErrorBoundary>} />
                  <Route path="email/inbox" element={<Navigate to="../email/emails" replace />} />
                  <Route path="email/todos" element={<Navigate to="../work/tasks" replace />} />
                  <Route path="tasks" element={<Navigate to="../work/tasks" replace />} />
                  <Route path="settings" element={<Navigate to="../settings/company" replace />} />
                  <Route path="marketing/meta-ads" element={<ErrorBoundary><MetaAdsManagePage /></ErrorBoundary>} />
                  <Route path="marketing/studio" element={<ErrorBoundary><StudioPage /></ErrorBoundary>} />
                  <Route path="marketing/social" element={<ErrorBoundary><SocialPublishingPage /></ErrorBoundary>} />
                  <Route path="marketing/content" element={<ErrorBoundary><ContentEnginePage /></ErrorBoundary>} />
                  <Route path="marketing/video-studio" element={<Navigate to="../marketing/studio" replace />} />
                  <Route path="crm/power-dialer" element={<ErrorBoundary><ColdCallerPage /></ErrorBoundary>} />
                  <Route path="marketing/cold-caller" element={<KeepQueryRedirect to="../crm/power-dialer" />} />
                  <Route path="marketing/voice-agent" element={<ErrorBoundary><VoiceAgentPage /></ErrorBoundary>} />
                  <Route path="ai/media" element={<Navigate to="../marketing/studio" replace />} />
                  <Route path="pa" element={<ErrorBoundary><ClowdBotPage /></ErrorBoundary>} />
                  <Route path="autopilot" element={<ErrorBoundary><AutopilotPage /></ErrorBoundary>} />
                  <Route path="growth-os/*" element={<ErrorBoundary><GrowthOsPage /></ErrorBoundary>} />
                  <Route path="clowdbot" element={<Navigate to="../pa" replace />} />
                  <Route path="email/bulk" element={<ErrorBoundary><BulkEmailPage /></ErrorBoundary>} />
                  <Route path="email/templates" element={<ErrorBoundary><EmailTemplatesPage /></ErrorBoundary>} />
                  <Route path="settings/company" element={<ErrorBoundary><CompanySettingsPage /></ErrorBoundary>} />
                  <Route path="settings/profile" element={<ErrorBoundary><ProfilePage /></ErrorBoundary>} />
                  <Route path="settings/invitations" element={<RoleGate role="company_admin"><ErrorBoundary><InvitationsPage /></ErrorBoundary></RoleGate>} />
                  <Route path="settings/webhooks" element={<RoleGate role="company_admin"><ErrorBoundary><WebhooksPage /></ErrorBoundary></RoleGate>} />
                  <Route path="settings/ai" element={<RoleGate role="company_admin"><ErrorBoundary><AIConnectionPage /></ErrorBoundary></RoleGate>} />
                  <Route path="workspace/connected-apps" element={<ErrorBoundary><ConnectedAppsPage /></ErrorBoundary>} />
                  <Route path="workspace/documents" element={<ErrorBoundary><DocumentsPage /></ErrorBoundary>} />
                  <Route path="workspace/studio" element={<ErrorBoundary><WorkflowStudioPage /></ErrorBoundary>} />
                  <Route path="workspace/workflow-chat" element={<ErrorBoundary><AutomationPage /></ErrorBoundary>} />
                  <Route path="workspace/operating-manager" element={<ErrorBoundary><OperatingManagerPanel /></ErrorBoundary>} />
                  <Route path="workspace/intelligence" element={<ErrorBoundary><IntelligencePage /></ErrorBoundary>} />
                  <Route path="monitoring" element={<RoleGate role="company_admin"><ErrorBoundary><MonitoringPage /></ErrorBoundary></RoleGate>} />
                  <Route path="help" element={<ErrorBoundary><HelpCenterPage /></ErrorBoundary>} />
                  <Route path="subscription" element={<ErrorBoundary><SubscriptionPage /></ErrorBoundary>} />
                  <Route path="*" element={<NotFound />} />
                </Route>
                {/* Inside the locale, so /en/unknown is not answered in Danish. */}
                <Route path="*" element={<NotFound />} />
              </Route>
              <Route path="*" element={<Suspense fallback={<PageLoader />}><NotFound /></Suspense>} />
            </SentryRoutes>
            <CookieConsentWrapper />
          </BrowserRouter>
        </CurrencyProvider>
        </TenantProvider>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
  </ThemeProvider>
  </ErrorBoundary>
);

export default App;
