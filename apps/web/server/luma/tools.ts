/**
 * Luma L1-A — ferramentas oficiais, somente leitura.
 *
 * Cada ferramenta lê uma rota que o app já usa, com a sessão de quem pergunta (`LumaReader`, montado
 * no roteador a partir dos procedimentos do BFF). Nada aqui recebe empresa, usuário ou papel do texto
 * da conversa: o escopo vem da sessão, e a API continua sendo a autoridade (RBAC, redação de valores
 * da §34, isolamento entre empresas e direitos comerciais). As ferramentas não escrevem nada.
 *
 * Minimização: só números agregados saem daqui para o modelo. Nomes de clientes, documentos,
 * telefones, e-mails e títulos de registros ficam de fora.
 */
import { LUMA_FACT_CURRENCY, type LumaFact, type LumaFactUnit, type LumaSource, type LumaToolName } from "./facts";
import type { LumaIndicatorId } from "./native/types";
import { addDays, civilDate as zonedCivilDate, weekday, zonedDayRange } from "./native/temporal";

export type LumaRole = "ADMIN" | "MANAGER" | "STAFF" | "VIEWER";

/** Leituras usadas pela Luma. Os tipos são os campos que ela lê dos contratos do BFF. */
export type LumaReader = {
  operationalCounts?(): Promise<{
    totalCustomers: number;
    openServiceOrders: number;
    overdueServiceOrders: number;
    inProgressOrders: number;
    completedOrders: number;
  }>;
  dashboardKpis(): Promise<{
    totalCustomers: number;
    openServiceOrders: number;
    overdueServiceOrders: number;
    inProgressOrders: number;
    completedOrders: number;
    weeklyRevenueInCents: number | null;
    netWeeklyRevenueInCents?: number | null;
    pendingPaymentsInCents: number | null;
    paymentsReceivedCount: number | null;
    financialDataRestricted?: true;
    /** Moeda dos valores (a da organização) e valores em outras moedas fora dos totais. */
    financialAuthority?: { currency: string; otherCurrencies: readonly unknown[] };
  }>;
  openBalances(): Promise<{
    currency: string; mixed: boolean; pending: number | null;
    /** Só agregados da moeda da organização, sem os itens das cobranças. */
    overdueCharges: { count: number; totalAmountCents: number } | null;
  }>;
  appointmentCounts?(query: { from: string; to: string }): Promise<{ total: number; confirmed: number; scheduled: number }>;
  appointmentsTotal(query: { from: string; to: string; status?: "SCHEDULED" | "CONFIRMED" }): Promise<number>;
  restock(): Promise<{ items: Array<{ status: "RUPTURE" | "BELOW_LEAD_TIME" | "BELOW_MINIMUM" | "OK" | "NO_DEMAND" }> }>;
  /** L1-C: fuso da organização (`/organization-settings/display-preferences`), para "hoje" e "amanhã". */
  organizationTimeZone?(): Promise<string>;
};

export type LumaAgendaPeriod = "hoje" | "amanha" | "proximos_7_dias" | "semana_atual" | "proxima_semana";

export const LUMA_AGENDA_PERIODS: readonly LumaAgendaPeriod[] = ["hoje", "amanha", "proximos_7_dias", "semana_atual", "proxima_semana"];

export type LumaToolArgs = { periodo?: LumaAgendaPeriod };

/** Saldos são atuais, mesmo em respostas que também citam o fluxo da semana. */
export function isBalance(id: LumaIndicatorId) {
  return id === "a_receber" || id.startsWith("cobrancas_");
}

export type LumaToolContext = { focus?: readonly LumaIndicatorId[]; timeZone?: string };

type RawFact = { indicator: LumaIndicatorId; label: string; value: number | null | undefined; unit: LumaFactUnit };

/** Avisos sem números, mostrados junto da resposta (ex.: moeda não suportada). */
export type LumaToolRun = { period: string; facts: RawFact[]; notes?: string[] };

export type LumaToolDefinition = {
  name: LumaToolName;
  description: string;
  /** Papéis que podem usar a ferramenta. Papel fora da lista nem vê a ferramenta. */
  roles: readonly LumaRole[];
  route: string;
  /** Parâmetros aceitos (esquema JSON enviado ao modelo). Nenhum identifica empresa ou pessoa. */
  parameters: Record<string, unknown>;
  run(reader: LumaReader, args: LumaToolArgs, now: Date, context?: LumaToolContext): Promise<LumaToolRun>;
};

const ALL_ROLES: readonly LumaRole[] = ["ADMIN", "MANAGER", "STAFF", "VIEWER"];
/** §34: valores financeiros só para ADMIN/MANAGER (mesma regra da API e do `financeReaderProcedure`). */
const FINANCE_ROLES: readonly LumaRole[] = ["ADMIN", "MANAGER"];
const NO_PARAMETERS = { type: "object", properties: {}, additionalProperties: false } as const;

/**
 * Fuso padrão quando o da organização não foi lido (fluxo L1-A com modelo, mantido isolado).
 * No motor nativo (L1-C) a agenda sempre recebe o fuso da organização; sem ele, a agenda fica
 * indisponível em vez de supor um fuso.
 */
export const LUMA_DEFAULT_TIME_ZONE = "America/Sao_Paulo";

function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

function zoneLabel(timeZone: string): string {
  return timeZone === LUMA_DEFAULT_TIME_ZONE ? "horário de Brasília" : `fuso ${timeZone}`;
}

/** Dias civis de cada período da agenda, a partir de hoje no fuso. Semana = segunda a domingo. */
export function agendaDays(period: LumaAgendaPeriod, today: string): { first: string; last: string } {
  const dow = weekday(today); // 0 = domingo
  const toSunday = dow === 0 ? 0 : 7 - dow;
  switch (period) {
    case "hoje":
      return { first: today, last: today };
    case "amanha":
      return { first: addDays(today, 1), last: addDays(today, 1) };
    case "proximos_7_dias":
      return { first: today, last: addDays(today, 6) };
    case "semana_atual":
      return { first: today, last: addDays(today, toSunday) };
    case "proxima_semana":
      return { first: addDays(today, toSunday + 1), last: addDays(today, toSunday + 7) };
  }
}

function agendaPeriodLabel(period: LumaAgendaPeriod, first: string, last: string, timeZone: string): string {
  const zone = zoneLabel(timeZone);
  switch (period) {
    case "hoje":
      return `hoje, ${dayMonth(first)}, ${zone}`;
    case "amanha":
      return `amanhã, ${dayMonth(first)}, ${zone}`;
    case "semana_atual":
      return `de hoje, ${dayMonth(first)}, até domingo, ${dayMonth(last)}, ${zone}`;
    case "proxima_semana":
      return `próxima semana, de ${dayMonth(first)} a ${dayMonth(last)}, ${zone}`;
    case "proximos_7_dias":
      return `de ${dayMonth(first)} a ${dayMonth(last)}, ${zone}`;
  }
}

export const LUMA_TOOLS: readonly LumaToolDefinition[] = [
  {
    name: "resumo_painel",
    description: "Resumo atual do painel: clientes cadastrados e ordens de serviço abertas, em andamento, atrasadas e concluídas.",
    roles: ALL_ROLES,
    route: "/dashboard",
    parameters: NO_PARAMETERS,
    async run(reader) {
      const k = await (reader.operationalCounts?.() ?? reader.dashboardKpis());
      return {
        period: "dados atuais do painel",
        facts: [
          { indicator: "clientes_total", label: "Clientes cadastrados", value: k.totalCustomers, unit: "count" },
          { indicator: "os_abertas", label: "Ordens de serviço abertas", value: k.openServiceOrders, unit: "count" },
          { indicator: "os_andamento", label: "Ordens de serviço em andamento", value: k.inProgressOrders, unit: "count" },
          { indicator: "os_atrasadas", label: "Ordens de serviço atrasadas", value: k.overdueServiceOrders, unit: "count" },
          { indicator: "os_concluidas", label: "Ordens de serviço concluídas", value: k.completedOrders, unit: "count" },
        ],
      };
    },
  },
  {
    name: "recebimentos",
    description: "Recebimentos: valor recebido na semana, quantidade de pagamentos, valor a receber e cobranças vencidas.",
    roles: FINANCE_ROLES,
    route: "/finances",
    parameters: NO_PARAMETERS,
    async run(reader, _args, _now, context) {
      const focus = context?.focus;
      const k = !focus || focus.some((id) => !isBalance(id)) ? await reader.dashboardKpis() : undefined;
      if (k?.financialDataRestricted) return { period: "semana atual, desde domingo no fuso da empresa", facts: [] };
      const balances = !focus || focus.some(isBalance) ? await reader.openBalances() : undefined;
      const raw = (k ? k.financialAuthority?.currency : balances?.currency) ?? "";
      const current = balances?.currency === raw ? balances : undefined;
      const counts: RawFact[] = [
        { indicator: "pagamentos_semana", label: "Pagamentos recebidos na semana", value: k?.paymentsReceivedCount, unit: "count" },
        { indicator: "cobrancas_vencidas_qtd", label: "Cobranças vencidas", value: current?.overdueCharges?.count, unit: "count" },
      ];
      // P2 do Codex na #1396: os valores vêm na moeda da organização. No L1 a Luma só mostra
      // valores em reais; outra moeda (ou moeda não informada) fica de fora, com aviso.
      const currency = /^[A-Z]{3}$/.test(raw) ? raw : undefined;
      if (currency !== LUMA_FACT_CURRENCY) {
        return {
          period: "semana atual, desde domingo no fuso da empresa",
          facts: counts,
          notes: [
            currency
              ? `Os valores em dinheiro não são mostrados porque a moeda da empresa é ${currency}, e a Luma ainda só mostra valores em reais (BRL).`
              : "Os valores em dinheiro não são mostrados porque a moeda não foi informada.",
          ],
        };
      }
      return {
        period: "semana atual, desde domingo no fuso da empresa",
        facts: [
          { indicator: "recebido_semana", label: "Recebido na semana (líquido de estornos)", value: Number.isSafeInteger(k?.netWeeklyRevenueInCents) ? k?.netWeeklyRevenueInCents : null, unit: "cents" },
          counts[0],
          { indicator: "a_receber", label: "Valor a receber", value: current?.pending, unit: "cents" },
          counts[1],
          { indicator: "cobrancas_vencidas_valor", label: "Valor das cobranças vencidas", value: current?.overdueCharges?.totalAmountCents, unit: "cents" },
        ],
        notes: current?.mixed || k?.financialAuthority?.otherCurrencies.length
          ? ["Há valores em outras moedas que não entram nestes totais em reais."]
          : undefined,
      };
    },
  },
  {
    name: "ordens_servico",
    description: "Situação das ordens de serviço: abertas, em andamento, atrasadas e concluídas.",
    roles: ALL_ROLES,
    route: "/service-orders",
    parameters: NO_PARAMETERS,
    async run(reader) {
      const k = await (reader.operationalCounts?.() ?? reader.dashboardKpis());
      return {
        period: "dados atuais",
        facts: [
          { indicator: "os_abertas", label: "Ordens de serviço abertas", value: k.openServiceOrders, unit: "count" },
          { indicator: "os_andamento", label: "Ordens de serviço em andamento", value: k.inProgressOrders, unit: "count" },
          { indicator: "os_atrasadas", label: "Ordens de serviço atrasadas", value: k.overdueServiceOrders, unit: "count" },
          { indicator: "os_concluidas", label: "Ordens de serviço concluídas", value: k.completedOrders, unit: "count" },
        ],
      };
    },
  },
  {
    name: "agenda",
    description: "Atendimentos da agenda (hoje, amanhã, esta semana, próxima semana ou próximos 7 dias): total, confirmados e ainda não confirmados.",
    roles: ALL_ROLES,
    route: "/appointments",
    parameters: {
      type: "object",
      properties: { periodo: { type: "string", enum: [...LUMA_AGENDA_PERIODS] } },
      additionalProperties: false,
    },
    async run(reader, args, now, context) {
      const period: LumaAgendaPeriod = args.periodo ?? "hoje";
      const timeZone = context?.timeZone ?? LUMA_DEFAULT_TIME_ZONE;
      const { first, last } = agendaDays(period, zonedCivilDate(now, timeZone));
      // Início do primeiro dia e fim do último no fuso da organização (com horário de verão, se houver).
      const range = zonedDayRange(first, last, timeZone);
      const wants = (id: LumaIndicatorId) => !context?.focus || context.focus.includes(id);
      const counts = await reader.appointmentCounts?.(range);
      const [total, confirmed, scheduled] = counts ? [
        wants("agenda_total") ? counts.total : undefined,
        wants("agenda_confirmados") ? counts.confirmed : undefined,
        wants("agenda_nao_confirmados") ? counts.scheduled : undefined,
      ] : await Promise.all([
        wants("agenda_total") ? reader.appointmentsTotal(range) : undefined,
        wants("agenda_confirmados") ? reader.appointmentsTotal({ ...range, status: "CONFIRMED" }) : undefined,
        wants("agenda_nao_confirmados") ? reader.appointmentsTotal({ ...range, status: "SCHEDULED" }) : undefined,
      ]);
      return {
        period: agendaPeriodLabel(period, first, last, timeZone),
        facts: [
          { indicator: "agenda_total", label: "Atendimentos na agenda (todas as situações)", value: total, unit: "count" },
          { indicator: "agenda_confirmados", label: "Atendimentos confirmados", value: confirmed, unit: "count" },
          { indicator: "agenda_nao_confirmados", label: "Atendimentos agendados ainda não confirmados", value: scheduled, unit: "count" },
        ],
      };
    },
  },
  {
    name: "estoque",
    description: "Reposição de estoque: produtos em ruptura, abaixo do mínimo e abaixo do prazo de reposição.",
    roles: ["ADMIN"],
    route: "/inventory",
    parameters: NO_PARAMETERS,
    async run(reader) {
      const { items } = await reader.restock();
      const count = (status: string) => items.filter((i) => i.status === status).length;
      return {
        period: "demanda dos últimos 30 dias",
        facts: [
          { indicator: "estoque_ruptura", label: "Produtos em ruptura", value: count("RUPTURE"), unit: "count" },
          { indicator: "estoque_abaixo_minimo", label: "Produtos abaixo do mínimo", value: count("BELOW_MINIMUM"), unit: "count" },
          { indicator: "estoque_abaixo_prazo", label: "Produtos abaixo do prazo de reposição", value: count("BELOW_LEAD_TIME"), unit: "count" },
        ],
      };
    },
  },
];

export function normalizeLumaRole(role: unknown): LumaRole | null {
  const value = typeof role === "string" ? role.trim().toUpperCase() : "";
  return (ALL_ROLES as readonly string[]).includes(value) ? (value as LumaRole) : null;
}

/** Ferramentas oferecidas ao modelo para este papel. */
export function toolsForRole(role: LumaRole | null): LumaToolDefinition[] {
  if (!role) return [];
  return LUMA_TOOLS.filter((tool) => tool.roles.includes(role));
}

/** Argumentos aceitos: só o período da agenda. Qualquer outro campo é ignorado. */
export function parseToolArgs(raw: unknown): LumaToolArgs {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  const periodo = (value as { periodo?: unknown } | null)?.periodo;
  return typeof periodo === "string" && (LUMA_AGENDA_PERIODS as readonly string[]).includes(periodo) ? { periodo: periodo as LumaAgendaPeriod } : {};
}

export type LumaToolFailure = "sem_permissao" | "modulo_nao_contratado" | "indisponivel";

/** Classifica a falha de leitura sem expor detalhes internos ou do provedor. */
export function classifyToolError(error: unknown): LumaToolFailure {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  if (e?.cause?.code === "COMMERCIAL_MODULE_NOT_INCLUDED") return "modulo_nao_contratado";
  if (e?.code === "FORBIDDEN") return "sem_permissao";
  return "indisponivel";
}

export type LumaToolOutcome =
  | { tool: LumaToolName; status: "ok"; facts: Array<Omit<LumaFact, "id">>; notes: string[] }
  | { tool: LumaToolName; status: LumaToolFailure };

export async function runTool(tool: LumaToolDefinition, reader: LumaReader, args: LumaToolArgs, now: Date, context?: LumaToolContext): Promise<LumaToolOutcome> {
  try {
    const { period, facts, notes } = await tool.run(reader, args, now, context);
    const source = (indicator: LumaIndicatorId): LumaSource => ({
      tool: tool.name, route: tool.route,
      period: isBalance(indicator) ? "saldo atual" : period,
    });
    return {
      tool: tool.name,
      status: "ok",
      // Valor nulo = dado restrito ou indisponível para este papel: o fato não existe para a Luma.
      facts: facts
        .filter((f): f is RawFact & { value: number } => typeof f.value === "number" && Number.isFinite(f.value))
        .map((f) => ({ indicator: f.indicator, label: f.label, value: f.value, unit: f.unit, ...(f.unit === "cents" ? { currency: LUMA_FACT_CURRENCY } : {}), source: source(f.indicator) })),
      notes: (notes ?? []).filter((note) => !/\d/.test(note)),
    };
  } catch (error) {
    return { tool: tool.name, status: classifyToolError(error) };
  }
}
