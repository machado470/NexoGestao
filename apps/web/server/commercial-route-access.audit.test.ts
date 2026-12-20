/**
 * Lote H — MOD-06b preparado e não integrado: acesso direto por URL, recusa comercial no BFF/web e
 * consistência entre menu, URL e a decisão da API (MOD-03b), sobre TODAS as rotas do `App.tsx`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getCommercialCatalog, getCommercialCatalogV3Draft, type CommercialCatalog, type TraditionalPlanCode } from "../../api/src/common/commercial/commercial-catalog";
import { LEGACY_FULL_ACCESS, MODULAR_ENFORCED, resolveEntitlements } from "../../api/src/common/commercial/commercial-entitlements";
import { COMMERCIAL_MODULE_DENIAL_CODE as API_DENIAL_CODE, COMMERCIAL_UPGRADE_PATH, tenantEnforcementView } from "../../api/src/common/commercial/commercial-access-decision";
import type { CommercialEnforcementStage } from "../../api/src/common/commercial/commercial-entitlements";
import { routePages } from "./__contract__/commercialModuleAudit";
import { NexoHttpError, upstreamErrorDetails } from "./_core/nexoClient";
import { COMMERCIAL_NAVIGATION_HIDES_ITEMS, describeNavigationRoute, isNavigationItemVisible, type TenantEntitlements } from "../client/src/lib/commercial-navigation";
import { isModuleFeatureAvailable } from "../client/src/lib/commercial-module-gate";
import {
  COMMERCIAL_MODULE_DENIAL_CODE,
  COMMERCIAL_UPGRADE_ROUTE,
  commercialDenialFromError,
  commercialRouteAccess,
  isCommercialModuleDenial,
} from "../client/src/lib/commercial-route-access";

const WEB_ROOT = path.resolve(__dirname, "..");
const APP = readFileSync(path.join(WEB_ROOT, "client", "src", "App.tsx"), "utf8");
const PAGES = routePages(APP);
const ROUTES = [...PAGES.keys()].filter(route => !route.includes(":"));
const PLANS: TraditionalPlanCode[] = ["FREE", "STARTER", "PRO", "BUSINESS"];

/** O que `billing.entitlements` devolveria se a API aplicasse a projeção (simulação, nada ativo). */
function tenant(catalog: CommercialCatalog, plan: TraditionalPlanCode, policy: string, active: boolean): TenantEntitlements {
  const resolved = resolveEntitlements({
    catalog, planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: { key: policy, migrationKey: "LOTE-H/teste", source: "snapshot" },
  });
  const enforced = active && policy === MODULAR_ENFORCED;
  return {
    enforcement: { active: enforced },
    policy: { key: policy },
    catalogVersion: catalog.version,
    plan: { code: plan, name: plan },
    modules: resolved.modules.map(module => {
      const granted = enforced ? module.projected.granted : module.effective.granted;
      return { id: module.id, name: module.name, availability: module.availability, routes: module.routes, granted, roleAllowed: true, allowed: granted };
    }),
  };
}

describe("MOD-06b: acesso direto por URL (integrado no Lote L, interruptor desligado)", () => {
  it("interruptor desligado; toda tela do layout passa pelo portão comercial, depois do RBAC", () => {
    expect(COMMERCIAL_NAVIGATION_HIDES_ITEMS).toBe(false);
    expect(ROUTES.length).toBeGreaterThan(30);
    // `withMainLayout` é o único caminho das telas autenticadas com layout, e envolve a tela no portão.
    const layout = APP.slice(APP.indexOf("function withMainLayout("), APP.indexOf("function protectedPage("));
    expect(layout).toMatch(/<AppLayout>\s*<CommercialRouteGate>\s*<Page \/>\s*<\/CommercialRouteGate>\s*<\/AppLayout>/);
    // RBAC antes: o `ProtectedRoute` decide o papel e só então monta a tela (com o portão dentro).
    const protectedPage = APP.slice(APP.indexOf("function protectedPage("), APP.indexOf("function lazyProtectedPage("));
    expect(protectedPage).toMatch(/const Wrapped = withMainLayout\(Page\)/);
    expect(protectedPage).toMatch(/<ProtectedRoute\s+component=\{Wrapped\}/);
    const guard = APP.slice(APP.indexOf("function ProtectedRoute("), APP.indexOf("function AuthRoute("));
    expect(guard.indexOf("canAny(role, permissions)")).toBeLessThan(guard.indexOf("return <Component />"));
  });

  it("hoje (interruptor desligado) toda rota é permitida, em qualquer plano e política", () => {
    for (const plan of PLANS) {
      for (const policy of [LEGACY_FULL_ACCESS, MODULAR_ENFORCED]) {
        const entitlements = tenant(getCommercialCatalogV3Draft(), plan, policy, true);
        for (const route of ROUTES) expect(commercialRouteAccess(route, entitlements).kind).toBe("allow");
      }
    }
  });

  it("falha aberta: sem direitos ou com a API sem aplicação, toda rota é permitida mesmo com o interruptor ligado", () => {
    const inactive = tenant(getCommercialCatalogV3Draft(), "FREE", MODULAR_ENFORCED, false);
    for (const route of ROUTES) {
      expect(commercialRouteAccess(route, null, true)).toEqual({ kind: "allow", reason: "no_entitlements" });
      expect(commercialRouteAccess(route, inactive, true)).toEqual({ kind: "allow", reason: "enforcement_inactive" });
    }
  });

  it("legado nunca vê contratação em nenhuma rota, com tudo ligado", () => {
    for (const plan of PLANS) {
      const legacy = tenant(getCommercialCatalogV3Draft(), plan, LEGACY_FULL_ACCESS, true);
      for (const route of ROUTES) expect(commercialRouteAccess(route, legacy, true).kind).toBe("allow");
    }
  });

  it.each([["v2", getCommercialCatalog()], ["v3 (rascunho)", getCommercialCatalogV3Draft()]] as const)(
    "catálogo %s: com tudo ligado, só telas de módulos não concedidos pedem contratação; o Core nunca",
    (_label, catalog) => {
      for (const plan of PLANS) {
        const entitlements = tenant(catalog, plan, MODULAR_ENFORCED, true);
        for (const route of ROUTES) {
          const access = commercialRouteAccess(route, entitlements, true);
          const info = describeNavigationRoute(route, entitlements);
          if (info.state === "core") expect(access).toEqual({ kind: "allow", reason: "core" });
          if (access.kind === "upsell") {
            expect(info.state).toBe("not_included");
            expect(access.upgradePath).toBe(COMMERCIAL_UPGRADE_ROUTE);
          }
        }
      }
      // A tela de contratação e a de cobrança são Core: nunca ficam presas atrás de um upsell.
      const free = tenant(catalog, "FREE", MODULAR_ENFORCED, true);
      for (const route of ["/billing", "/customers", "/settings", "/profile"]) {
        if (PAGES.has(route)) expect(commercialRouteAccess(route, free, true).kind).toBe("allow");
      }
    },
  );

  it("menu, URL e seções coerentes: item oculto ⇔ URL com contratação ⇔ módulo indisponível", () => {
    const entitlements = tenant(getCommercialCatalogV3Draft(), "FREE", MODULAR_ENFORCED, true);
    for (const route of ROUTES) {
      const info = describeNavigationRoute(route, entitlements);
      const visible = isNavigationItemVisible(true, info, entitlements, true);
      const access = commercialRouteAccess(route, entitlements, true);
      expect(visible).toBe(access.kind === "allow");
    }
    for (const id of ["estoque_produtos", "gestao_equipe", "gestao_servicos"] as const) {
      const module = entitlements.modules.find(item => item.id === id)!;
      expect(isModuleFeatureAvailable(id, entitlements, true)).toBe(module.granted);
    }
  });

  it("apelidos (LegacyAliasRoute) têm a mesma decisão do destino", () => {
    for (const plan of PLANS) {
      const entitlements = tenant(getCommercialCatalogV3Draft(), plan, MODULAR_ENFORCED, true);
      for (const [route, page] of PAGES) {
        if (!("alias" in page) || route.includes(":") || page.alias.includes(":")) continue;
        expect([route, commercialRouteAccess(route, entitlements, true).kind]).toEqual([route, commercialRouteAccess(page.alias, entitlements, true).kind]);
      }
    }
  });

  it("RBAC tem precedência: item sem permissão de papel continua oculto, qualquer que seja o plano", () => {
    const entitlements = tenant(getCommercialCatalogV3Draft(), "BUSINESS", MODULAR_ENFORCED, true);
    for (const route of ROUTES) {
      expect(isNavigationItemVisible(false, describeNavigationRoute(route, entitlements), entitlements, true)).toBe(false);
    }
  });
});

describe("MOD-06b: recusa comercial da API no BFF e no web", () => {
  const denialBody = { success: false, code: API_DENIAL_CODE, message: "Este recurso não está incluído no plano contratado.", details: { module: "whatsapp", missing: ["whatsapp"], upgradePath: COMMERCIAL_UPGRADE_PATH } };

  it("web, BFF e API usam o mesmo código e o mesmo caminho de contratação", () => {
    expect(COMMERCIAL_MODULE_DENIAL_CODE).toBe(API_DENIAL_CODE);
    expect(COMMERCIAL_UPGRADE_ROUTE).toBe(COMMERCIAL_UPGRADE_PATH);
  });

  it("o BFF repassa código e módulo da recusa comercial", () => {
    const details = upstreamErrorDetails({ cause: new NexoHttpError(403, denialBody) });
    expect(details).toEqual({ upstreamCode: API_DENIAL_CODE, commercialDenial: { module: "whatsapp", missing: ["whatsapp"], upgradePath: "/billing" } });
  });

  it("o BFF não repassa detalhes de outras recusas nem detalhes forjados", () => {
    expect(upstreamErrorDetails({ cause: new NexoHttpError(403, { code: "FORBIDDEN_ROLE", details: denialBody.details }) })).toEqual({ upstreamCode: "FORBIDDEN_ROLE" });
    expect(upstreamErrorDetails({ cause: new NexoHttpError(403, { message: "Sem permissão (role)." }) })).toEqual({});
    const forged = upstreamErrorDetails({ cause: new NexoHttpError(403, { code: API_DENIAL_CODE, details: { module: "<script>", missing: [] } }) });
    expect(forged).toEqual({ upstreamCode: API_DENIAL_CODE });
  });

  it("o web distingue recusa comercial de recusa de papel", () => {
    const trpcError = { data: { code: "FORBIDDEN", ...upstreamErrorDetails({ cause: new NexoHttpError(403, denialBody) }) } };
    expect(isCommercialModuleDenial(trpcError)).toBe(true);
    expect(commercialDenialFromError(trpcError)).toEqual({ module: "whatsapp", missing: ["whatsapp"], upgradePath: "/billing" });
    expect(isCommercialModuleDenial({ data: { code: "FORBIDDEN" } })).toBe(false);
    expect(isCommercialModuleDenial(null)).toBe(false);
    expect(commercialDenialFromError({ data: { upstreamCode: API_DENIAL_CODE } })).toEqual({ module: null, missing: [], upgradePath: "/billing" });
  });
});

describe("Lote I: modo por organização da API ⇔ web (coerência e rollback)", () => {
  const STAGES: CommercialEnforcementStage[] = ["off", "shadow", "enforce"];
  const withView = (plan: TraditionalPlanCode, policy: string, stage: CommercialEnforcementStage): TenantEntitlements => {
    const base = tenant(getCommercialCatalogV3Draft(), plan, policy, true);
    const view = tenantEnforcementView(policy, stage);
    // O web só usa a projeção quando a API diz `active`.
    return view.active ? { ...base, enforcement: view } : { ...tenant(getCommercialCatalogV3Draft(), plan, policy, false), enforcement: view };
  };

  it("sombra e off nunca mudam a tela: nenhuma contratação em nenhuma rota, mesmo com o interruptor ligado", () => {
    for (const stage of ["off", "shadow"] as const) {
      for (const plan of PLANS) {
        const entitlements = withView(plan, MODULAR_ENFORCED, stage);
        for (const route of ROUTES) expect(commercialRouteAccess(route, entitlements, true).kind).toBe("allow");
      }
    }
  });

  it("só enforce com política modular pede contratação; legado nunca, em nenhum estágio", () => {
    const free = withView("FREE", MODULAR_ENFORCED, "enforce");
    expect(ROUTES.some(route => commercialRouteAccess(route, free, true).kind === "upsell")).toBe(true);
    for (const stage of STAGES) {
      const legacy = withView("FREE", LEGACY_FULL_ACCESS, stage);
      for (const route of ROUTES) expect(commercialRouteAccess(route, legacy, true).kind).toBe("allow");
    }
  });

  it("rollback da organização (política legada) devolve todas as telas na leitura seguinte dos direitos", () => {
    const before = withView("FREE", MODULAR_ENFORCED, "enforce");
    const after = withView("FREE", LEGACY_FULL_ACCESS, "enforce");
    const blocked = ROUTES.filter(route => commercialRouteAccess(route, before, true).kind === "upsell");
    expect(blocked.length).toBeGreaterThan(0);
    for (const route of blocked) expect(commercialRouteAccess(route, after, true).kind).toBe("allow");
  });
});
