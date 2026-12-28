import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TenantEntitlements } from "./commercial-navigation";
import { NAVIGATION_AREAS, areaDestinations, isMenuItemActive, migrateSavedMenu, type NavigationAreaId } from "./navigation-areas";
import { pageLabel, searchDestinations } from "./search-destinations";
import type { Role } from "./rbac";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const routes = (area: NavigationAreaId, role: Role | null, entitlements: TenantEntitlements | null = null, hides?: boolean) =>
  areaDestinations(area, role, entitlements, hides).map(page => page.route);

const entitlements = (granted: Record<string, boolean>): TenantEntitlements => ({
  enforcement: { active: true },
  policy: { key: "TESTE" },
  catalogVersion: "teste",
  plan: { code: "FREE", name: "Free" },
  modules: Object.entries(granted).map(([route, allowed]) => ({
    id: route.slice(1), name: route, availability: "available", routes: [route], granted: allowed, roleAllowed: true, allowed,
  })),
});

const COMMERCE = ["/sales-orders", "/inventory", "/picking", "/purchases", "/commercial-insights", "/fiscal"];

describe("áreas do menu por papel", () => {
  it.each([
    ["ADMIN", ["/appointments", "/calendar"], COMMERCE, ["/finances", "/financial-health", "/financial-ledger"], ["/profile", "/settings", "/billing"]],
    ["MANAGER", ["/appointments", "/calendar"], [], ["/finances", "/financial-ledger"], ["/profile"]],
    ["STAFF", ["/appointments", "/calendar"], [], [], ["/profile"]],
    ["VIEWER", ["/appointments", "/calendar"], [], [], ["/profile"]],
    ["CONTRACTOR", [], [], [], ["/profile"]],
  ] as const)("%s vê só as páginas que já podia abrir", (role, agenda, commerce, finances, account) => {
    expect(routes("appointments", role)).toEqual(agenda);
    expect(routes("commerce", role)).toEqual(commerce);
    expect(routes("finances", role)).toEqual(finances);
    expect(routes("account", role)).toEqual(account);
  });

  it("sem papel definido, nenhuma área aparece", () => {
    for (const area of Object.keys(NAVIGATION_AREAS) as NavigationAreaId[]) expect(routes(area, null)).toEqual([]);
  });

  it("Comercial entra na primeira página do plano e some quando nenhuma está incluída", () => {
    const partial = entitlements(Object.fromEntries(COMMERCE.map(route => [route, route === "/purchases" || route === "/fiscal"])));
    expect(routes("commerce", "ADMIN", partial, true)).toEqual(["/purchases", "/fiscal"]);
    expect(routes("commerce", "ADMIN", entitlements(Object.fromEntries(COMMERCE.map(route => [route, false]))), true)).toEqual([]);
    // O plano nunca amplia o papel, e hoje (interruptor desligado) não reduz nada.
    expect(routes("commerce", "STAFF", partial, true)).toEqual([]);
    expect(routes("commerce", "ADMIN", partial)).toEqual(COMMERCE);
  });
});

describe("área ativa", () => {
  it.each([
    ["commerce", "/sales-orders", COMMERCE],
    ["appointments", "/appointments", ["/calendar", "/calendar?date=2026-12-28"]],
    ["account", "/profile", ["/settings/access", "/settings/retention", "/billing"]],
    ["finances", "/finances", ["/financial-health", "/financial-ledger"]],
  ])("%s fica marcada em todas as suas abas", (id, route, locations) => {
    for (const location of locations) expect(isMenuItemActive(location, { id, route })).toBe(true);
    expect(isMenuItemActive("/pos", { id, route })).toBe(false);
    expect(isMenuItemActive("/customers", { id, route })).toBe(false);
  });
  it("item direto segue só a própria rota", () => {
    expect(isMenuItemActive("/pos", { id: "pos", route: "/pos" })).toBe(true);
    expect(isMenuItemActive("/pos-antigo", { id: "pos", route: "/pos" })).toBe(false);
    expect(isMenuItemActive("/inventory", { id: "constructor", route: "/x" })).toBe(false);
  });
});

describe("compatibilidade", () => {
  it("troca os itens antigos pela área sem repetir e ignora memória corrompida", () => {
    expect(migrateSavedMenu(["inventory", "pos", "fiscal", "billing", "profile", "calendar"])).toEqual(["commerce", "pos", "account", "appointments"]);
    expect(migrateSavedMenu(["commerce", "inventory", null, 3])).toEqual(["commerce"]);
    expect(migrateSavedMenu({ a: 1 })).toEqual([]);
  });
  it("toda página reunida mantém rota própria e aparece na busca global", () => {
    const app = read("../App.tsx");
    for (const { route } of Object.values(NAVIGATION_AREAS).flat()) {
      expect(app).toContain(`<Route path="${route}"`);
      const label = pageLabel(route);
      expect(label).not.toBeNull();
      expect(searchDestinations(label!, "ADMIN", null).map(item => item.route)).toContain(route);
    }
  });
  it("PDV continua direto e as abas usam a mesma fonte do menu", () => {
    const layout = read("../components/MainLayout.tsx");
    expect(layout).toContain('id: "pos", label: "PDV (caixa)", route: "/pos"');
    expect(Object.values(NAVIGATION_AREAS).flat().map(page => page.route)).not.toContain("/pos");
    expect(read("../pages/CommercePages.tsx")).toContain('areaDestinations("commerce"');
    expect(read("../components/AccountNavigation.tsx")).toContain('areaDestinations("account"');
    expect(read("../components/AgendaViewSwitch.tsx")).toContain("NAVIGATION_AREAS.appointments.map(");
  });
  it("a busca do menu no celular inclui as páginas internas", () => {
    const mobile = read("../components/MobileAppNavigation.tsx");
    expect(mobile).toContain("const filteredItems = query ? searchableItems.filter(matches) : orderedItems;");
    expect(mobile).toContain("pageLabel(page.route) ?? page.label");
  });
});
