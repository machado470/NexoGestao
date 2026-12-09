/**
 * Lote E — validação da jornada de contratação personalizada (`/precos`, "Personalize seu plano").
 *
 * O configurador do web calcula seleção e estimativa sozinho (`commercial-catalog.ts`). A API tem
 * o cálculo oficial (`resolveModuleSelection` e `quoteCustomPlan`). Este teste prova que os dois
 * dão o mesmo resultado para **todas** as combinações de módulos vendáveis, nos catálogos v2 (em
 * vigor) e v3 (rascunho), a partir da visão pública que a API devolve. Nada é contratado ou cobrado.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getCommercialCatalog,
  getCommercialCatalogV3Draft,
  isSellableModule,
  quoteCustomPlan,
  resolveModuleSelection,
  toPublicCommercialCatalog,
} from "../../../../api/src/common/commercial/commercial-catalog";
import {
  estimateMonthlyCents,
  isSelectableModule,
  normalizeModularCatalog,
  requiredBy,
  selectWithDependencies,
} from "./commercial-catalog";

const catalogs = [
  ["v2 em vigor", getCommercialCatalog()],
  ["v3 rascunho", getCommercialCatalogV3Draft()],
] as const;

function subsets<T>(items: readonly T[]): T[][] {
  return Array.from({ length: 2 ** items.length }, (_, mask) => items.filter((_, i) => mask & (1 << i)));
}

describe.each(catalogs)("jornada de contratação personalizada — %s", (_label, apiCatalog) => {
  const web = normalizeModularCatalog(toPublicCommercialCatalog(apiCatalog, "proposal"))!;
  const sellable = apiCatalog.modules.filter(isSellableModule).map(module => module.id);

  it("a visão pública chega inteira ao configurador", () => {
    expect(web).not.toBeNull();
    expect(web.version).toBe(apiCatalog.version);
    expect(web.modules.map(module => module.id)).toEqual(apiCatalog.modules.map(module => module.id));
    expect(web.modules.filter(isSelectableModule).map(module => module.id)).toEqual(sellable);
  });

  it("seleção com dependências e estimativa iguais às da API em todas as combinações", () => {
    const users = [apiCatalog.users.min, apiCatalog.core.includedUsers + 1, 10, apiCatalog.users.max];
    let checked = 0;
    for (const requested of subsets(sellable)) {
      let selected: string[] = [];
      for (const id of requested) selected = selectWithDependencies(web, selected, id);
      const official = resolveModuleSelection(apiCatalog, requested);
      expect("modules" in official).toBe(true);
      if (!("modules" in official)) continue;
      expect(selected).toEqual(official.modules);
      for (const count of users) {
        const quote = quoteCustomPlan(apiCatalog, { modules: requested, users: count });
        expect("totalCents" in quote && quote.totalCents).toBe(estimateMonthlyCents(web, selected, count));
      }
      checked += 1;
    }
    expect(checked).toBe(2 ** sellable.length);
  });

  it("módulo indisponível não entra pelo web e é recusado pela API", () => {
    for (const module of apiCatalog.modules.filter(item => !isSellableModule(item))) {
      expect(selectWithDependencies(web, [], module.id)).toEqual([]);
      expect(resolveModuleSelection(apiCatalog, [module.id])).toMatchObject({ ok: false, reasonCode: "module_unavailable" });
    }
  });

  it("dependência não pode ser removida enquanto um módulo selecionado a exige", () => {
    for (const module of apiCatalog.modules.filter(item => isSellableModule(item) && item.requires.length)) {
      const selected = selectWithDependencies(web, [], module.id);
      for (const dependency of module.requires) expect(requiredBy(web, selected, dependency).map(item => item.id)).toContain(module.id);
    }
  });
});

describe("jornada de contratação personalizada — tela", () => {
  const source = readFileSync(path.resolve(__dirname, "..", "components", "marketing", "PersonalizedPlan.tsx"), "utf8");

  it("usa o catálogo oficial e os cálculos compartilhados, sem preço no código", () => {
    expect(source).toContain("trpc.billing.catalog.useQuery");
    for (const helper of ["selectWithDependencies", "estimateMonthlyCents", "requiredBy", "isSelectableModule"]) expect(source).toContain(helper);
    expect(source).not.toMatch(/\b\d{3,5}\s*\/\*?\s*cents|priceCents:\s*\d/);
  });

  it("termina em pedido de proposta com módulos, usuários, estimativa e versão do catálogo, sem cobrança", () => {
    expect(source).toMatch(/plano:"Personalizado",modulos:.*usuarios:.*estimativa:.*catalogo:catalog\.version/);
    expect(source).toContain('"/contato?"');
    expect(source).not.toMatch(/checkout|stripe|subscribe|billing\.(?:start|change|upgrade)/i);
    expect(source).toContain("Não ativa módulos nem gera cobrança");
  });
});
