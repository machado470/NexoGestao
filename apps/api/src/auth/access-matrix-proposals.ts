/**
 * §38 — matriz definitiva de acesso por papel (P1–P6) e contratos das regras RECOMENDADAS, ainda NÃO aprovadas.
 *
 * Nada em produção importa este módulo (teste de guarda em `access-matrix-proposals.spec.ts`): as rotas continuam com os
 * papéis e as redações de hoje. Quando o proprietário aprovar um item, o controlador correspondente passa a chamar o
 * contrato daqui — mesmo padrão de `financial-redaction.ts` (§37), que esta proposta reutiliza (`redactAmounts`).
 *
 * Classes de dado:
 * - FINANCEIRO: valores, cobranças, recebimentos, razão, existência/estado de cobrança. Regra EM VIGOR (§34): ADMIN/MANAGER.
 * - COMERCIAL: preços e valores de venda (O.S., orçamento, pedido). Recomendado: ADMIN/MANAGER/STAFF (quem vende/edita).
 * - OPERACIONAL: agenda, execução, prazos, responsáveis, evidências. Em vigor: ADMIN/MANAGER/STAFF/VIEWER; CONTRACTOR só o
 *   próprio trabalho atribuído.
 * - ADMINISTRATIVO: pessoas (risco, exceções, ações corretivas), assinatura/plano, usuários. Recomendado: leitura
 *   ADMIN/MANAGER, escrita ADMIN; estado do plano e limites para todos (a interface depende deles para liberar funções).
 */
import { FINANCE_READER_ROLES } from './finance-roles'
import { redactAmounts } from './financial-redaction'
import { FINANCIAL_NOTIFICATION_TYPES } from '../notifications/notifications.service'

/** Interruptor documental: as regras abaixo só valem depois de aprovação explícita do proprietário. */
export const ACCESS_PROPOSALS_ACTIVE = false

export const CANONICAL_ROLES = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'] as const
export type CanonicalRole = (typeof CANONICAL_ROLES)[number]
export type DataClass = 'FINANCIAL' | 'COMMERCIAL' | 'OPERATIONAL' | 'ADMINISTRATIVE'

/** Quem lê cada classe na regra recomendada (FINANCIAL é a regra já em vigor, a mesma de `FINANCE_READER_ROLES`). */
export const DATA_CLASS_READERS: Record<DataClass, readonly CanonicalRole[]> = {
  FINANCIAL: CANONICAL_ROLES.filter((r) => FINANCE_READER_ROLES.has(r)),
  COMMERCIAL: ['ADMIN', 'MANAGER', 'STAFF'],
  OPERATIONAL: ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'],
  ADMINISTRATIVE: ['ADMIN', 'MANAGER'],
}
export const canRead = (dataClass: DataClass, role: string | null | undefined) =>
  !!role && (DATA_CLASS_READERS[dataClass] as readonly string[]).includes(role)

type Route = `${'GET' | 'POST'} /${string}`
export type AccessItem = {
  id: 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6'
  dataClass: DataClass
  subject: string
  /** Rotas da API afetadas, como aparecem no inventário de permissões (402 rotas). */
  routes: Route[]
  /** Papéis que recebem o dado HOJE (medido nos testes). */
  today: readonly string[]
  /** Papéis que receberiam o dado na regra recomendada. */
  recommended: readonly CanonicalRole[]
  alternatives: string[]
  uiImpact: string
}

const ALL = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'] as const

export const ACCESS_MATRIX: readonly AccessItem[] = [
  {
    id: 'P1', dataClass: 'FINANCIAL', subject: 'Contagens e estados de cobranças (vencidas, pendentes, pagas; estado da cobrança da O.S.)',
    routes: ['GET /customers/operational-summary', 'GET /customers/operational-summary/page', 'GET /risk/customers/:customerId', 'GET /service-orders', 'GET /service-orders/:id'],
    today: ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'],
    recommended: ['ADMIN', 'MANAGER'],
    alternatives: ['Manter visível (status quo; diverge do painel, que já zera contagens)', 'Calcular um score só operacional para STAFF/VIEWER (muda prioridades da equipe)'],
    uiImpact: 'STAFF/VIEWER deixam de ver "cobranças vencidas", "Cobrar cliente" e o estado da cobrança na O.S.; score, estado e prioridade agregados continuam (não revelam valores nem contagens).',
  },
  {
    id: 'P2', dataClass: 'COMMERCIAL', subject: 'Preços em ordens de serviço e orçamentos (`amountCents`, itens)',
    routes: ['GET /service-orders', 'GET /service-orders/:id', 'GET /service-quotes', 'GET /service-quotes/:id', 'GET /service-orders/:id/quote-origin'],
    today: ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'],
    recommended: ['ADMIN', 'MANAGER', 'STAFF'],
    alternatives: ['Manter para VIEWER (consulta)', 'Restringir também STAFF (impede a equipe de orçar)'],
    uiImpact: 'VIEWER vê O.S. e orçamentos sem preço. CONTRACTOR já recebe só título, estado, prioridade e data das O.S. atribuídas.',
  },
  {
    id: 'P3', dataClass: 'OPERATIONAL', subject: 'Linha do tempo da empresa, do cliente, da O.S. e da pessoa',
    routes: ['GET /timeline', 'GET /timeline/customers/:customerId', 'GET /timeline/service-orders/:serviceOrderId', 'GET /persons/:id/timeline'],
    today: ALL,
    recommended: ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'],
    alternatives: ['CONTRACTOR lê só a linha do tempo das O.S. atribuídas a ele (exige filtro por atribuição)'],
    uiImpact: 'Nenhum na interface atual (CONTRACTOR não tem tela de linha do tempo); fecha leitura direta pela API.',
  },
  {
    id: 'P4', dataClass: 'ADMINISTRATIVE', subject: 'Risco, exceções e ações corretivas de pessoas',
    routes: ['GET /risk/people/:personId', 'GET /people/:id/overview', 'GET /persons/:id/risk-history', 'GET /exceptions/person/:personId', 'GET /corrective-actions/person/:personId'],
    today: ALL,
    recommended: ['ADMIN', 'MANAGER'],
    alternatives: ['ADMIN/MANAGER + a própria pessoa (exige vincular usuário à pessoa no guard)', 'Só ADMIN (como `/people`)'],
    uiImpact: 'Telas de pessoas já são ADMIN (`/people`) e a explicação de risco ADMIN/MANAGER (`/risk/explain/person`); alinha as rotas soltas.',
  },
  {
    id: 'P5', dataClass: 'ADMINISTRATIVE', subject: 'Assinatura e plano (detalhe com referências do provedor de pagamento)',
    routes: ['GET /billing/subscription', 'GET /subscriptions/organization'],
    today: ALL,
    recommended: ['ADMIN', 'MANAGER'],
    alternatives: ['Só ADMIN (mesmo papel que contrata e cancela)'],
    uiImpact: 'Nenhum: o app usa `/billing/status`, `/billing/limits` e `/billing/availability`, que continuam para todos (liberação de funções).',
  },
  {
    id: 'P6', dataClass: 'FINANCIAL', subject: 'Notificações financeiras já entregues a quem perdeu o acesso ao Financeiro',
    routes: ['GET /notifications', 'GET /notifications/unread-count', 'GET /notifications/stream'],
    today: ALL,
    recommended: ['ADMIN', 'MANAGER'],
    alternatives: ['Apagar as notificações no rebaixamento (perde histórico; não recomendado)'],
    uiImpact: 'Após o rebaixamento, a central deixa de mostrar relatórios e alertas financeiros antigos; nada é apagado e o acesso volta se o papel voltar.',
  },
]

// ── P1: contagens e estados de cobrança ──────────────────────────────────────────────────────────────────────────────

/** Fatores do risco do cliente que derivam de cobranças/pagamentos (`risk/customer-risk-policy.ts`). */
export const FINANCIAL_RISK_CODES: ReadonlySet<string> = new Set([
  'OVERDUE_CHARGES', 'HIGH_OVERDUE_AMOUNT', 'PENDING_CHARGES_WITHOUT_PAYMENT', 'RECENT_PAYMENTS_RECEIVED', 'COMPLETED_SERVICE_ORDERS_WITHOUT_CHARGE',
])
/** Entradas de `factors` com contagens/valores financeiros. */
export const FINANCIAL_FACTOR_KEYS = ['overdueCharges', 'overdueAmountCents', 'pendingChargesWithoutPayment', 'recentPaymentsReceived', 'completedServiceOrdersWithoutCharge'] as const
export const RESTRICTED_LABEL = 'Fatores restritos ao Financeiro'

type Breakdown = { code: string; label: string }
type CustomerRiskView = {
  contributors?: string[]; breakdown?: Breakdown[]; factors?: Record<string, unknown>; explanation?: string[]
  riskSignal?: string | null; interventionReason?: string | null; recommendedActionLabel?: string | null; recommendedActionTarget?: string | null
}

/** Risco do cliente (resumo ou `/risk/customers`) sem fatores financeiros; score, estado e prioridade agregados ficam. */
export function redactChargeSignals<T extends CustomerRiskView>(item: T): T {
  const out: any = redactAmounts(item)
  const financial = (item.breakdown ?? []).filter((b) => FINANCIAL_RISK_CODES.has(b.code))
  const labels = financial.map((b) => b.label)
  if (out.contributors) out.contributors = out.contributors.filter((c: string) => !FINANCIAL_RISK_CODES.has(c))
  if (out.breakdown) out.breakdown = out.breakdown.filter((b: Breakdown) => !FINANCIAL_RISK_CODES.has(b.code))
  if (out.factors) for (const key of FINANCIAL_FACTOR_KEYS) if (key in out.factors) out.factors[key] = null
  if (out.explanation) out.explanation = out.explanation.filter((line: string) => !labels.some((l) => line.startsWith(`${l}:`)))
  if (financial.length) {
    const first = out.breakdown?.[0]
    if ('riskSignal' in out && labels.includes(item.riskSignal ?? '')) out.riskSignal = first?.label ?? RESTRICTED_LABEL
    if ('interventionReason' in out && financial.some((b: any) => b.description === item.interventionReason)) out.interventionReason = first?.description ?? RESTRICTED_LABEL
  }
  if (out.recommendedActionTarget === 'FINANCES') Object.assign(out, { recommendedActionTarget: null, recommendedActionLabel: null })
  return out
}

type OrderView = { financialSummary?: Record<string, unknown> | null; operationalDecision?: Record<string, any> | null }

/** O.S. sem estado/data/identificador da cobrança; só `hasCharge` (a O.S. já foi faturada) continua. */
export function redactServiceOrderChargeState<T extends OrderView>(order: T): T {
  const out: any = redactAmounts(order)
  if (out.financialSummary) out.financialSummary = { hasCharge: !!out.financialSummary.hasCharge, chargeId: null, chargeStatus: null, chargeAmountCents: null, chargeDueDate: null, paidAt: null }
  const d = out.operationalDecision
  if (d) {
    d.chargeOverdue = null
    if (d.riskLabel === 'Cobrança vencida vinculada') d.riskLabel = RESTRICTED_LABEL
    if (d.nextAction?.reason === 'Cobrança vencida vinculada') d.nextAction = { type: 'select', label: 'Abrir detalhe', reason: RESTRICTED_LABEL }
  }
  return out
}

/** Filtros da lista de O.S. que revelam estado de cobrança (implementação P1 deve ignorá-los para quem não lê o Financeiro). */
export const CHARGE_STATE_FILTERS = { operationalFilter: ['without_charge'], priorityFilter: ['P0'] } as const

// ── P2: preços comerciais ────────────────────────────────────────────────────────────────────────────────────────────

/** O.S./orçamento para quem não lê dado comercial: todo `*Cents` vira `null` (mesma função da redação financeira). */
export const redactCommercialPrices = <T>(value: T, role: string | null | undefined): T =>
  canRead('COMMERCIAL', role) ? value : { ...(redactAmounts(value) as any), commercialDataRestricted: true }

// ── P3–P5: papéis por rota ───────────────────────────────────────────────────────────────────────────────────────────

/** Papéis recomendados por rota (para `@Roles(...)` quando aprovado). */
export const recommendedRoles = (route: Route): readonly CanonicalRole[] | undefined =>
  ACCESS_MATRIX.find((item) => item.dataClass !== 'FINANCIAL' && item.id !== 'P2' && item.routes.includes(route))?.recommended

// ── P6: notificações financeiras após rebaixamento ───────────────────────────────────────────────────────────────────

/**
 * Filtro de leitura (lista, contador e stream) pelo papel ATUAL: notificações financeiras deixam de aparecer para quem não
 * lê o Financeiro. Nada é apagado; se o papel voltar, voltam.
 */
export const notificationVisibilityWhere = (role: string | null | undefined) =>
  canRead('FINANCIAL', role) ? {} : { type: { notIn: [...FINANCIAL_NOTIFICATION_TYPES] } }
