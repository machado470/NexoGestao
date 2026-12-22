import { NotificationCenter } from "@/components/NotificationCenter";
import { useNotificationStore } from "@/stores/notificationStore";
import { requestAppNavigation } from "@/lib/navigation-guard";
import { isFinanceAreaRoute } from "@/lib/finance-navigation";
import { MobileAppNavigation } from "@/components/MobileAppNavigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  isPremiumSkinEnabled,
  premiumSkinAttribute,
  useDocumentPremiumSkin,
} from "@/theme/premium/flag";
import {
  Activity,
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ReceiptText,
  CreditCard,
  DollarSign,
  History,
  ClipboardList,
  LayoutDashboard,
  Gauge,
  LogOut,
  Menu,
  Plus,
  Search,
  MessageCircle,
  Moon,
  Settings,
  Shield,
  Sun,
  User,
  Users,
  X,
  Truck,
  CalendarClock,
  ScanBarcode,
  ShoppingBag,
  Warehouse,
  PackagePlus,
  ScrollText,
  Contact,
  Sparkles,
  ChartNoAxesColumn,
} from "lucide-react";

import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { canAny, type Permission, type Role } from "@/lib/rbac";
import {
  annotateNavigationSections,
  describeNavigationRoute,
  isNavigationItemVisible,
  navigationCommercialAttributes,
} from "@/lib/commercial-navigation";
import { CommercialEntitlementsProvider } from "@/lib/commercial-module-gate";
import { onCommercialDenial } from "@/lib/commercial-denial-events";
import { commercialUpgradeHref } from "@/components/CommercialUpgradeNotice";
import { useIsMobile } from "@/hooks/useMobile";
import {
  MAIN_CONTENT_ID,
  SIDEBAR_MOBILE_BREAKPOINT,
  SIDEBAR_NAV_ID,
  SIDEBAR_PUSH_BREAKPOINT,
  resolveInitialSidebarCollapsed,
  resolveSidebarLayout,
  resolveSidebarMode,
  resolveSidebarToggleA11y,
  type SidebarMode,
} from "@/components/sidebarLayout";
import { trpc } from "@/lib/trpc";
import { useNotificationStream } from "@/hooks/useNotificationStream";
import { GlobalSearch } from "@/components/GlobalSearch";
import { BrandSignature } from "@/components/BrandSignature";
import { AppShell } from "@/components/AppShell";
import { CreateMenu, useCreateActions } from "@/components/CreateMenu";
import { PREMIUM_ONLY_NAVIGATION } from "@/lib/mobile-tabs";
import { cn } from "@/lib/utils";
import { ProfileMenu } from "@/components/nexo-ui/ProfileMenu";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { isSafeNotificationRouteHint } from "../../../../../packages/common/src/notification-route";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type MenuItem = {
  id: string;
  label: string;
  route: string;
  icon: React.ComponentType<{ className?: string }>;
  permissions?: Permission[];
  requiredRoles?: Role[];
};

type MenuSection = {
  id: string;
  label: string;
  items: MenuItem[];
};

function isRouteActive(location: string, route: string) {
  return location === route || location.startsWith(`${route}/`) || (route === "/finances" && isFinanceAreaRoute(location));
}

interface MainLayoutProps {
  children: React.ReactNode;
}

// In-memory only (not persisted): survives the per-route MainLayout remount,
// resets on reload.
let rememberedPushSidebarCollapsed = false;

function useViewportSidebarMode(): SidebarMode {
  const [mode, setMode] = useState<SidebarMode>(() =>
    typeof window === "undefined" ? "overlay" : resolveSidebarMode(window.innerWidth)
  );

  useEffect(() => {
    const queries = [SIDEBAR_MOBILE_BREAKPOINT, SIDEBAR_PUSH_BREAKPOINT].map(width =>
      window.matchMedia(`(min-width: ${width}px)`)
    );
    const update = () => setMode(resolveSidebarMode(window.innerWidth));
    update();
    queries.forEach(query => query.addEventListener("change", update));
    return () => queries.forEach(query => query.removeEventListener("change", update));
  }, []);

  return mode;
}

export function MainLayout({ children }: MainLayoutProps) {
  // KPI/top-metrics são definidos por página (dashboard forte, módulos contextuais).
  // O layout principal não deve injetar cards globais para evitar regressão estrutural.
  const [location, navigate] = useLocation();
  const { role, user, logout, isLoggingOut, loading, isAuthenticated } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const premiumSkin = isPremiumSkinEnabled();
  useDocumentPremiumSkin(premiumSkin);
  const trpcUtils = trpc.useUtils();
  const notificationQuery = trpc.dashboard.notificationCenter.list.useQuery(
    { page: 1, limit: 6, category: "all" },
    { enabled: isAuthenticated, retry: false },
  );
  // MOD-06a: direitos comerciais efetivos (somente leitura). Falha aberta: sem dados, a
  // navegação segue só o RBAC.
  const entitlementsQuery = trpc.billing.entitlements.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const entitlements = entitlementsQuery.data ?? null;
  // Lote L (I-3): recusa comercial recebida por qualquer tela (`commercialDenialFromError`, no cache de
  // consultas). Só ocorre com `enforce`; hoje (`off`) nunca é disparada. Um aviso por módulo a cada tela.
  const entitlementsRef = useRef(entitlements);
  entitlementsRef.current = entitlements;
  const canManageBilling = Boolean(role && canAny(role, ["settings:manage"]));
  useEffect(() => {
    const shown = new Set<string>();
    return onCommercialDenial((denial) => {
      const key = denial.module ?? "_";
      if (shown.has(key)) return;
      shown.add(key);
      const name = entitlementsRef.current?.modules.find((module) => module.id === denial.module)?.name ?? "Este módulo";
      toast.info(`${name} não está incluído no plano da sua empresa.`, {
        id: `commercial-denial-${key}`,
        description: canManageBilling ? "Contrate o módulo para liberar esta área." : "Fale com o administrador da sua empresa para contratar o módulo.",
        action: canManageBilling ? { label: "Ver planos", onClick: () => navigate(commercialUpgradeHref(denial.module)) } : undefined,
      });
    });
  }, [location, canManageBilling, navigate]);
  const readingNotifications = useRef(new Set<string>());
  const [notificationReadState, setNotificationReadState] = useState<Record<string, "pending" | "error">>({});
  const clearNotificationReadState = (id: string) => setNotificationReadState(previous => {
    const next = { ...previous };
    delete next[id];
    return next;
  });
  const markNotificationRead = trpc.dashboard.notificationCenter.markAsRead.useMutation({
    onSuccess: (_result, input) => {
      clearNotificationReadState(input.id);
      void Promise.allSettled([
        trpcUtils.dashboard.notificationCenter.list.invalidate(),
        trpcUtils.dashboard.notificationCenter.unreadCount.invalidate(),
        trpcUtils.dashboard.notifications.invalidate(),
      ]);
    },
    onError: (_error, input) => {
      setNotificationReadState(previous => ({ ...previous, [input.id]: "error" }));
    },
    onSettled: (_result, _error, input) => {
      readingNotifications.current.delete(input.id);
    },
  });
  const markRead = (id: string) => {
    if (readingNotifications.current.has(id)) return;
    readingNotifications.current.add(id);
    setNotificationReadState(previous => ({ ...previous, [id]: "pending" }));
    markNotificationRead.mutate({ id });
  };
  const persistentNotifications = notificationQuery.data?.items ?? [];
  const unreadCount = notificationQuery.data?.unreadCount;
  const localNotificationCount = useNotificationStore(state => state.notifications.length);
  const [notificationMenuOpen, setNotificationMenuOpen] = useState(false);
  const notificationStreamStatus = useNotificationStream(isAuthenticated, () => {
    void Promise.all([
      trpcUtils.dashboard.notificationCenter.list.invalidate(),
      trpcUtils.dashboard.notificationCenter.unreadCount.invalidate(),
      trpcUtils.dashboard.notifications.invalidate(),
    ]);
  }, `${user?.id ?? ""}:${user?.organizationId ?? ""}`);

  const isMobile = useIsMobile();
  const viewportSidebarMode = useViewportSidebarMode();
  // Push (>= 1280 px) starts expanded; a manual collapse is kept across navigation
  // in memory only. Overlay and mobile start collapsed. Nothing survives a reload.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    resolveInitialSidebarCollapsed(
      typeof window === "undefined" ? "overlay" : resolveSidebarMode(window.innerWidth),
      rememberedPushSidebarCollapsed
    )
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const createActions = useCreateActions(role, entitlements);
  const canCreate = premiumSkin && createActions.length > 0;

  if (import.meta.env.DEV && import.meta.env.VITE_BOOT_DIAGNOSTICS === "true") {
    // eslint-disable-next-line no-console
    console.info("[LAYOUT] MainLayout mounted", {
      pathname: location,
      hasChildren: Boolean(children),
      loading,
      isAuthenticated,
      userId: user?.id ?? null,
    });
  }

  useEffect(() => {
    if (
      !import.meta.env.DEV ||
      import.meta.env.VITE_BOOT_DIAGNOSTICS !== "true"
    )
      return;
    // eslint-disable-next-line no-console
    console.log("[boot] MainLayout mounted");
    return () => {
      // eslint-disable-next-line no-console
      console.log("[boot] MainLayout unmounted");
    };
  }, []);

  // F2 · Lote 2: grupos Operação, Comercial, Financeiro e Gestão; um ícone diferente por destino.
  const sections: MenuSection[] = [
    {
      id: "operacao",
      label: "Operação",
      items: [
        {
          id: "dashboard",
          label: "Dashboard",
          route: "/executive-dashboard",
          icon: LayoutDashboard,
        },
        {
          id: "luma",
          label: "Luma",
          route: "/luma",
          icon: Sparkles,
        },
        {
          id: "activity",
          label: "Atividade",
          route: "/activity",
          icon: Activity,
        },
        {
          id: "customers",
          label: "Clientes",
          route: "/customers",
          icon: Users,
          permissions: ["customers:read"],
        },
        {
          id: "appointments",
          label: "Agendamentos",
          route: "/appointments",
          icon: CalendarClock,
          permissions: ["appointments:read"],
        },
        {
          id: "calendar",
          label: "Calendário",
          route: "/calendar",
          icon: CalendarDays,
          permissions: ["appointments:read"],
        },
        {
          id: "service-orders",
          label: "Ordens de Serviço",
          route: "/service-orders",
          icon: Briefcase,
          permissions: ["orders:read"],
        },
        {
          id: "quotes", label: "Orçamentos", route: "/quotes", icon: ClipboardList, permissions: ["catalog:read"],
        },
        {
          id: "service-catalog", label: "Catálogo de serviços", route: "/service-catalog", icon: BookOpen, permissions: ["catalog:read"],
        },
        {
          id: "whatsapp",
          label: "WhatsApp",
          route: "/whatsapp",
          icon: MessageCircle,
        },
      ],
    },
    {
      id: "comercial",
      label: "Comercial",
      items: [
        {
          id: "pos", label: "PDV (caixa)", route: "/pos", icon: ScanBarcode, permissions: ["pos:operate"],
        },
        {
          id: "sales-orders", label: "Pedidos de venda", route: "/sales-orders", icon: ShoppingBag, permissions: ["inventory:manage"],
        },
        {
          id: "picking", label: "Separação e envio", route: "/picking", icon: Truck, permissions: ["inventory:manage"],
        },
        {
          id: "purchases", label: "Compras", route: "/purchases", icon: PackagePlus, permissions: ["inventory:manage"],
        },
        {
          id: "inventory", label: "Estoque", route: "/inventory", icon: Warehouse, permissions: ["inventory:manage"],
        },
        {
          id: "commercial-insights", label: "Indicadores comerciais", route: "/commercial-insights", icon: ChartNoAxesColumn, permissions: ["inventory:manage"],
        },
      ],
    },
    {
      id: "financeiro",
      label: "Financeiro",
      items: [
        {
          id: "finances",
          label: "Financeiro",
          route: "/finances",
          icon: DollarSign,
          permissions: ["finance:read"],
        },
        {
          id: "fiscal", label: "Notas fiscais", route: "/fiscal", icon: ReceiptText, permissions: ["fiscal:manage"],
        },
        {
          id: "billing",
          label: "Planos",
          route: "/billing",
          icon: CreditCard,
          permissions: ["settings:manage"],
        },
      ],
    },
    {
      id: "gestao",
      label: "Gestão",
      items: [
        {
          id: "people",
          label: "Pessoas",
          route: "/people",
          icon: Contact,
          permissions: ["people:manage"],
        },
        {
          id: "governance",
          label: "Governança",
          route: "/governance",
          icon: Shield,
          permissions: ["governance:read"],
        },
        {
          id: "timeline",
          label: "Timeline",
          route: "/timeline",
          icon: History,
          permissions: ["reports:read"],
        },
        {
          id: "audit",
          label: "Auditoria",
          route: "/audit",
          icon: ScrollText,
          requiredRoles: ["ADMIN"],
        },
        {
          id: "cockpit",
          label: "Cockpit operacional",
          route: "/cockpit/operations",
          icon: Gauge,
          requiredRoles: ["ADMIN"],
        },
        {
          id: "profile",
          label: "Perfil",
          route: "/profile",
          icon: User,
        },
        {
          id: "settings",
          label: "Configurações",
          route: "/settings",
          icon: Settings,
          requiredRoles: ["ADMIN"],
        },
      ],
    },
  ];

  const visibleSections = useMemo(
    () =>
      annotateNavigationSections(
        sections.map(section => ({
          ...section,
          items: section.items.filter(item => {
            if (!premiumSkin && PREMIUM_ONLY_NAVIGATION.has(item.id)) return false;
            const rbacVisible = (() => {
              if (
                item.requiredRoles?.length &&
                (!role || !item.requiredRoles.includes(role))
              )
                return false;
              if (!item.permissions?.length) return true;
              if (!role) return false;
              return canAny(role, item.permissions);
            })();
            // MOD-06a: o estado comercial não reduz a navegação (ver commercial-navigation.ts).
            return isNavigationItemVisible(
              rbacVisible,
              describeNavigationRoute(item.route, entitlements),
              entitlements
            );
          }),
        })),
        entitlements
      ).filter(section => section.items.length > 0),
    [role, entitlements, premiumSkin]
  );

  const isWhatsAppRoute = isRouteActive(location, "/whatsapp");
  const isLumaRoute = premiumSkin && isRouteActive(location, "/luma");
  const [lumaViewport, setLumaViewport] = useState<{ height: number; keyboard: boolean } | null>(null);
  useEffect(() => {
    if (!isLumaRoute || !isMobile) { setLumaViewport(null); return; }
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      // Safari iOS mantém o layout viewport maior que a área visível ao abrir o teclado.
      // Zoom não é teclado: não ajustar a altura durante acessibilidade/pinch zoom.
      const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 120;
      const next = { height: Math.round(viewport.height), keyboard };
      setLumaViewport(previous => previous?.height === next.height && previous.keyboard === next.keyboard ? previous : next);
    };
    update();
    viewport.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, [isLumaRoute, isMobile]);
  // Mobile keeps being decided by useIsMobile so its behaviour is unchanged;
  // desktop widths pick between overlay (768-1279px) and push (>=1280px).
  const sidebarMode: SidebarMode = isMobile
    ? "mobile"
    : viewportSidebarMode === "push"
      ? "push"
      : "overlay";
  const sidebarLayout = resolveSidebarLayout(sidebarMode, sidebarCollapsed, premiumSkin);
  const desktopSidebarWidth = sidebarLayout.sidebarWidth;
  const isDesktopCollapsedSidebar = sidebarCollapsed && !isMobile;
  // F2 · Lote 2: um único cabeçalho mobile (o do Dashboard V5 aprovado) em todas as páginas.
  const dashboardRoute = location.split(/[?#]/)[0] === "/executive-dashboard";
  const mobileUnifiedHeader = isMobile && premiumSkin;

  useEffect(() => {
    if (!isMobile) return;
    setMobileMenuOpen(false);
    setMobileSearchOpen(false);
  }, [isMobile, location]);

  useEffect(() => setCreateOpen(false), [location]);

  useEffect(() => {
    if (sidebarMode === "push") rememberedPushSidebarCollapsed = sidebarCollapsed;
  }, [sidebarMode, sidebarCollapsed]);

  // Ao cruzar 1280 px redimensionando a janela, a barra assume o padrão da nova faixa.
  const previousSidebarMode = useRef(sidebarMode);
  useEffect(() => {
    if (previousSidebarMode.current === sidebarMode) return;
    previousSidebarMode.current = sidebarMode;
    setSidebarCollapsed(resolveInitialSidebarCollapsed(sidebarMode, rememberedPushSidebarCollapsed));
  }, [sidebarMode]);

  // Indicação de rolagem da navegação: esmaece as bordas quando há itens acima ou abaixo.
  const sidebarNavRef = useRef<HTMLElement>(null);
  const [sidebarNavScroll, setSidebarNavScroll] = useState({ top: false, bottom: false });
  useEffect(() => {
    const nav = sidebarNavRef.current;
    if (!nav) return;
    const update = () => {
      const top = nav.scrollTop > 2;
      const bottom = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2;
      setSidebarNavScroll(prev => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(nav);
    return () => { nav.removeEventListener("scroll", update); observer?.disconnect(); };
  }, [sidebarCollapsed, isMobile, mobileMenuOpen]);

  useEffect(() => {
    if (!sidebarLayout.collapseOnNavigate) return;
    setSidebarCollapsed(true);
  }, [sidebarLayout.collapseOnNavigate, location]);

  useEffect(() => {
    if (!sidebarLayout.collapseOnEscape || sidebarCollapsed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setSidebarCollapsed(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarLayout.collapseOnEscape, sidebarCollapsed]);

  const handleNavigate = (route: string) => {
    navigate(route);
    if (isMobile) setMobileMenuOpen(false);
    else if (sidebarLayout.collapseOnNavigate) setSidebarCollapsed(true);
  };

  const performLogout = async () => {
    try {
      await Promise.race([
        logout(),
        new Promise((_, reject) =>
          window.setTimeout(() => reject(new Error("logout-timeout")), 5000)
        ),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === "logout-timeout") {
        window.location.replace(`/login?logoutFallback=${Date.now()}`);
        return;
      }

      toast.error(
        error instanceof Error ? error.message : "Não foi possível sair da conta."
      );
    }
  };

  const handleLogout = () =>
    requestAppNavigation(() => {
      void performLogout();
    });

  return (
    <AppShell>
      <div
        className={`nexo-app-shell nexo-app app-root ${theme === "dark" ? "dark" : ""} ${isLumaRoute ? "min-h-0" : "min-h-screen"} text-[var(--text-primary)]`}
        data-theme={theme}
        data-skin={premiumSkinAttribute(premiumSkin)}
        data-luma-layout={isLumaRoute ? "true" : undefined}
        data-luma-keyboard={isLumaRoute && isMobile && lumaViewport?.keyboard ? "true" : undefined}
        style={isLumaRoute && isMobile && lumaViewport?.keyboard ? { height: lumaViewport.height } : undefined}
      >
        <a
          href={`#${MAIN_CONTENT_ID}`}
          className="nexo-skip-link sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white"
          onClick={event => {
            event.preventDefault();
            const target = document.getElementById(MAIN_CONTENT_ID);
            target?.focus();
            target?.scrollIntoView({ block: "start" });
          }}
        >
          Pular para o conteúdo
        </a>

        {sidebarLayout.showBackdrop ? (
          // Pointer-only affordance: keyboard users close with Esc or the
          // sidebar toggle, so the backdrop stays out of the Tab order.
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="fixed inset-0 z-30 bg-slate-950/20 nexo-state-transition nexo-sidebar-backdrop"
            onClick={() => setSidebarCollapsed(true)}
          />
        ) : null}

        <div className={cn("flex w-full", isLumaRoute ? "luma-layout-row min-h-0" : "min-h-screen")}>
          {!isMobile ? <aside
            aria-label="Menu lateral"
            className={`nexo-sidebar z-40 flex shrink-0 flex-col overflow-hidden shadow-lg transition-[width,transform] duration-200 ease-out ${
              isMobile
                ? `fixed inset-y-0 left-0 w-[304px] ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"}`
                : "fixed inset-y-0 left-0"
            }`}
            style={{
              width: !isMobile ? `${desktopSidebarWidth}px` : undefined,
              backgroundColor: "var(--app-sidebar-surface, var(--app-sidebar))",
            }}
          >
            <div
              className={`nexo-sidebar-header border-b border-[var(--border)] py-2 ${
                isDesktopCollapsedSidebar ? "px-2" : "px-3.5"
              }`}
            >
              <div
                className={`flex items-center gap-2 ${
                  isDesktopCollapsedSidebar
                    ? "relative min-h-10 w-full justify-start"
                    : "justify-between"
                }`}
              >
                <button
                  type="button"
                  aria-label="NexoGestão, ir para o Dashboard"
                  onClick={() => handleNavigate("/executive-dashboard")}
                  className={`flex min-w-0 items-center ${
                    isDesktopCollapsedSidebar ? "justify-start" : ""
                  }`}
                >
                  <BrandSignature compact={isDesktopCollapsedSidebar} />
                </button>

                {!isMobile ? (
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(prev => !prev)}
                    {...resolveSidebarToggleA11y(sidebarCollapsed)}
                    className={`rounded-lg border border-[var(--border)] text-[var(--text-muted)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/35 ${
                      isDesktopCollapsedSidebar
                        ? "nexo-sidebar-toggle absolute right-0 top-1/2 grid size-8 -translate-y-1/2 place-items-center"
                        : "nexo-sidebar-toggle grid size-8 place-items-center"
                    }`}
                  >
                    {sidebarCollapsed ? (
                      <ChevronRight className="h-4 w-4" />
                    ) : (
                      <ChevronLeft className="h-4 w-4" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/35"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            <nav
              id={SIDEBAR_NAV_ID}
              aria-label="Navegação principal"
              ref={sidebarNavRef}
              data-scroll-top={sidebarNavScroll.top || undefined}
              data-scroll-bottom={sidebarNavScroll.bottom || undefined}
              className={cn("nexo-sidebar-nav min-h-0 flex-1 overflow-y-auto px-2.5 py-3", premiumSkin && "py-4")}
            >
              <div className={premiumSkin ? "space-y-4" : "space-y-5"}>
                {visibleSections.map(section => (
                  <section key={section.id} className={premiumSkin ? "space-y-1.5" : "space-y-2"}>
                    {!sidebarCollapsed || isMobile ? (
                      <p className={cn("px-2 text-[10px] font-semibold uppercase text-[var(--text-muted)]", premiumSkin ? "tracking-[0.12em]" : "tracking-[0.24em]")}>
                        {section.label}
                      </p>
                    ) : (
                      // Recolhida: um traço separa os grupos, sem texto cortado.
                      <div role="separator" aria-label={section.label} className="nexo-sidebar-group-rule mx-auto h-px w-8 bg-[var(--border)] first:hidden" />
                    )}
                    <div className="space-y-1">
                      {section.items.map(item => {
                        const active = isRouteActive(location, item.route);
                        const Icon = item.icon;

                        return (
                          <button
                            key={item.id}
                            type="button"
                            {...navigationCommercialAttributes(item.commercial)}
                            title={item.label}
                            aria-label={item.label}
                            aria-current={active ? "page" : undefined}
                            onClick={() => handleNavigate(item.route)}
                            className={`nexo-sidebar-item group nexo-state-transition ${active ? "nexo-sidebar-item-active" : ""} ${
                              sidebarCollapsed && !isMobile
                                ? "h-11 justify-center px-0"
                                : ""
                            }`}
                          >
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                active
                                  ? "text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
                              }`}
                            />
                            {!sidebarCollapsed || isMobile ? (
                              <span className="truncate text-sm font-medium">
                                {item.label}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </nav>

            <div className="border-t border-[var(--border)] p-3">
              <button
                type="button"
                onClick={toggleTheme}
                title={
                  theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"
                }
                aria-label={
                  theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"
                }
                className={`nexo-sidebar-item w-full ${sidebarCollapsed && !isMobile ? "h-11 justify-center px-0" : ""}`}
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
                {!sidebarCollapsed || isMobile ? (
                  <span>{theme === "dark" ? "Tema claro" : "Tema escuro"}</span>
                ) : null}
              </button>
            </div>
          </aside> : null}

          <div
            data-sidebar-collapsed={
              !isMobile && sidebarCollapsed ? "true" : "false"
            }
            data-sidebar-expanded={
              !isMobile && !sidebarCollapsed ? "true" : "false"
            }
            className={cn(
              "flex min-w-0 flex-1 flex-col",
              !isMobile &&
                "transition-[margin-left] duration-200 ease-out motion-reduce:transition-none"
            )}
            style={
              !isMobile
                ? { marginLeft: `${sidebarLayout.contentOffset}px` }
                : undefined
            }
          >
            {!(isLumaRoute && isMobile) ? <header className="nexo-topbar z-20 nexo-state-transition" data-mobile-header={isMobile || undefined} data-mobile-unified={mobileUnifiedHeader || undefined} data-dashboard-route={(mobileUnifiedHeader && dashboardRoute) || undefined}>
              {/* Dashboard Original: the greeting lives in the page (MobileHome), below this single header row. */}
              <div className="nexo-topbar-grid">
                <div className="nexo-topbar-content-grid">
                  <div className="flex min-w-0 items-center gap-2 md:gap-2.5">
                    {mobileUnifiedHeader ? <>
                      <button type="button" className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-[var(--text-primary)]" aria-label="Abrir menu" onClick={() => setMobileMenuOpen(true)}><Menu className="size-5" /></button>
                      <button type="button" className="nexo-topbar-control nexo-dashboard-search min-w-0 flex-1" aria-label="Buscar no Nexo" onClick={() => setMobileSearchOpen(true)}><Search className="size-[18px] shrink-0" /><span className="min-w-0 truncate text-sm">Buscar no Nexo...</span></button>
                    </> : isMobile ? <>
                      <button type="button" onClick={() => handleNavigate("/executive-dashboard")} className="min-h-11 min-w-0 flex-1 truncate text-left text-base font-semibold tracking-tight" aria-label="NexoGestão, início">NexoGestão<span className="text-[var(--nx-brand-text,var(--accent-primary))]">.</span></button>
                      <button type="button" className="nexo-topbar-control" aria-label="Buscar" onClick={() => setMobileSearchOpen(true)}><Search className="h-5 w-5" /></button>
                    </> : <div className="nexo-topbar-search-slot min-w-0 self-center"><GlobalSearch keyboardShortcut={premiumSkin} /></div>}
                  </div>

                  <div className="flex items-center justify-end gap-1.5 md:gap-2">
                    {/* O Dashboard V5 já tem as próprias ações rápidas: o cabeçalho aprovado dele não muda. */}
                    {canCreate && !isRouteActive(location, "/executive-dashboard") ? (
                      <button type="button" className={cn("nexo-topbar-control", mobileUnifiedHeader && "nexo-dashboard-icon-control")} aria-label="Criar" aria-haspopup="dialog" onClick={() => setCreateOpen(true)}><Plus className="h-5 w-5" /></button>
                    ) : null}
                    <DropdownMenu open={notificationMenuOpen} onOpenChange={setNotificationMenuOpen}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className={cn("nexo-topbar-control relative", mobileUnifiedHeader && "nexo-dashboard-icon-control")}
                          aria-label="Notificações"
                        >
                          <Bell className={mobileUnifiedHeader ? "size-5" : "h-4 w-4"} />
                          {(unreadCount ?? 0) + (isMobile ? localNotificationCount : 0) > 0 ? (
                            <span className="nexo-notification-count absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-[var(--text-primary)]">
                              {Math.min((unreadCount ?? 0) + (isMobile ? localNotificationCount : 0), 9)}
                            </span>
                          ) : null}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="max-h-[70dvh] w-[min(360px,calc(100vw-2rem))] overflow-y-auto nexo-floating-panel"
                      >
                        <DropdownMenuLabel className="flex flex-col items-start gap-1 whitespace-normal px-3 py-2">
                          <span>Notificações</span>
                          <span className="text-xs font-normal text-[var(--text-muted)]">
                            {notificationStreamStatus === "connected" ? "Atualização em tempo real ativa" :
                              notificationStreamStatus === "reconnecting" || notificationStreamStatus === "connecting" ? "Reconectando atualizações…" :
                                "Dados disponíveis por consulta"}
                          </span>
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {isMobile && localNotificationCount > 0 ? (
                          <NotificationCenter inline onAction={() => setNotificationMenuOpen(false)} />
                        ) : null}
                        {notificationQuery.isLoading ? (
                          <div className="px-3 py-8 text-center text-sm text-[var(--text-muted)]">Carregando notificações…</div>
                        ) : notificationQuery.isError ? (
                          <div className="px-3 py-8 text-center">
                            <p className="text-sm text-[var(--danger)]">Não foi possível carregar as notificações.</p>
                            <button type="button" onClick={() => notificationQuery.refetch()} className="mt-2 min-h-11 px-2 text-sm font-medium text-[var(--accent)]">Tentar novamente</button>
                          </div>
                        ) : persistentNotifications.length === 0 ? (
                          <div className="px-3 py-8 text-center">
                            <Bell className="mx-auto h-5 w-5 text-[var(--text-muted)]" />
                            <p className="mt-2 text-sm text-[var(--text-muted)]">{isMobile && localNotificationCount > 0 ? "Nenhuma outra notificação." : "Nenhuma notificação no momento."}</p>
                          </div>
                        ) : persistentNotifications.map(item => {
                          const safeRouteHint = isSafeNotificationRouteHint(item.routeHint) ? item.routeHint : null;
                          return (
                          <div key={item.id} className="min-w-0">
                          <DropdownMenuItem
                            className={cn("flex min-h-11 min-w-0 flex-col items-start gap-1 whitespace-normal rounded-xl px-3 py-2", safeRouteHint && "cursor-pointer", !item.read && "bg-[var(--surface-subtle)]")}
                            onSelect={evt => {
                              evt.preventDefault();
                              if (!item.read) markRead(item.id);
                              if (safeRouteHint) { setNotificationMenuOpen(false); navigate(safeRouteHint); }
                            }}
                          >
                            <p className="w-full break-words text-sm font-medium text-[var(--app-overlay-text)]">{item.title}</p>
                            <p className="w-full break-words text-xs text-[var(--text-muted)]">{item.message}</p>
                          </DropdownMenuItem>
                          {!item.read && notificationReadState[item.id] === "pending" ? (
                            <p role="status" className="px-3 py-2 text-xs text-[var(--text-muted)]">Marcando como lida…</p>
                          ) : null}
                          {!item.read && notificationReadState[item.id] === "error" ? (
                            <div className="px-3 py-2 text-sm">
                              <p role="alert">Não foi possível marcar esta notificação como lida.</p>
                              <DropdownMenuItem className="min-h-11 cursor-pointer text-[var(--app-overlay-text)] focus:text-[var(--app-overlay-text)] underline underline-offset-4" aria-label={`Tentar marcar como lida: ${item.title}`} onSelect={event => { event.preventDefault(); markRead(item.id); }}>
                                Tentar novamente
                              </DropdownMenuItem>
                            </div>
                          ) : null}
                          </div>
                          );
                        })}
                      </DropdownMenuContent>
                    </DropdownMenu>

                    {premiumSkin ? (
                      // V5: avatar circle (34 px, 44 px target) + floating profile panel; never shifts the header.
                      <ProfileMenu
                        name={user?.name ?? "Usuário"}
                        email={user?.email}
                        photoUrl={null}
                        onLogout={() => void handleLogout()}
                        loggingOut={isLoggingOut}
                        items={[
                          { key: "profile", label: "Meu perfil", Icon: User, onSelect: () => navigate("/profile") },
                          ...(canVisitMobileRoute(role, "/settings") ? [{ key: "settings", label: "Configurações", Icon: Settings, onSelect: () => navigate("/settings") }] : []),
                          { key: "theme", label: "Aparência", Icon: theme === "dark" ? Moon : Sun, value: theme === "dark" ? "Escuro" : "Claro", onSelect: () => toggleTheme?.() },
                        ]}
                      />
                    ) : (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="nexo-topbar-control h-9 px-2.5"
                            aria-label="Minha conta"
                          >
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-elevated)] text-[var(--text-primary)]"><User className="h-4 w-4" /></div>
                            <span className="hidden max-w-28 truncate md:block">
                              {user?.name ?? "Usuário"}
                            </span>
                            <ChevronDown className="hidden h-4 w-4 text-[var(--text-muted)] md:block" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52 p-1">
                          <DropdownMenuLabel className="px-2 py-1.5">
                            <p className="truncate text-xs font-semibold text-[var(--app-overlay-text)]">
                              {user?.name ?? "Usuário"}
                            </p>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">
                              {user?.email ?? "Sem e-mail"}
                            </p>
                          </DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="min-h-11 rounded-md px-2 text-sm text-[var(--app-overlay-text)] focus:text-[var(--app-overlay-text)]"
                            onClick={() => navigate("/profile")}
                          >
                            <User className="mr-2 h-4 w-4" /> Perfil
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11 rounded-md px-2 text-sm text-[var(--app-overlay-text)] focus:text-[var(--app-overlay-text)]"
                            onClick={toggleTheme}
                          >
                            {theme === "dark" ? (
                              <Sun className="mr-2 h-4 w-4" />
                            ) : (
                              <Moon className="mr-2 h-4 w-4" />
                            )}{" "}
                            Tema
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => void handleLogout()}
                            disabled={isLoggingOut}
                            className="min-h-11 rounded-md px-2 text-sm text-[var(--app-overlay-text)] focus:text-[var(--app-overlay-text)]"
                          >
                            <LogOut className="mr-2 h-4 w-4" /> Sair
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>
              </div>
            </header> : null}

            <main
              id={MAIN_CONTENT_ID}
              tabIndex={-1}
              data-scrollbar="nexo"
              data-luma-content={isLumaRoute ? "true" : undefined}
              style={isMobile && !isLumaRoute ? { paddingBottom: "calc(88px + env(safe-area-inset-bottom, 0px))" } : undefined}
              className={cn(
                "nexo-app-content nexo-section-reveal focus:outline-none mt-0 min-h-0 flex-1 md:mt-0",
                isLumaRoute ? "flex flex-col overflow-hidden" : "overflow-auto px-3 pb-4 md:px-4 md:pb-5",
                isWhatsAppRoute
                  ? "mt-0 overflow-hidden px-3 pb-0 pt-0 md:mt-0 md:px-4 md:pb-0"
                  : undefined
              )}
            >
              {/* Lote F: seções que consultam outro módulo degradam por este contexto (commercial-module-gate). */}
              <CommercialEntitlementsProvider value={entitlements}>
                {children}
              </CommercialEntitlementsProvider>
            </main>
          </div>
        </div>

        {isMobile && !isLumaRoute ? <MobileAppNavigation
          sections={visibleSections} location={location} entitlements={entitlements}
          financeAllowed={Boolean(role && canAny(role,["finance:read"]))}
          onNavigate={handleNavigate} menuOpen={mobileMenuOpen} onMenuChange={setMobileMenuOpen}
          searchOpen={mobileSearchOpen} onSearchChange={setMobileSearchOpen}
          theme={theme} onThemeToggle={() => toggleTheme?.()}
        /> : null}
        {canCreate ? <CreateMenu open={createOpen} onOpenChange={setCreateOpen} actions={createActions} navigate={handleNavigate} /> : null}
      </div>
    </AppShell>
  );
}
