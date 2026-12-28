import type { ComponentType } from "react";
import {
  CalendarDays,
  ChartNoAxesColumn,
  CreditCard,
  HeartPulse,
  ListChecks,
  PackagePlus,
  ReceiptText,
  Scale,
  Settings,
  ShoppingBag,
  Truck,
  User,
  Wallet,
  Warehouse,
} from "lucide-react";
import { routeMatches, type TenantEntitlements } from "./commercial-navigation";
import { commercialRouteAccess } from "./commercial-route-access";
import { canVisitMobileRoute } from "./mobile-navigation";
import type { Role } from "./rbac";

export type NavigationDestination = {
  /** Identificador do antigo item do menu; mantém válida a ordem que cada pessoa salvou. */
  id: string;
  /** Nome na aba interna. */
  label: string;
  route: string;
  icon: ComponentType<{ className?: string }>;
};

/**
 * Áreas do menu que reúnem mais de uma página. A chave é o id do item no menu e a ordem é a das abas.
 * Fonte única do menu lateral, do menu do celular e das abas internas. A autorização continua em
 * `canVisitMobileRoute` (papel) e `commercialRouteAccess` (plano); aqui não há regra de acesso.
 */
export const NAVIGATION_AREAS = {
  appointments: [
    { id: "appointments", label: "Lista", route: "/appointments", icon: ListChecks },
    { id: "calendar", label: "Calendário", route: "/calendar", icon: CalendarDays },
  ],
  commerce: [
    { id: "sales-orders", label: "Pedidos de venda", route: "/sales-orders", icon: ShoppingBag },
    { id: "inventory", label: "Estoque", route: "/inventory", icon: Warehouse },
    { id: "picking", label: "Separação e envio", route: "/picking", icon: Truck },
    { id: "purchases", label: "Compras", route: "/purchases", icon: PackagePlus },
    { id: "commercial-insights", label: "Indicadores comerciais", route: "/commercial-insights", icon: ChartNoAxesColumn },
    { id: "fiscal", label: "Notas fiscais", route: "/fiscal", icon: ReceiptText },
  ],
  finances: [
    { id: "finances", label: "Geral e operações", route: "/finances", icon: Wallet },
    { id: "financial-health", label: "Saúde financeira", route: "/financial-health", icon: HeartPulse },
    { id: "financial-ledger", label: "Conciliação", route: "/financial-ledger", icon: Scale },
  ],
  account: [
    { id: "profile", label: "Meu perfil", route: "/profile", icon: User },
    { id: "settings", label: "Configurações da empresa", route: "/settings", icon: Settings },
    { id: "billing", label: "Assinatura e planos", route: "/billing", icon: CreditCard },
  ],
} as const satisfies Record<string, readonly NavigationDestination[]>;

export type NavigationAreaId = keyof typeof NAVIGATION_AREAS;

const areaRoutes = (id: string): readonly NavigationDestination[] =>
  Object.prototype.hasOwnProperty.call(NAVIGATION_AREAS, id) ? NAVIGATION_AREAS[id as NavigationAreaId] : [];

/** Páginas da área que a pessoa pode abrir; a primeira é a entrada do menu. */
export function areaDestinations(
  area: NavigationAreaId,
  role: Role | null,
  entitlements: TenantEntitlements | null | undefined,
  hidesItems?: boolean,
): NavigationDestination[] {
  return areaRoutes(area).filter(({ route }) =>
    canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements, hidesItems).kind === "allow"
  );
}

/** Um item fica ativo na própria rota, abaixo dela e em qualquer aba da sua área. */
export function isMenuItemActive(location: string, item: { id: string; route: string }): boolean {
  return [item, ...areaRoutes(item.id)].some(({ route }) => routeMatches(location, route));
}

const AREA_BY_FORMER_ITEM = new Map(
  Object.entries(NAVIGATION_AREAS).flatMap(([area, destinations]) => destinations.map(({ id }) => [id as string, area] as const))
);

/** Troca, na ordem salva, os itens que viraram abas pela área que os reúne, sem repetir. */
export function migrateSavedMenu(saved: unknown): string[] {
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.filter((id): id is string => typeof id === "string").map(id => AREA_BY_FORMER_ITEM.get(id) ?? id))];
}
