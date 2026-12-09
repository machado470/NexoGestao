/**
 * DB-1a (PR 3 da sequência A1–A7): a tela inicial é Core.
 *
 * Invariante: **o destino pós-login e o atalho do logotipo nunca são rotas de módulo.**
 * Durante a transição, a verificação usa só a proposta v3 (rascunho). A v2 em vigor ainda
 * lista `/executive-dashboard` em Inteligência empresarial e é imutável; a verificação do
 * catálogo em vigor entra junto com a publicação autorizada da v3.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getCommercialCatalog,
  getCommercialCatalogV3Draft,
} from "../../../../api/src/common/commercial/commercial-catalog";
import {
  describeNavigationRoute,
  findRouteModule,
  type TenantEntitlements,
  type TenantModuleEntitlement,
} from "./commercial-navigation";

const source = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8");

function modulesOf(catalog: ReturnType<typeof getCommercialCatalog>): TenantModuleEntitlement[] {
  return catalog.modules.map(module => ({
    id: module.id,
    name: module.name,
    availability: module.availability,
    routes: module.includes.filter(item => item.startsWith("/")),
    granted: false,
    roleAllowed: true,
    allowed: false,
  }));
}

/**
 * Pontos de entrada da tela inicial, lidos do código. Cada padrão precisa casar pelo menos
 * uma vez: se o código mudar de forma, o teste falha e obriga a revisar a lista.
 */
const HOME_ENTRY_POINTS: ReadonlyArray<{ file: string; label: string; pattern: RegExp }> = [
  { file: "App.tsx", label: "rota protegida após o onboarding", pattern: /navigate\("([^"]+)", \{ replace: true \}\);\s*\}/g },
  { file: "App.tsx", label: "destino padrão do login", pattern: /redirectParam \|\| redirectTo \|\| "([^"]+)"/g },
  { file: "App.tsx", label: "destino do boot sem onboarding", pattern: /requiresOnboarding \? "\/onboarding" : "([^"]+)"/g },
  { file: "App.tsx", label: "apelido /dashboard", pattern: /path="\/dashboard"[\s\S]*?targetPath="([^"]+)"/g },
  { file: "contexts/AuthContext.tsx", label: "redirecionamento padrão da sessão", pattern: /env\?\.redirect as string\) \|\| "([^"]+)"/g },
  { file: "components/MainLayout.tsx", label: "logotipo da barra lateral", pattern: /aria-label="NexoGestão, ir para o Dashboard"\s*onClick=\{\(\) => handleNavigate\("([^"]+)"\)\}/g },
  { file: "components/MainLayout.tsx", label: "logotipo do topo", pattern: /handleNavigate\("([^"]+)"\)\} [^>]*aria-label="NexoGestão, início"/g },
  { file: "pages/Login.tsx", label: "login", pattern: /navigate\(target \|\| redirectTo \|\| "([^"]+)"\)/g },
  { file: "pages/AuthCallbackPage.tsx", label: "retorno do provedor de login", pattern: /requestedRedirect \|\| meRedirect \|\| "([^"]+)"/g },
  { file: "pages/AcceptInvitePage.tsx", label: "aceite de convite", pattern: /navigate\("([^"]+)", \{ replace: true \}\)/g },
  { file: "pages/Onboarding.tsx", label: "fim do onboarding", pattern: /else navigate\("([^"]+)"\)/g },
];

function homeDestinations(): Array<{ label: string; route: string }> {
  return HOME_ENTRY_POINTS.flatMap(({ file, label, pattern }) => {
    const matches = [...source(file).matchAll(pattern)].map(match => match[1]);
    if (matches.length === 0) throw new Error(`Ponto de entrada não encontrado: ${label} (${file})`);
    return matches.map(route => ({ label: `${label} (${file})`, route }));
  });
}

describe("DB-1a: a tela inicial é Core no catálogo v3", () => {
  const v3 = modulesOf(getCommercialCatalogV3Draft());

  it("todos os pontos de entrada são encontrados e levam à tela inicial", () => {
    const destinations = homeDestinations();
    expect(destinations.length).toBeGreaterThanOrEqual(HOME_ENTRY_POINTS.length);
    expect(new Set(destinations.map(item => item.route))).toEqual(new Set(["/executive-dashboard"]));
  });

  it("nenhum destino pós-login ou do logotipo é rota de módulo", () => {
    const offenders = homeDestinations()
      .map(item => ({ ...item, module: findRouteModule(item.route, v3)?.id ?? null }))
      .filter(item => item.module !== null);
    expect(offenders).toEqual([]);
  });

  it("a tela inicial e o apelido /dashboard são Core; /commercial-insights segue no módulo", () => {
    const entitlements: TenantEntitlements = {
      enforcement: { active: true },
      policy: { key: "TEST" },
      catalogVersion: getCommercialCatalogV3Draft().version,
      plan: { code: "FREE", name: "Free" },
      modules: v3,
    };
    expect(describeNavigationRoute("/executive-dashboard", entitlements).state).toBe("core");
    expect(describeNavigationRoute("/dashboard", entitlements).state).toBe("core");
    expect(describeNavigationRoute("/commercial-insights", entitlements)).toMatchObject({
      area: "inteligencia_empresarial",
      state: "not_included",
    });
  });

  it("transição: a v2 em vigor ainda classifica a tela inicial no módulo (verificação adiada até a publicação)", () => {
    const v2 = modulesOf(getCommercialCatalog());
    expect(findRouteModule("/executive-dashboard", v2)?.id).toBe("inteligencia_empresarial");
  });
});
