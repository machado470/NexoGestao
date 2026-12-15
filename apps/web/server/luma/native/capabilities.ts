/**
 * Luma Capability Registry — catálogo de capacidades (L1-C).
 *
 * Registro estático e tipado das consultas que a Luma pode fazer. Cada capacidade aponta para UMA
 * ferramenta oficial de `tools.ts` (que lê as rotas do BFF com a sessão de quem pergunta) e declara:
 * papéis, módulo comercial, períodos aceitos, unidades, custo máximo em leituras, sensibilidade,
 * versão e estado. O catálogo não contorna nenhuma guarda: papéis e leituras continuam sendo
 * decididos pela API; aqui só se decide o que a Luma nem tenta.
 *
 * Fontes vetadas (testadas): rotas sem papel declarado (`/timeline/*`, `/risk/people/:personId`),
 * rotas de diagnóstico da plataforma (`/internal/diagnostics/*`) e qualquer rota de escrita.
 */
import { LUMA_TOOLS, type LumaRole, type LumaToolDefinition } from "../tools";
import type { LumaCapabilityId, LumaCommercialModule, LumaIndicatorId, LumaPeriodKind } from "./types";

export type LumaCapabilityState = "ativa" | "experimental" | "indisponivel";

export type LumaIndicatorSpec = {
  id: LumaIndicatorId;
  /** Rótulo do fato (o mesmo que a ferramenta publica). */
  label: string;
  unit: "count" | "cents";
  /** Módulo comercial do dado (pode diferir do da capacidade: o painel mistura módulos). */
  module: LumaCommercialModule;
};

export type LumaCapability = {
  id: LumaCapabilityId;
  version: string;
  state: LumaCapabilityState;
  /** Frase curta para ajuda e esclarecimentos ("ordens de serviço abertas, atrasadas…"). */
  summary: string;
  /** Título da resposta. */
  title: string;
  /** Tela do app onde o usuário confere. */
  screenRoute: string;
  /** Rotas da API lidas (por meio dos procedimentos do BFF). Todas GET e com papel declarado. */
  apiRoutes: readonly string[];
  roles: readonly LumaRole[];
  module: LumaCommercialModule;
  indicators: readonly LumaIndicatorSpec[];
  periods: {
    supported: readonly LumaPeriodKind[];
    /** Período usado quando a pergunta não diz qual. */
    default: LumaPeriodKind;
    /** Pedidos tratados como o período atual da fonte ("agora", "hoje" num retrato do momento). */
    sameAsCurrent: readonly LumaPeriodKind[];
  };
  currency: "BRL" | null;
  /** Leituras de dados no pior caso (sem contar leituras de controle: direitos e fuso). */
  maxReads: number;
  /** A capacidade precisa do fuso da organização. */
  needsTimeZone: boolean;
  sensitivity: "operacional" | "financeiro" | "estoque";
  /** O que a Luma faz quando a fonte falha: informa a indisponibilidade, nunca mostra zero. */
  whenUnavailable: "informar";
  tool: LumaToolDefinition;
};

const tool = (name: LumaCapabilityId): LumaToolDefinition => {
  const found = LUMA_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`Ferramenta da Luma ausente: ${name}`);
  return found;
};

const OS_INDICATORS: readonly LumaIndicatorSpec[] = [
  { id: "os_abertas", label: "Ordens de serviço abertas", unit: "count", module: "gestao_servicos" },
  { id: "os_andamento", label: "Ordens de serviço em andamento", unit: "count", module: "gestao_servicos" },
  { id: "os_atrasadas", label: "Ordens de serviço atrasadas", unit: "count", module: "gestao_servicos" },
  { id: "os_concluidas", label: "Ordens de serviço concluídas", unit: "count", module: "gestao_servicos" },
];

const SNAPSHOT = { supported: ["atual"], default: "atual", sameAsCurrent: ["hoje", "atual"] } as const;

export const LUMA_CAPABILITIES: readonly LumaCapability[] = [
  {
    id: "resumo_painel",
    version: "1",
    state: "ativa",
    summary: "resumo do painel (clientes e ordens de serviço)",
    title: "Resumo do painel",
    screenRoute: "/dashboard",
    apiRoutes: ["GET /dashboard/metrics"],
    roles: tool("resumo_painel").roles,
    module: "core",
    indicators: [{ id: "clientes_total", label: "Clientes cadastrados", unit: "count", module: "core" }, ...OS_INDICATORS],
    periods: SNAPSHOT,
    currency: null,
    maxReads: 1,
    needsTimeZone: false,
    sensitivity: "operacional",
    whenUnavailable: "informar",
    tool: tool("resumo_painel"),
  },
  {
    id: "ordens_servico",
    version: "1",
    state: "ativa",
    summary: "ordens de serviço abertas, em andamento, atrasadas e concluídas",
    title: "Ordens de serviço",
    screenRoute: "/service-orders",
    apiRoutes: ["GET /dashboard/metrics"],
    roles: tool("ordens_servico").roles,
    module: "gestao_servicos",
    indicators: OS_INDICATORS,
    periods: SNAPSHOT,
    currency: null,
    maxReads: 1,
    needsTimeZone: false,
    sensitivity: "operacional",
    whenUnavailable: "informar",
    tool: tool("ordens_servico"),
  },
  {
    id: "recebimentos",
    version: "1",
    state: "ativa",
    summary: "recebimentos da semana, valor a receber e cobranças vencidas",
    title: "Recebimentos",
    screenRoute: "/finances",
    apiRoutes: ["GET /dashboard/metrics", "GET /dashboard/alerts"],
    roles: tool("recebimentos").roles,
    // Mesma classificação comercial das rotas de cobranças e pagamentos (`/finance/charges`,
    // `/finance/payments` → gestão de serviços em COMMERCIAL_AREA_RULES).
    module: "gestao_servicos",
    indicators: [
      { id: "recebido_semana", label: "Recebido na semana (líquido de estornos)", unit: "cents", module: "gestao_servicos" },
      { id: "pagamentos_semana", label: "Pagamentos recebidos na semana", unit: "count", module: "gestao_servicos" },
      { id: "a_receber", label: "Valor a receber", unit: "cents", module: "gestao_servicos" },
      { id: "cobrancas_vencidas_qtd", label: "Cobranças vencidas", unit: "count", module: "gestao_servicos" },
      { id: "cobrancas_vencidas_valor", label: "Valor das cobranças vencidas", unit: "cents", module: "gestao_servicos" },
    ],
    // A fonte só entrega a semana atual: nenhum outro período é respondido com estes números.
    periods: { supported: ["semana_atual"], default: "semana_atual", sameAsCurrent: ["semana_atual", "atual"] },
    currency: "BRL",
    maxReads: 2,
    needsTimeZone: false,
    sensitivity: "financeiro",
    whenUnavailable: "informar",
    tool: tool("recebimentos"),
  },
  {
    id: "agenda",
    version: "2",
    state: "ativa",
    summary: "atendimentos da agenda (hoje, amanhã, esta semana, próxima semana ou próximos sete dias)",
    title: "Agenda",
    screenRoute: "/appointments",
    apiRoutes: ["GET /appointments", "GET /organization-settings/display-preferences"],
    roles: tool("agenda").roles,
    module: "gestao_servicos",
    indicators: [
      { id: "agenda_total", label: "Atendimentos na agenda (todas as situações)", unit: "count", module: "gestao_servicos" },
      { id: "agenda_confirmados", label: "Atendimentos confirmados", unit: "count", module: "gestao_servicos" },
      { id: "agenda_nao_confirmados", label: "Atendimentos agendados ainda não confirmados", unit: "count", module: "gestao_servicos" },
    ],
    periods: { supported: ["hoje", "amanha", "proximos_7_dias", "semana_atual", "proxima_semana"], default: "hoje", sameAsCurrent: ["atual"] },
    currency: null,
    maxReads: 3,
    needsTimeZone: true,
    sensitivity: "operacional",
    whenUnavailable: "informar",
    tool: tool("agenda"),
  },
  {
    id: "estoque",
    version: "1",
    state: "ativa",
    summary: "reposição de estoque (ruptura, abaixo do mínimo e abaixo do prazo de reposição)",
    title: "Reposição de estoque",
    screenRoute: "/inventory",
    apiRoutes: ["GET /commerce/restock"],
    roles: tool("estoque").roles,
    module: "estoque_produtos",
    indicators: [
      { id: "estoque_ruptura", label: "Produtos em ruptura", unit: "count", module: "estoque_produtos" },
      { id: "estoque_abaixo_minimo", label: "Produtos abaixo do mínimo", unit: "count", module: "estoque_produtos" },
      { id: "estoque_abaixo_prazo", label: "Produtos abaixo do prazo de reposição", unit: "count", module: "estoque_produtos" },
    ],
    periods: SNAPSHOT,
    currency: null,
    maxReads: 1,
    needsTimeZone: false,
    sensitivity: "estoque",
    whenUnavailable: "informar",
    tool: tool("estoque"),
  },
];

/** Rotas que a Luma não pode usar como fonte (achados de autorização e diagnóstico de plataforma). */
export const LUMA_FORBIDDEN_SOURCE_PATTERNS: readonly RegExp[] = [/^GET \/timeline\b/, /^GET \/risk\/people\b/, /^GET \/internal\/diagnostics\b/, /^(POST|PUT|PATCH|DELETE) /];

export const LUMA_CAPABILITY_BY_ID: ReadonlyMap<LumaCapabilityId, LumaCapability> = new Map(LUMA_CAPABILITIES.map((c) => [c.id, c]));

export function capabilitiesForRole(role: LumaRole | null): LumaCapability[] {
  if (!role) return [];
  return LUMA_CAPABILITIES.filter((c) => c.state === "ativa" && c.roles.includes(role));
}

export function indicatorSpec(id: LumaIndicatorId): { capability: LumaCapability; indicator: LumaIndicatorSpec } {
  for (const capability of LUMA_CAPABILITIES) {
    const indicator = capability.indicators.find((i) => i.id === id);
    if (indicator) return { capability, indicator };
  }
  throw new Error(`Indicador desconhecido: ${id}`);
}
