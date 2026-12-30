import { useEffect, useId, useState } from "react";
import { NavLink as RouterNavLink, useNavigate, useParams, useLocation } from "react-router-dom";
import { isLocale, useI18n } from "@/lib/i18n";
import { toast } from 'sonner';
import { tx } from '@/lib/inlineI18n';
import { useAuth } from "@/hooks/useAuth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type Icon, Plus, List, SidebarSimple, User, SignOut, CaretDown, SquaresFour, GearSix } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { useMyBlockedModules } from "@/hooks/api/useModuleAccess";
import {
  CORE_ACCENT, TOOL_NAV, TOUR_REVEAL_EVENT, isAdvancedRoute, isAllowed, visibleAdvancedNav, visibleCoreNav, type NavEntry,
} from "@/lib/coreNav";

/* Reference-styled dark liquid-glass rail — floats over the app background,
   the same premium look regardless of the active app theme. Phosphor duotone
   icons, tinted per section. */
const PANEL = "border border-white/10 bg-[#15181f]/85 backdrop-blur-2xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.6)]";
const ACTIVE_GREEN = "#37D67A";

interface NavItem { label: string; path: string; icon: Icon; dataTour?: string; }

function toItem(entry: NavEntry, t: (key: string) => string): NavItem {
  return { label: t(entry.labelKey), path: entry.path, icon: entry.icon, dataTour: entry.dataTour };
}

interface Props { onOpenPalette: () => void; }

function RailItem({ item, base, collapsed, accent, onNavigate }: { item: NavItem; base: string; collapsed: boolean; accent: string; onNavigate?: () => void }) {
  const link = (
    <RouterNavLink
      to={`${base}/${item.path}`}
      onClick={onNavigate}
      data-tour={item.dataTour}
      end
      className={({ isActive }) => cn(
        "group relative flex items-center rounded-xl text-[13.5px] transition-colors",
        collapsed ? "h-11 w-11 justify-center" : "gap-3 px-3 py-2.5",
        isActive ? "bg-white/[0.08] text-white" : "text-white/65 hover:bg-white/[0.05] hover:text-white",
      )}
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full" style={{ background: ACTIVE_GREEN }} aria-hidden="true" />}
          <item.icon size={20} weight="duotone" className={cn("shrink-0 transition-opacity", isActive ? "opacity-100" : "opacity-90 group-hover:opacity-100")} style={{ color: accent }} aria-hidden="true" />
          {!collapsed && <span className="truncate font-medium">{item.label}</span>}
        </>
      )}
    </RouterNavLink>
  );
  if (!collapsed) return <li>{link}</li>;
  return (
    <li>
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
    </li>
  );
}

function AdvancedToggle({ open, controls, label, collapsed, onToggle }: { open: boolean; controls: string; label: string; collapsed: boolean; onToggle: () => void }) {
  const button = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={collapsed ? label : undefined}
      className={cn(
        "flex w-full items-center rounded-xl text-[12.5px] font-medium text-white/55 transition-colors hover:bg-white/[0.05] hover:text-white",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40",
        collapsed ? "h-11 w-11 justify-center" : "gap-3 px-3 py-2",
      )}
    >
      <SquaresFour size={18} weight="duotone" className="shrink-0" aria-hidden="true" />
      {!collapsed && <span className="flex-1 truncate text-left">{label}</span>}
      <CaretDown size={14} weight="bold" className={cn("shrink-0 transition-transform", open && "rotate-180", collapsed && "hidden")} aria-hidden="true" />
    </button>
  );
  if (!collapsed) return button;
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function RailContent({ onNavigate, collapsed, onToggleCollapse }: { onNavigate?: () => void; collapsed: boolean; onToggleCollapse?: () => void }) {
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : "en";
  const base = `/${locale}/app`;
  const navigate = useNavigate();
  const location = useLocation();
  const { profile, logout } = useAuth();
  const { t } = useI18n();
  const blockedModules = useMyBlockedModules();
  const core = visibleCoreNav(blockedModules).map(e => toItem(e, t));
  const advanced = visibleAdvancedNav(blockedModules);
  const onAdvancedRoute = isAdvancedRoute(location.pathname);
  // Opens itself when the URL is one of its pages (deep link, back button,
  // command palette), and otherwise stays the way the user left it.
  const [advancedOpen, setAdvancedOpen] = useState(onAdvancedRoute);
  useEffect(() => { if (onAdvancedRoute) setAdvancedOpen(true); }, [onAdvancedRoute, location.pathname]);
  // The onboarding tour can point at an anchor inside "More modules" (Leads, Assistant).
  const advancedAnchors = advanced.flatMap(g => g.items.map(e => e.dataTour)).filter(Boolean).join(',');
  useEffect(() => {
    const onReveal = (e: Event) => {
      const anchor = (e as CustomEvent<string>).detail;
      if (typeof anchor === 'string' && advancedAnchors.split(',').includes(anchor)) setAdvancedOpen(true);
    };
    window.addEventListener(TOUR_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(TOUR_REVEAL_EVENT, onReveal);
  }, [advancedAnchors]);
  const advancedId = useId();
  const advancedLabel = t("coreNav.moreModules");

  const name = profile?.full_name || profile?.email || "";
  const initials = (name || "?").split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase();
  const hour = new Date().getHours();
  const greeting = t(hour < 12 ? "dashboard.greetingMorning" : hour < 18 ? "dashboard.greetingAfternoon" : "dashboard.greetingEvening");

  const tools = TOOL_NAV.filter(e => isAllowed(e.path, blockedModules)).map(e => toItem(e, t));

  return (
    <div className={cn("flex h-full w-full flex-col rounded-2xl text-white", PANEL, collapsed ? "p-2" : "p-3")}>
      {/* Profile */}
      <div className={cn("flex items-center gap-2.5", collapsed ? "flex-col" : "")}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={cn("flex min-w-0 items-center gap-2.5 rounded-xl p-1 transition-colors hover:bg-white/5", collapsed ? "justify-center" : "flex-1")} aria-label={t("nav.accountMenu")}>
              <Avatar className="h-9 w-9 shrink-0 ring-2 ring-white/10"><AvatarImage src={profile?.avatar_url || undefined} /><AvatarFallback className="bg-white/10 text-[11px] font-semibold text-white">{initials}</AvatarFallback></Avatar>
              {!collapsed && (
                <div className="min-w-0 flex-1 text-left">
                  <p className="truncate text-[10.5px] text-white/45">{greeting} 👋</p>
                  <p className="truncate text-[13.5px] font-semibold leading-tight text-white">{name}</p>
                </div>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={collapsed ? "right" : "bottom"} align="start" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="truncate text-sm">{name}</div>
              {profile?.full_name && <div className="truncate text-xs text-muted-foreground">{profile.email}</div>}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate(`${base}/settings/profile`)}><User className="mr-2" size={16} /> {t("nav.profile") || "Profil"}</DropdownMenuItem>
            {isAllowed("settings/company", blockedModules) && (
              <DropdownMenuItem onClick={() => navigate(`${base}/settings/company`)}><GearSix className="mr-2" size={16} /> {t("nav.settings")}</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={async () => { try { await logout(); navigate(`/${locale}/auth/login`, { replace: true }); } catch { toast.error(tx('Du blev ikke logget ud. Prøv igen.', 'You were not signed out. Try again.')); } }} className="text-destructive focus:text-destructive"><SignOut className="mr-2" size={16} /> {t("common.signOut") || "Log ud"}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {onToggleCollapse && (
          <button onClick={onToggleCollapse} className="hidden shrink-0 rounded-lg p-1.5 text-white/40 transition-colors hover:bg-white/5 hover:text-white md:block" aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}>
            <SidebarSimple size={18} weight="duotone" />
          </button>
        )}
      </div>

      <div className="my-3 h-px bg-white/[0.07]" />

      {/* Nav: the core money path first, everything else behind "More modules". */}
      <nav className="flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden pr-0.5">
        <ul className="space-y-0.5 pb-1" aria-label={t("coreNav.core")}>
          {core.map(item => <RailItem key={item.path} item={item} base={base} collapsed={collapsed} accent={CORE_ACCENT} onNavigate={onNavigate} />)}
        </ul>
        {advanced.length > 0 && (
          <div className="pt-1">
            <AdvancedToggle
              open={advancedOpen}
              controls={advancedId}
              label={advancedLabel}
              collapsed={collapsed}
              onToggle={() => setAdvancedOpen(o => !o)}
            />
            {advancedOpen && (
              <div id={advancedId} className="pt-1">
                {advanced.map(group => (
                  <div key={group.section} className="pb-1">
                    {!collapsed && <div className="px-3 pb-1.5 pt-0.5 text-[11px] font-medium text-white/35">{t(group.labelKey)}</div>}
                    <ul className="space-y-0.5" aria-label={t(group.labelKey)}>
                      {group.items.map(entry => <RailItem key={entry.path} item={toItem(entry, t)} base={base} collapsed={collapsed} accent={group.accent} onNavigate={onNavigate} />)}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Tools row */}
      {!collapsed && tools.length > 0 && (
        <div className="mt-3">
          <div className="px-1 pb-1.5 text-[11px] font-medium text-white/35">{t("nav.tools")}: {tools.length}</div>
          <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.04] p-1.5">
            {tools.map(tool => (
              <Tooltip key={tool.path} delayDuration={0}>
                <TooltipTrigger asChild>
                  <button onClick={() => { navigate(`${base}/${tool.path}`); onNavigate?.(); }} className="grid h-8 flex-1 place-items-center rounded-lg text-white/55 transition-colors hover:bg-white/[0.07] hover:text-white" aria-label={tool.label}>
                    <tool.icon size={17} weight="duotone" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{tool.label}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      )}

      {/* Create CTA */}
      <button
        onClick={() => { navigate(`${base}/work/tasks?create=true`); onNavigate?.(); }}
        className={cn("mt-3 flex items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.04] transition-colors hover:bg-white/[0.07]", collapsed ? "h-12 w-12 mx-auto" : "flex-col gap-2 p-4")}
        aria-label={t("nav.createNew")}
      >
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#3B82F6] text-white shadow-[0_8px_24px_-6px_rgba(59,130,246,0.7)]"><Plus size={22} weight="bold" /></span>
        {!collapsed && <span className="text-[13px] font-medium text-white">{t("nav.createNew")}</span>}
      </button>
    </div>
  );
}

export function WorkspaceRail(_props: Props) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("sidebar_collapsed_v1") === "1"; } catch { return false; }
  });
  const toggle = () => setCollapsed(prev => {
    const next = !prev;
    try { localStorage.setItem("sidebar_collapsed_v1", next ? "1" : "0"); } catch { /* ignore */ }
    return next;
  });

  return (
    <aside
      className={cn("hidden shrink-0 p-3 md:block", collapsed ? "w-[88px]" : "w-[280px]")}
      aria-label={t("nav.workspaceNavigation")}
    >
      <div className="sticky top-3 h-[calc(100vh-1.5rem)]">
        <RailContent collapsed={collapsed} onToggleCollapse={toggle} />
      </div>
    </aside>
  );
}

export function WorkspaceRailMobileTrigger() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { t } = useI18n();

  return (
    <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
      <SheetTrigger asChild>
        <button className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-border/70 bg-card text-muted-foreground hover:text-foreground md:hidden" aria-label={t("nav.openMenu")}>
          <List size={18} weight="bold" />
        </button>
      </SheetTrigger>
      <SheetContent side="left" className="w-[300px] border-0 bg-transparent p-2">
        <SheetTitle className="sr-only">{t("nav.workspaceNavigation")}</SheetTitle>
        <div className="h-full">
          <RailContent collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
