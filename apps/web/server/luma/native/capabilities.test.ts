/**
 * Catálogo de capacidades (L1-C): coerência com as ferramentas oficiais, fontes vetadas e custo.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LUMA_TOOLS } from "../tools";
import { LUMA_CAPABILITIES, LUMA_FORBIDDEN_SOURCE_PATTERNS, capabilitiesForRole } from "./capabilities";
import { LUMA_LEXICON } from "./lexicon";
import { LUMA_MAX_CAPABILITIES_PER_QUESTION } from "./plan";
import { readsFor } from "./engine";
import { LUMA_NATIVE_DEFAULT_LIMITS } from "./usage";

describe("catálogo de capacidades", () => {
  it("cada capacidade é uma ferramenta oficial, com os mesmos papéis e rótulos", async () => {
    expect(LUMA_CAPABILITIES.map((c) => c.id).sort()).toEqual(LUMA_TOOLS.map((t) => t.name).sort());
    const reader = {
      dashboardKpis: async () => ({ totalCustomers: 1, openServiceOrders: 1, overdueServiceOrders: 1, inProgressOrders: 1, completedOrders: 1, weeklyRevenueInCents: 1, netWeeklyRevenueInCents: 1, pendingPaymentsInCents: 1, paymentsReceivedCount: 1, financialAuthority: { currency: "BRL", otherCurrencies: [] } }),
      openBalances: async () => ({ currency: "BRL", mixed: false, pending: 4_210_000, overdueCharges: { count: 1, totalAmountCents: 1 } }),
      appointmentsTotal: async () => 1,
      restock: async () => ({ items: [] }),
    };
    for (const cap of LUMA_CAPABILITIES) {
      expect(cap.roles).toEqual(cap.tool.roles);
      const run = await cap.tool.run(reader, {}, new Date("2026-12-15T15:00:00Z"));
      expect(run.facts.map((f) => [f.indicator, f.label, f.unit])).toEqual(cap.indicators.map((i) => [i.id, i.label, i.unit]));
    }
  });

  it("fontes: só leituras GET com papel declarado; nunca Timeline, Risk de pessoas, diagnóstico ou escrita", () => {
    for (const cap of LUMA_CAPABILITIES) {
      for (const route of cap.apiRoutes) {
        expect(route.startsWith("GET /")).toBe(true);
        for (const forbidden of LUMA_FORBIDDEN_SOURCE_PATTERNS) expect(forbidden.test(route), route).toBe(false);
      }
    }
  });

  it("papéis: STAFF e VIEWER não veem recebimentos nem estoque; MANAGER não vê estoque", () => {
    const ids = (role: "ADMIN" | "MANAGER" | "STAFF" | "VIEWER") => capabilitiesForRole(role).map((c) => c.id).sort();
    expect(ids("ADMIN")).toEqual(["agenda", "estoque", "ordens_servico", "recebimentos", "resumo_painel"]);
    expect(ids("MANAGER")).toEqual(["agenda", "ordens_servico", "recebimentos", "resumo_painel"]);
    expect(ids("STAFF")).toEqual(["agenda", "ordens_servico", "resumo_painel"]);
    expect(ids("VIEWER")).toEqual(["agenda", "ordens_servico", "resumo_painel"]);
    expect(capabilitiesForRole(null)).toEqual([]);
  });

  it("custo: o pior plano (três capacidades + controle) cabe no teto de leituras por pergunta", () => {
    const sorted = [...LUMA_CAPABILITIES].sort((a, b) => b.maxReads - a.maxReads).slice(0, LUMA_MAX_CAPABILITIES_PER_QUESTION);
    const worst = readsFor(sorted.map((capability) => ({ capability, period: capability.periods.default, indicators: [], excludedIndicators: [], revenueTerm: false })));
    expect(worst).toBe(LUMA_NATIVE_DEFAULT_LIMITS.maxReadsPerQuestion);
  });

  it("léxico só aponta capacidades e indicadores do catálogo", () => {
    for (const signal of LUMA_LEXICON) {
      for (const [cap, target] of Object.entries(signal.targets)) {
        const capability = LUMA_CAPABILITIES.find((c) => c.id === cap);
        expect(capability, signal.phrase).toBeDefined();
        // "unsupported" = filtro que a fonte não separa (avisado, nunca respondido com o total sem filtro).
        const list = target == null || target === "unsupported" ? [] : Array.isArray(target) ? target : [target];
        for (const id of list) expect(capability!.indicators.some((i) => i.id === id), `${signal.phrase} → ${id}`).toBe(true);
      }
    }
  });

  it("nenhum arquivo do motor nativo importa provedor de IA, o fluxo com modelo ou rotas de tokens", () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source, file).not.toMatch(/_core\/llm|from "\.\.\/model"|engine-model|invokeLLM|BUILT_IN_FORGE|\/tokens\/(reserve|settle)/);
    }
    const router = readFileSync(join(dir, "../../routers/luma.ts"), "utf8");
    expect(router).not.toMatch(/_core\/llm|luma\/model|engine-model|forgeLumaModel|\/tokens\/(reserve|settle)/);
  });
});
