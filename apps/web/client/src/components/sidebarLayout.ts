export const SIDEBAR_COLLAPSED_WIDTH = 88;
export const SIDEBAR_EXPANDED_WIDTH = 292;
/** Premium V5: compact expanded rail; legacy width remains available for rollback. */
export const PREMIUM_SIDEBAR_EXPANDED_WIDTH = 252;
/** Below this width the app uses the mobile navigation (same as useIsMobile). */
export const SIDEBAR_MOBILE_BREAKPOINT = 768;
/** From this width the expanded sidebar takes real space instead of overlaying. */
export const SIDEBAR_PUSH_BREAKPOINT = 1280;

/**
 * - mobile: no desktop sidebar (bottom navigation + drawer).
 * - overlay: expanded sidebar floats over the page with a backdrop.
 * - push: expanded sidebar takes real space and the content follows it.
 */
export type SidebarMode = "mobile" | "overlay" | "push";

export type SidebarLayout = {
  mode: SidebarMode;
  sidebarWidth: number;
  contentOffset: number;
  showBackdrop: boolean;
  collapseOnNavigate: boolean;
  collapseOnEscape: boolean;
};

export function resolveSidebarMode(viewportWidth: number): SidebarMode {
  if (!Number.isFinite(viewportWidth) || viewportWidth < SIDEBAR_MOBILE_BREAKPOINT) {
    return "mobile";
  }
  return viewportWidth >= SIDEBAR_PUSH_BREAKPOINT ? "push" : "overlay";
}

export function resolveSidebarLayout(
  mode: SidebarMode,
  collapsed: boolean,
  premium = false
): SidebarLayout {
  if (mode === "mobile") {
    return {
      mode,
      sidebarWidth: 0,
      contentOffset: 0,
      showBackdrop: false,
      collapseOnNavigate: false,
      collapseOnEscape: false,
    };
  }

  const sidebarWidth = collapsed
    ? SIDEBAR_COLLAPSED_WIDTH
    : premium ? PREMIUM_SIDEBAR_EXPANDED_WIDTH : SIDEBAR_EXPANDED_WIDTH;

  if (mode === "push") {
    return {
      mode,
      sidebarWidth,
      contentOffset: sidebarWidth,
      showBackdrop: false,
      collapseOnNavigate: false,
      collapseOnEscape: false,
    };
  }

  return {
    mode,
    sidebarWidth,
    contentOffset: SIDEBAR_COLLAPSED_WIDTH,
    showBackdrop: !collapsed,
    collapseOnNavigate: true,
    collapseOnEscape: true,
  };
}

/**
 * F2 · Lote 2: em push (>= 1280 px) a barra começa EXPANDIDA, com nomes e grupos.
 * Cada rota monta seu próprio MainLayout; se a pessoa recolher a barra, essa escolha
 * sobrevive à troca de rota (memória da página, nada gravado no navegador). Em overlay
 * (768–1279 px) e no celular ela sempre começa recolhida/compacta.
 */
export function resolveInitialSidebarCollapsed(
  mode: SidebarMode,
  rememberedPushCollapsed: boolean
): boolean {
  return mode !== "push" || rememberedPushCollapsed;
}

export const MAIN_CONTENT_ID = "conteudo-principal";
export const SIDEBAR_NAV_ID = "nexo-sidebar-nav";

export type SidebarToggleA11y = {
  "aria-label": string;
  "aria-expanded": boolean;
  "aria-controls": string;
  title: string;
};

/** Accessible attributes of the desktop expand/collapse sidebar button. */
export function resolveSidebarToggleA11y(collapsed: boolean): SidebarToggleA11y {
  const label = collapsed ? "Expandir menu lateral" : "Recolher menu lateral";
  return {
    "aria-label": label,
    "aria-expanded": !collapsed,
    "aria-controls": SIDEBAR_NAV_ID,
    title: label,
  };
}
