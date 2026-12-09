/**
 * Lote E — auditoria das dependências entre módulos (Nexo Modular).
 *
 * Para cada tela de módulo do catálogo v3 (rascunho), calcula as áreas comerciais da API que ela
 * consulta: rota do web → página → componentes usados → `trpc.*` → BFF → rota da API →
 * `classifyRoutePath` (a mesma regra do MOD-03a). Nada muda em tempo de execução.
 *
 * Uma área de **outro módulo** que não esteja em `requires` (direta ou indiretamente) é uma
 * dependência não declarada: com as restrições ligadas (MOD-03b), a chamada seria recusada para
 * quem não tem o módulo de destino. Cada uma está listada abaixo com o tratamento. Uma
 * dependência nova, ou uma da lista que deixou de existir, faz o teste falhar.
 *
 * Lote F: todas são degradadas por `useModuleAvailable` (commercial-module-gate), e o teste prova
 * que o gate existe em cada arquivo que faz a chamada cruzada (ou na página de entrada).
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

type Treatment = "degradar" | "declarar_requires" | "decidir";

/**
 * Dependências entre módulos auditadas no Lote E (09/12/2026) e tratadas no Lote F.
 *
 * - `degradar`: a seção que consulta o outro módulo usa `useModuleAvailable("<destino>")`
 *   (commercial-module-gate) e some, ou dá lugar a um aviso, sem o módulo. O teste exige o gate no
 *   arquivo de cada chamada ou na página de entrada.
 * - `declarar_requires` / `decidir`: nenhuma restante. A leitura de responsáveis
 *   (`people.assignees`) foi para o Core pela CO-1 e deixou de ser dependência.
 */
const AUDITED_UNDECLARED_DEPENDENCIES: ReadonlyArray<{
  module: string;
  route: string;
  target: string;
  treatment: Treatment;
  reason: string;
}> = [
  {
    module: "gestao_servicos", route: "/appointments", target: "gestao_equipe", treatment: "degradar",
    reason: "Aviso de carga do responsável (`people.operationalSummary`): sem Gestão de equipe, o aviso some e a atribuição continua.",
  },
  {
    module: "gestao_servicos", route: "/calendar", target: "gestao_equipe", treatment: "degradar",
    reason: "Capacidade da equipe e aviso de carga: sem Gestão de equipe, o calendário mostra um aviso no lugar do resumo.",
  },
  {
    module: "gestao_servicos", route: "/service-orders", target: "gestao_equipe", treatment: "degradar",
    reason: "Aviso de carga do responsável da OS: sem Gestão de equipe, o aviso some; a lista de responsáveis é Core (CO-1).",
  },
  {
    module: "gestao_servicos", route: "/service-orders", target: "estoque_produtos", treatment: "degradar",
    reason: "Materiais da OS (reserva e baixa de estoque) é uma seção opcional: sem Estoque, a seção some e a OS continua.",
  },
  {
    module: "comercial_crm", route: "/quotes", target: "gestao_servicos", treatment: "degradar",
    reason: "Busca no catálogo de serviços do orçamento: sem Gestão de serviços, dá lugar a um aviso; itens já incluídos continuam editáveis.",
  },
  {
    module: "financeiro", route: "/finances", target: "gestao_servicos", treatment: "degradar",
    reason: "Carteira de cobranças (FI-1): sem Gestão de serviços, dá lugar a um aviso; resumo, origem dos recebimentos e fila continuam.",
  },
  {
    module: "inteligencia_empresarial", route: "/commercial-insights", target: "estoque_produtos", treatment: "degradar",
    reason: "Envelhecimento de estoque nos indicadores comerciais: sem Estoque, a seção some e os demais indicadores continuam.",
  },
  {
    module: "whatsapp", route: "/whatsapp", target: "gestao_servicos", treatment: "degradar",
    reason: "Contexto do cliente na conversa (agendamentos, OS e cobranças): sem Gestão de serviços, fica vazio e a conversa continua.",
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
  const edges: Array<{ module: string; route: string; target: string; procedures: string[]; files: string[]; entry: string }> = [];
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
      const filesByTarget = new Map<string, Set<string>>();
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
          if (!filesByTarget.has(hit.area)) filesByTarget.set(hit.area, new Set());
          filesByTarget.get(hit.area)!.add(usage.file);
        }
      }
      const entry = path.relative(path.join(WEB_ROOT, "client", "src"), pageEntryFile(page));
      for (const [target, procedures] of byTarget) {
        edges.push({ module: module.id, route, target, procedures: [...procedures].sort(), files: [...filesByTarget.get(target)!].sort(), entry });
      }
    }
  }
  return { catalog, edges, pagesWithoutScreen, unresolved, unclassified };
}

/** O arquivo declara o gate do módulo de destino (Lote F). */
function hasModuleGate(file: string, target: string): boolean {
  const source = readFileSync(path.join(WEB_ROOT, "client", "src", file), "utf8");
  return source.includes(`useModuleAvailable("${target}")`);
}

describe("auditoria das dependências entre módulos (Lotes E e F)", () => {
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
      expect(["degradar", "declarar_requires", "decidir"]).toContain(item.treatment);
      expect(item.reason.length).toBeGreaterThanOrEqual(40);
    }
  });

  it("dependências declaradas em `requires` cobrem as telas de Compras e Vendas", () => {
    const requires = Object.fromEntries(catalog.modules.map(m => [m.id, m.requires]));
    expect(requires.compras_fornecedores).toContain("estoque_produtos");
    expect(requires.vendas_pdv).toContain("estoque_produtos");
    expect(edges.some(e => e.module === "compras_fornecedores" || e.module === "vendas_pdv")).toBe(false);
  });

  it("Lote F: toda dependência degradada tem o gate do destino em cada chamada (ou na página de entrada)", () => {
    const missing: string[] = [];
    for (const edge of edges) {
      const audited = AUDITED_UNDECLARED_DEPENDENCIES.find(item => key(item) === key(edge));
      if (audited?.treatment !== "degradar") continue;
      if (hasModuleGate(edge.entry, edge.target)) continue;
      for (const file of edge.files) if (!hasModuleGate(file, edge.target)) missing.push(`${key(edge)} @ ${file}`);
    }
    expect(missing).toEqual([]);
  });

  it("Lote F: nenhuma dependência fica sem tratamento de desacoplamento", () => {
    expect(AUDITED_UNDECLARED_DEPENDENCIES.filter(item => item.treatment !== "degradar").map(key)).toEqual([]);
  });

  it("CO-1: a lista de responsáveis (people.assignees) não é mais dependência de nenhuma tela", () => {
    expect(edges.filter(edge => edge.procedures.includes("people.assignees")).map(key)).toEqual([]);
  });

  it("impacto nos planos da v3: o FREE só perde seções degradáveis (nenhuma chamada sem gate)", () => {
    const broken = new Set<string>();
    for (const composition of catalog.planComposition) {
      const modules = new Set(composition.modules);
      for (const edge of edges) {
        if (!modules.has(edge.module as never) || modules.has(edge.target as never)) continue;
        const treatment = AUDITED_UNDECLARED_DEPENDENCIES.find(item => key(item) === key(edge))?.treatment;
        broken.add(`${composition.plan}: ${key(edge)}${treatment === "degradar" ? " (degradada)" : ""}`);
      }
    }
    expect([...broken].sort()).toEqual([
      "FREE: gestao_servicos /appointments → gestao_equipe (degradada)",
      "FREE: gestao_servicos /calendar → gestao_equipe (degradada)",
      "FREE: gestao_servicos /service-orders → estoque_produtos (degradada)",
      "FREE: gestao_servicos /service-orders → gestao_equipe (degradada)",
    ]);
  });
});
