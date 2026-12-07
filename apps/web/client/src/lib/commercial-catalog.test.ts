import { describe, expect, it } from "vitest";
import {
  estimateMonthlyCents,
  normalizeModularCatalog,
  requiredBy,
  selectWithDependencies,
} from "./commercial-catalog";

const apiCatalog = {
  version: "2026-12-07.modular-v2",
  status: "proposal",
  currency: "BRL",
  users: { min: 2, max: 100 },
  core: { id: "core", name: "Nexo Core", priceCents: 3990, includedUsers: 2, includes: ["Dois usuários"] },
  modules: [
    { id: "estoque_produtos", name: "Estoque e produtos", priceCents: 2490, availability: "available", requires: [] },
    { id: "compras_fornecedores", name: "Compras e fornecedores", priceCents: 1990, availability: "available", requires: ["estoque_produtos"] },
    { id: "ecommerce", name: "E-commerce", priceCents: 3990, availability: "unavailable", requires: ["estoque_produtos"] },
    { id: "whatsapp", name: "WhatsApp", priceCents: 1990, availability: "external_provider", requires: [], excludedCosts: "Tarifas à parte." },
    { id: "vendas_pdv", name: "Vendas e PDV", priceCents: null, availability: "available", requires: ["estoque_produtos"] },
    { id: "quebrado", name: "Preço inválido", priceCents: -1, availability: "available", requires: [] },
  ],
  addons: [{ id: "usuario_adicional", priceCents: 990, availability: "available" }],
};

describe("catálogo modular no frontend", () => {
  it("normaliza a resposta da API e descarta itens inválidos", () => {
    const catalog = normalizeModularCatalog(apiCatalog);
    expect(catalog?.core.priceCents).toBe(3990);
    expect(catalog?.modules.map(module => module.id)).toEqual([
      "estoque_produtos",
      "compras_fornecedores",
      "ecommerce",
      "whatsapp",
      "vendas_pdv",
    ]);
    expect(catalog?.extraUserCents).toBe(990);
    expect(catalog?.modules.find(module => module.id === "whatsapp")?.excludedCosts).toBe("Tarifas à parte.");
  });

  it("não inventa catálogo quando a API não responde algo utilizável", () => {
    expect(normalizeModularCatalog(null)).toBeNull();
    expect(normalizeModularCatalog({ ...apiCatalog, core: { priceCents: 0, includedUsers: 2 } })).toBeNull();
    expect(normalizeModularCatalog({ ...apiCatalog, modules: [] })).toBeNull();
    expect(normalizeModularCatalog({ ...apiCatalog, status: "draft" })).toBeNull();
    expect(normalizeModularCatalog({ ...apiCatalog, status: "retired" })).toBeNull();
  });

  it("inclui dependências automaticamente e não seleciona módulo indisponível", () => {
    const catalog = normalizeModularCatalog(apiCatalog)!;
    expect(selectWithDependencies(catalog, [], "compras_fornecedores")).toEqual(["estoque_produtos", "compras_fornecedores"]);
    expect(selectWithDependencies(catalog, [], "ecommerce")).toEqual([]);
    expect(selectWithDependencies(catalog, [], "vendas_pdv")).toEqual([]);
    expect(requiredBy(catalog, ["estoque_produtos", "compras_fornecedores"], "estoque_produtos").map(module => module.id)).toEqual([
      "compras_fornecedores",
    ]);
  });

  it("estima o total com Core, módulos e usuários adicionais", () => {
    const catalog = normalizeModularCatalog(apiCatalog)!;
    expect(estimateMonthlyCents(catalog, [], 2)).toBe(3990);
    expect(estimateMonthlyCents(catalog, ["estoque_produtos", "compras_fornecedores"], 4)).toBe(3990 + 2490 + 1990 + 2 * 990);
  });
});
