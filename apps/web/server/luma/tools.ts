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

export type LumaRole = "ADMIN" | "MANAGER" | "STAFF" | "VIEWER";

/** Leituras usadas pela Luma. Os tipos são os campos que ela lê dos contratos do BFF. */
export type LumaReader = {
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
  dashboardAlerts(): Promise<{
    /** Nulo quando a API redige dados financeiros para o papel (§34). */
    overdueCharges: { count: number; totalAmountCents: number } | null;
  }>;
  appointmentsTotal(query: { from: string; to: string; status?: "SCHEDULED" | "CONFIRMED" }): Promise<number>;
  restock(): Promise<{ items: Array<{ status: "RUPTURE" | "BELOW_LEAD_TIME" | "BELOW_MINIMUM" | "OK" | "NO_DEMAND" }> }>;
};

export type LumaAgendaPeriod = "hoje" | "proximos_7_dias";

export type LumaToolArgs = { periodo?: LumaAgendaPeriod };

type RawFact = { label: string; value: number | null | undefined; unit: LumaFactUnit };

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
  run(reader: LumaReader, args: LumaToolArgs, now: Date): Promise<LumaToolRun>;
};

const ALL_ROLES: readonly LumaRole[] = ["ADMIN", "MANAGER", "STAFF", "VIEWER"];
/** §34: valores financeiros só para ADMIN/MANAGER (mesma regra da API e do `financeReaderProcedure`). */
const FINANCE_ROLES: readonly LumaRole[] = ["ADMIN", "MANAGER"];
const NO_PARAMETERS = { type: "object", properties: {}, additionalProperties: false } as const;

/** Fuso usado para "hoje" no L1-A (Brasília, sem horário de verão desde 2019). */
const AGENDA_TIME_ZONE = "America/Sao_Paulo";
const AGENDA_OFFSET = "-03:00";

function civilDate(now: Date, plusDays = 0): string {
  const shifted = new Date(now.getTime() + plusDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: AGENDA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(shifted);
}

function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export const LUMA_TOOLS: readonly LumaToolDefinition[] = [
  {
    name: "resumo_painel",
    description: "Resumo atual do painel: clientes cadastrados e ordens de serviço abertas, em andamento, atrasadas e concluídas.",
    roles: ALL_ROLES,
    route: "/dashboard",
    parameters: NO_PARAMETERS,
    async run(reader) {
      const k = await reader.dashboardKpis();
      return {
        period: "dados atuais do painel",
        facts: [
          { label: "Clientes cadastrados", value: k.totalCustomers, unit: "count" },
          { label: "Ordens de serviço abertas", value: k.openServiceOrders, unit: "count" },
          { label: "Ordens de serviço em andamento", value: k.inProgressOrders, unit: "count" },
          { label: "Ordens de serviço atrasadas", value: k.overdueServiceOrders, unit: "count" },
          { label: "Ordens de serviço concluídas", value: k.completedOrders, unit: "count" },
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
    async run(reader) {
      const [k, alerts] = await Promise.all([reader.dashboardKpis(), reader.dashboardAlerts()]);
      if (k.financialDataRestricted) return { period: "semana atual", facts: [] };
      const counts: RawFact[] = [
        { label: "Pagamentos recebidos na semana", value: k.paymentsReceivedCount, unit: "count" },
        { label: "Cobranças vencidas", value: alerts.overdueCharges?.count, unit: "count" },
      ];
      // P2 do Codex na #1396: os valores vêm na moeda da organização. No L1 a Luma só mostra
      // valores em reais; outra moeda (ou moeda não informada) fica de fora, com aviso.
      const raw = k.financialAuthority?.currency ?? "";
      const currency = /^[A-Z]{3}$/.test(raw) ? raw : undefined;
      if (currency !== LUMA_FACT_CURRENCY) {
        return {
          period: "semana atual",
          facts: counts,
          notes: [
            currency
              ? `Os valores em dinheiro não são mostrados porque a moeda da empresa é ${currency}, e a Luma ainda só mostra valores em reais (BRL).`
              : "Os valores em dinheiro não são mostrados porque a moeda não foi informada.",
          ],
        };
      }
      return {
        period: "semana atual",
        facts: [
          { label: "Recebido na semana (líquido de estornos)", value: k.netWeeklyRevenueInCents ?? k.weeklyRevenueInCents, unit: "cents" },
          counts[0],
          { label: "Valor a receber", value: k.pendingPaymentsInCents, unit: "cents" },
          counts[1],
          { label: "Valor das cobranças vencidas", value: alerts.overdueCharges?.totalAmountCents, unit: "cents" },
        ],
        notes: k.financialAuthority?.otherCurrencies.length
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
      const k = await reader.dashboardKpis();
      return {
        period: "dados atuais",
        facts: [
          { label: "Ordens de serviço abertas", value: k.openServiceOrders, unit: "count" },
          { label: "Ordens de serviço em andamento", value: k.inProgressOrders, unit: "count" },
          { label: "Ordens de serviço atrasadas", value: k.overdueServiceOrders, unit: "count" },
          { label: "Ordens de serviço concluídas", value: k.completedOrders, unit: "count" },
        ],
      };
    },
  },
  {
    name: "agenda",
    description: "Atendimentos da agenda de hoje ou dos próximos 7 dias: total, confirmados e ainda não confirmados.",
    roles: ALL_ROLES,
    route: "/appointments",
    parameters: {
      type: "object",
      properties: { periodo: { type: "string", enum: ["hoje", "proximos_7_dias"] } },
      additionalProperties: false,
    },
    async run(reader, args, now) {
      const week = args.periodo === "proximos_7_dias";
      const first = civilDate(now);
      const last = civilDate(now, week ? 6 : 0);
      const range = { from: `${first}T00:00:00${AGENDA_OFFSET}`, to: `${last}T23:59:59.999${AGENDA_OFFSET}` };
      const [total, confirmed, scheduled] = await Promise.all([
        reader.appointmentsTotal(range),
        reader.appointmentsTotal({ ...range, status: "CONFIRMED" }),
        reader.appointmentsTotal({ ...range, status: "SCHEDULED" }),
      ]);
      const period = week ? `de ${dayMonth(first)} a ${dayMonth(last)}, horário de Brasília` : `hoje, ${dayMonth(first)}, horário de Brasília`;
      return {
        period,
        facts: [
          { label: "Atendimentos na agenda (todas as situações)", value: total, unit: "count" },
          { label: "Atendimentos confirmados", value: confirmed, unit: "count" },
          { label: "Atendimentos agendados ainda não confirmados", value: scheduled, unit: "count" },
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
          { label: "Produtos em ruptura", value: count("RUPTURE"), unit: "count" },
          { label: "Produtos abaixo do mínimo", value: count("BELOW_MINIMUM"), unit: "count" },
          { label: "Produtos abaixo do prazo de reposição", value: count("BELOW_LEAD_TIME"), unit: "count" },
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
  return periodo === "hoje" || periodo === "proximos_7_dias" ? { periodo } : {};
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

export async function runTool(tool: LumaToolDefinition, reader: LumaReader, args: LumaToolArgs, now: Date): Promise<LumaToolOutcome> {
  try {
    const { period, facts, notes } = await tool.run(reader, args, now);
    const source: LumaSource = { tool: tool.name, route: tool.route, period };
    return {
      tool: tool.name,
      status: "ok",
      // Valor nulo = dado restrito ou indisponível para este papel: o fato não existe para a Luma.
      facts: facts
        .filter((f): f is RawFact & { value: number } => typeof f.value === "number" && Number.isFinite(f.value))
        .map((f) => ({ label: f.label, value: f.value, unit: f.unit, source })),
      notes: (notes ?? []).filter((note) => !/\d/.test(note)),
    };
  } catch (error) {
    return { tool: tool.name, status: classifyToolError(error) };
  }
}
