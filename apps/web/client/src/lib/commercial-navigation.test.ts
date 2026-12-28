import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getCommercialCatalog } from "../../../../api/src/common/commercial/commercial-catalog";
import {
  COMMERCIAL_NAVIGATION_HIDES_ITEMS,
  NAVIGATION_ROUTE_ALIASES,
  annotateNavigationSections,
  describeNavigationRoute,
  findRouteModule,
  isNavigationItemVisible,
  navigationCommercialAttributes,
  routeMatches,
  type TenantEntitlements,
} from "./commercial-navigation";
import { NAVIGATION_AREAS } from "./navigation-areas";

const catalog = getCommercialCatalog();
const source = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8");

/** O que a API devolve hoje (MOD-03a, política legada): todo módulo existente concedido. */
function legacyEntitlements(overrides: Partial<Record<string, boolean>> = {}, active = false): TenantEntitlements {
  return {
    enforcement: { active },
    policy: { key: "LEGACY_FULL_ACCESS" },
    catalogVersion: catalog.version,
    plan: { code: "FREE", name: "Free" },
    modules: catalog.modules.map(module => {
      const granted = overrides[module.id] ?? module.availability !== "unavailable";
      return {
        id: module.id,
        name: module.name,
        availability: module.availability,
        routes: module.includes.filter(item => item.startsWith("/")),
        granted,
        roleAllowed: true,
        allowed: granted,
      };
    }),
  };
}

/** Itens diretos do menu e páginas das áreas com abas. */
const directRoutes = () => [...source("components/MainLayout.tsx").matchAll(/route: "([^"]+)"/g)].map(match => match[1]);
const sidebarRoutes = () => [...directRoutes(), ...Object.values(NAVIGATION_AREAS).flatMap(area => area.map(page => page.route))];

describe("MOD-06a: navegação modular a partir dos direitos efetivos", () => {
  it("o interruptor de ocultação está desligado", () => {
    expect(COMMERCIAL_NAVIGATION_HIDES_ITEMS).toBe(false);
  });

  it("cada item do menu lateral pertence ao Core ou a um módulo do catálogo vigente", () => {
    const entitlements = legacyEntitlements();
    const areas = Object.fromEntries(sidebarRoutes().map(route => [route, describeNavigationRoute(route, entitlements).area]));
    expect(areas).toEqual({
      "/executive-dashboard": "inteligencia_empresarial",
      "/luma": "core",
      "/activity": "core",
      "/customers": "core",
      "/appointments": "gestao_servicos",
      "/quotes": "comercial_crm",
      "/service-catalog": "gestao_servicos",
      "/service-orders": "gestao_servicos",
      "/finances": "financeiro",
      "/financial-health": "financeiro",
      "/financial-ledger": "financeiro",
      "/inventory": "estoque_produtos",
      "/pos": "vendas_pdv",
      "/sales-orders": "vendas_pdv",
      "/picking": "vendas_pdv",
      "/purchases": "compras_fornecedores",
      "/commercial-insights": "inteligencia_empresarial",
      "/fiscal": "gestao_fiscal",
      "/whatsapp": "whatsapp",
      "/timeline": "core",
      "/calendar": "gestao_servicos",
      "/governance": "governanca_avancada",
      "/people": "gestao_equipe",
      "/billing": "core",
      "/audit": "core",
      "/cockpit/operations": "core",
      "/profile": "core",
      "/settings": "core",
    });
  });

  it("centraliza o Financeiro no menu sem remover a classificação das rotas internas", () => {
    const entitlements = legacyEntitlements();
    const internalRoutes = NAVIGATION_AREAS.finances.map(page => page.route);
    expect(internalRoutes).toEqual(["/finances", "/financial-health", "/financial-ledger"]);
    expect(source("components/FinanceAreaNavigation.tsx")).toContain('areaDestinations("finances"');
    for (const route of internalRoutes) {
      expect(describeNavigationRoute(route, entitlements).area).toBe("financeiro");
      expect(source("App.tsx")).toContain(`<Route path="${route}"`);
    }
  });

  it("compatibilidade: com a política legada, nenhum item fica fora do plano", () => {
    const entitlements = legacyEntitlements();
    const states = sidebarRoutes().map(route => describeNavigationRoute(route, entitlements).state);
    expect(states.every(state => state === "core" || state === "included")).toBe(true);
  });

  it("os apelidos de rota refletem os redirecionamentos reais do App.tsx", () => {
    const app = source("App.tsx");
    for (const [target, aliases] of Object.entries(NAVIGATION_ROUTE_ALIASES)) {
      expect(app).toContain(`<Route path="${target}"`);
      for (const alias of aliases) {
        expect(app).toMatch(new RegExp(`path="${alias}"[\\s\\S]{0,240}?targetPath="${target}"`));
      }
    }
  });

  it("casa rotas por segmento e prefere o prefixo mais específico", () => {
    expect(routeMatches("/finances", "/finance")).toBe(false);
    expect(routeMatches("/finance/charges", "/finance")).toBe(true);
    expect(routeMatches("/quotes/?x=1", "/quotes")).toBe(true);
    expect(routeMatches("", "/quotes")).toBe(false);
    const modules = [
      { id: "a", name: "A", availability: "available", routes: ["/x"], granted: true, roleAllowed: true, allowed: true },
      { id: "b", name: "B", availability: "available", routes: ["/x/y"], granted: true, roleAllowed: true, allowed: true },
    ];
    expect(findRouteModule("/x/y/z", modules)?.id).toBe("b");
    expect(findRouteModule("/x/w", modules)?.id).toBe("a");
    expect(findRouteModule("/z", modules)).toBeNull();
  });

  it("estados: módulo não concedido e direitos indisponíveis (falha aberta)", () => {
    expect(describeNavigationRoute("/fiscal", legacyEntitlements({ gestao_fiscal: false }))).toEqual({
      area: "gestao_fiscal",
      moduleName: expect.any(String),
      state: "not_included",
    });
    expect(describeNavigationRoute("/fiscal", null)).toEqual({ area: "unknown", moduleName: null, state: "unknown" });
    expect(describeNavigationRoute("/customers", undefined).state).toBe("unknown");
  });

  it("nunca oculta pelo estado comercial; o RBAC continua decidindo", () => {
    const notIncluded = { area: "gestao_fiscal", moduleName: "Fiscal", state: "not_included" as const };
    expect(isNavigationItemVisible(true, notIncluded, legacyEntitlements({ gestao_fiscal: false }))).toBe(true);
    // Mesmo que a API um dia declare aplicação ativa, o interruptor do web segue desligado neste lote.
    expect(isNavigationItemVisible(true, notIncluded, legacyEntitlements({ gestao_fiscal: false }, true))).toBe(true);
    expect(isNavigationItemVisible(true, notIncluded, null)).toBe(true);
    expect(isNavigationItemVisible(false, { area: "core", moduleName: null, state: "core" }, legacyEntitlements())).toBe(false);
  });

  it("anota as seções sem remover itens nem campos", () => {
    const sections = [{ id: "s", label: "S", items: [{ id: "fiscal", route: "/fiscal", extra: 1 }, { id: "c", route: "/customers", extra: 2 }] }];
    const annotated = annotateNavigationSections(sections, legacyEntitlements({ gestao_fiscal: false }));
    expect(annotated).toHaveLength(1);
    expect(annotated[0].items.map(item => [item.id, item.extra, item.commercial.state])).toEqual([
      ["fiscal", 1, "not_included"],
      ["c", 2, "core"],
    ]);
    expect(navigationCommercialAttributes(annotated[0].items[0].commercial)).toEqual({
      "data-commercial-area": "gestao_fiscal",
      "data-commercial-state": "not_included",
    });
    expect(navigationCommercialAttributes(undefined)).toEqual({});
  });

  it("o layout consome os direitos pelo BFF, em falha aberta, e filtra só pelo RBAC", () => {
    const layout = source("components/MainLayout.tsx");
    expect(layout).toMatch(/trpc\.billing\.entitlements\.useQuery\(undefined, \{[\s\S]*?retry: false/);
    expect(layout).toContain("isNavigationItemVisible(");
    expect(layout).toContain("navigationCommercialAttributes(item.commercial)");
    // Barra inferior, menu legado e grade única Premium (preferências não duplicam entradas).
    expect(source("components/MobileAppNavigation.tsx").match(/navigationCommercialAttributes\(item\.commercial\)/g)).toHaveLength(3);
  });
});
