/**
 * Lote E — auditoria das dependências entre módulos (Nexo Modular).
 *
 * Para cada tela de módulo do catálogo v3 (rascunho), calcula as áreas comerciais da API que ela
 * consulta: rota do web → página → componentes usados → `trpc.*` → BFF → rota da API →
 * `classifyRoutePath` (a mesma regra do MOD-03a). Nada muda em tempo de execução.
 *
 * Uma área de **outro módulo** que não esteja em `requires` (direta ou indiretamente) é uma
 * dependência não declarada: com as restrições ligadas (MOD-03b), a chamada seria recusada para
 * quem não tem o módulo de destino. Cada uma está listada abaixo com o tratamento proposto. Uma
 * dependência nova, ou uma da lista que deixou de existir, faz o teste falhar.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getCommercialCatalogV3Draft } from "../../api/src/common/commercial/commercial-catalog";
import { classifyRoutePath } from "../../api/src/common/commercial/commercial-entitlements";
import {
  appRouterKeys,
  bffOwner,
  pageEntryFile,
  procedureMatches,
  routePages,
  trpcUsageFrom,
} from "./__contract__/commercialModuleAudit";
import { analyzeContract, loadRepositorySources } from "./__contract__/routeContract";

type Treatment = "reclassificar_core" | "degradar" | "declarar_requires" | "decidir";

/** Dependências não declaradas auditadas em 09/12/2026, com o tratamento proposto (para o MOD-03b). */
const AUDITED_UNDECLARED_DEPENDENCIES: ReadonlyArray<{
  module: string;
  route: string;
  target: string;
  treatment: Treatment;
  reason: string;
}> = [
  {
    module: "gestao_servicos", route: "/appointments", target: "gestao_equipe", treatment: "reclassificar_core",
    reason: "Lista de responsáveis (`people.assignees`) e aviso de carga: sem ela o FREE não atribui agendamento. Leitura de pessoas para atribuição deve ser Core.",
  },
  {
    module: "gestao_servicos", route: "/calendar", target: "gestao_equipe", treatment: "reclassificar_core",
    reason: "Mesma lista de responsáveis do agendamento, usada no calendário e no formulário de agendamento.",
  },
  {
    module: "gestao_servicos", route: "/service-orders", target: "gestao_equipe", treatment: "reclassificar_core",
    reason: "Responsável da OS (`people.assignees`): sem ela o FREE não atribui OS, funcionalidade crítica.",
  },
  {
    module: "gestao_servicos", route: "/service-orders", target: "estoque_produtos", treatment: "degradar",
    reason: "Materiais da OS (reserva e baixa de estoque) é uma seção opcional: sem Estoque, a seção some e a OS continua.",
  },
  {
    module: "comercial_crm", route: "/quotes", target: "gestao_servicos", treatment: "declarar_requires",
    reason: "Orçamento lista o catálogo de serviços. Todos os planos têm Gestão de serviços; no plano personalizado o CRM sozinho quebraria.",
  },
  {
    module: "financeiro", route: "/finances", target: "gestao_servicos", treatment: "declarar_requires",
    reason: "Cobranças pertencem a Gestão de serviços desde a FI-1. Finanças lista, recebe, cancela e cria cobranças.",
  },
  {
    module: "inteligencia_empresarial", route: "/commercial-insights", target: "estoque_produtos", treatment: "decidir",
    reason: "Envelhecimento de estoque nos indicadores comerciais. Declarar Estoque como requisito ou ocultar a seção sem Estoque.",
  },
  {
    module: "whatsapp", route: "/whatsapp", target: "gestao_servicos", treatment: "declarar_requires",
    reason: "A caixa do WhatsApp mostra o contexto do cliente (agendamentos, OS e cobranças). Todos os planos com WhatsApp têm Gestão de serviços.",
  },
];

/** Procedimentos do BFF sem chamada à API (ou definidos fora de `routers/*`), todos do Core. */
const KNOWN_LOCAL_PROCEDURES = new Set(["session.me", "session.logout", "commerce.catalogPhotoEnabled"]);

const WEB_ROOT = path.resolve(__dirname, "..");

function computeEdges() {
  const report = analyzeContract(loadRepositorySources());
  const keys = appRouterKeys(readFileSync(path.join(WEB_ROOT, "server", "routers.ts"), "utf8"));
  const owners: Array<{ owner: string; area: string }> = [];
  for (const call of report.calls) {
    if (!call.path) continue;
    const owner = bffOwner(call.fn, keys);
    if (owner) owners.push({ owner, area: classifyRoutePath(call.path.split("?")[0]) ?? "nao_classificada" });
  }
  const pages = routePages(readFileSync(path.join(WEB_ROOT, "client", "src", "App.tsx"), "utf8"));
  const catalog = getCommercialCatalogV3Draft();
  const requiresClosure = (id: string): Set<string> => {
    const out = new Set<string>();
    const stack = [...(catalog.modules.find(m => m.id === id)?.requires ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (out.has(next)) continue;
      out.add(next);
      stack.push(...(catalog.modules.find(m => m.id === next)?.requires ?? []));
    }
    return out;
  };
  const edges: Array<{ module: string; route: string; target: string; procedures: string[] }> = [];
  const pagesWithoutScreen: string[] = [];
  const unresolved: string[] = [];
  const unclassified: string[] = [];
  for (const module of catalog.modules) {
    const declared = requiresClosure(module.id);
    for (const route of module.includes.filter(item => item.startsWith("/"))) {
      const page = pages.get(route);
      if (!page) {
        pagesWithoutScreen.push(`${module.id} ${route}`);
        continue;
      }
      if ("alias" in page) continue;
      const byTarget = new Map<string, Set<string>>();
      for (const usage of trpcUsageFrom(pageEntryFile(page), page.exportName)) {
        const hits = owners.filter(owner => procedureMatches(usage.procedure, owner.owner));
        if (hits.length === 0) {
          if (!KNOWN_LOCAL_PROCEDURES.has(usage.procedure)) unresolved.push(`${route}: ${usage.procedure}`);
          continue;
        }
        for (const hit of hits) {
          if (hit.area === "nao_classificada") unclassified.push(`${route}: ${usage.procedure}`);
          if (hit.area === "core" || hit.area === module.id || declared.has(hit.area)) continue;
          if (!byTarget.has(hit.area)) byTarget.set(hit.area, new Set());
          byTarget.get(hit.area)!.add(usage.procedure);
        }
      }
      for (const [target, procedures] of byTarget) edges.push({ module: module.id, route, target, procedures: [...procedures].sort() });
    }
  }
  return { catalog, edges, pagesWithoutScreen, unresolved, unclassified };
}

describe("auditoria das dependências entre módulos (Lote E)", () => {
  const { catalog, edges, pagesWithoutScreen, unresolved, unclassified } = computeEdges();
  const key = (e: { module: string; route: string; target: string }) => `${e.module} ${e.route} → ${e.target}`;

  it("toda rota de módulo da v3 tem tela ou é apelido de outra", () => {
    expect(pagesWithoutScreen).toEqual([]);
  });

  it("todo procedimento usado pelas telas chega a uma rota da API classificada", () => {
    expect(unresolved).toEqual([]);
    expect(unclassified).toEqual([]);
  });

  it("as dependências não declaradas são exatamente as auditadas (nova ou extinta faz falhar)", () => {
    expect(edges.map(key).sort()).toEqual(AUDITED_UNDECLARED_DEPENDENCIES.map(key).sort());
  });

  it("cada item auditado tem tratamento e justificativa", () => {
    for (const item of AUDITED_UNDECLARED_DEPENDENCIES) {
      expect(["reclassificar_core", "degradar", "declarar_requires", "decidir"]).toContain(item.treatment);
      expect(item.reason.length).toBeGreaterThanOrEqual(40);
    }
  });

  it("dependências declaradas em `requires` cobrem as telas de Compras e Vendas", () => {
    const requires = Object.fromEntries(catalog.modules.map(m => [m.id, m.requires]));
    expect(requires.compras_fornecedores).toContain("estoque_produtos");
    expect(requires.vendas_pdv).toContain("estoque_produtos");
    expect(edges.some(e => e.module === "compras_fornecedores" || e.module === "vendas_pdv")).toBe(false);
  });

  it("impacto nos planos da v3: só Gestão de equipe e Estoque faltam ao FREE", () => {
    const broken = new Set<string>();
    for (const composition of catalog.planComposition) {
      const modules = new Set(composition.modules);
      for (const edge of edges) if (modules.has(edge.module as never) && !modules.has(edge.target as never)) broken.add(`${composition.plan}: ${key(edge)}`);
    }
    expect([...broken].sort()).toEqual([
      "FREE: gestao_servicos /appointments → gestao_equipe",
      "FREE: gestao_servicos /calendar → gestao_equipe",
      "FREE: gestao_servicos /service-orders → estoque_produtos",
      "FREE: gestao_servicos /service-orders → gestao_equipe",
    ]);
  });
});
