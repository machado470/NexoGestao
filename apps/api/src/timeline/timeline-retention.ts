/**
 * TL-01/TL-02 — finalidade de cada evento da Timeline, usada pelo relatório de retenção.
 * A matriz completa está em docs/product/MATRIZ_TIMELINE_AUDITORIA.md.
 *
 * Só `OPERACIONAL` e `TECNICO` podem ser elegíveis por idade. Evento desconhecido não tem classe e nunca é elegível:
 * criar um evento novo sem classificá-lo aqui o mantém guardado, em vez de deixá-lo vencer por engano.
 */
export type TimelineClass = 'OPERACIONAL' | 'TECNICO' | 'EVIDENCIA' | 'ESTADO'

/** Histórico de telas; o registro de negócio continua na própria tabela. */
export const OPERACIONAL = [
  'CUSTOMER_CREATED', 'CUSTOMER_UPDATED',
  'APPOINTMENT_CREATED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_UPDATED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_CANCELED', 'APPOINTMENT_COMPLETED',
  'SERVICE_ORDER_CREATED', 'SERVICE_ORDER_ASSIGNED', 'SERVICE_ORDER_STARTED', 'SERVICE_ORDER_CANCELED',
  'EXECUTION_STARTED', 'QUOTE_UPDATED',
  'ASSIGNMENT_CREATED', 'ASSIGNMENT_STARTED', 'ASSIGNMENT_COMPLETED', 'ASSIGNMENT_PROGRESS_REBUILT', 'TRACK_ITEM_COMPLETED',
]

/** Dinheiro, aceite, segurança, pessoas e governança: prova de quem fez o quê. */
const EVIDENCIA = [
  // Traz aceite, garantia, retorno e evidências da O.S. no detalhe.
  'SERVICE_ORDER_UPDATED', 'CUSTOMER_MERGED',
  'PERSON_CREATED', 'PERSON_REACTIVATED', 'PERSON_DEACTIVATED', 'PERSON_WORK_SCHEDULE_UPDATED', 'PERSON_EXCEPTION_CREATED',
  'RESPONSIBILITIES_TRANSFERRED', 'RESPONSIBILITY_TRANSFERRED',
  'CORRECTIVE_ACTION_CREATED', 'CORRECTIVE_ACTION_RESOLVED',
  'GOVERNANCE_RUN_STARTED', 'GOVERNANCE_RUN_COMPLETED', 'GOVERNANCE_ACTION_EXECUTED',
  'OPERATIONAL_ACCESS_BLOCKED', 'OPERATIONAL_ACTION_REQUESTED', 'OPERATIONAL_ACTION_EXECUTED', 'OPERATIONAL_ACTION_FAILED',
  'OPERATIONAL_ACTION_CANCELED', 'OPERATIONAL_ACTION_RECOVERED',
]
const FINANCEIRO = /^(CHARGE|CHARGES|PAYMENT|PAY_CHARGE|CREATE_CHARGE|COLLECTION|EXPENSE|RECEIPT|TREASURY|FINANCE|FINANCIAL|LEDGER)_|^SERVICE_ORDER_CHARGE_CREATED$/

/** O sistema lê o evento para decidir algo hoje: estado atual, "já fiz isso?", limite ou configuração. */
const ESTADO = [
  'OPERATIONAL_STATE_CHANGED', 'OPERATIONAL_STATE_ENFORCED', 'OPERATIONAL_WARNING_RAISED',
  'RISK_UPDATED', 'RISK_SNAPSHOT_CREATED', 'CUSTOMER_OPERATIONAL_RISK_UPDATED', 'RISK_REVIEW_ESCALATED',
  'OPERATIONAL_ALERT', 'OPERATIONAL_ATTENTION_MARKED', 'EXECUTION_CONFIG_CHANGED',
  // O diagnóstico aponta erro quando falta a conclusão da O.S.
  'SERVICE_ORDER_COMPLETED', 'SERVICE_ORDER_DONE', 'EXECUTION_DONE', 'EXECUTION_COMPLETED',
]
/** "Já registrei esta mensagem?" é consultado sem limite de tempo. */
const MENSAGENS = /^(MESSAGE|WHATSAPP)_|_SENT$|^whatsapp\./

const KNOWN = new Map<string, TimelineClass>([
  ...OPERACIONAL.map((a) => [a, 'OPERACIONAL'] as const),
  ...EVIDENCIA.map((a) => [a, 'EVIDENCIA'] as const),
  ...ESTADO.map((a) => [a, 'ESTADO'] as const),
])

/** O executor grava tudo como `EXECUTION_EVENT`; a diferença está em `metadata.eventType`. */
const EXECUTION_EVENTS: Record<string, TimelineClass> = {
  // Contadas na franquia mensal de automações e na proteção contra executar duas vezes.
  EXECUTION_STARTED: 'ESTADO',
  EXECUTION_EXECUTED: 'ESTADO',
  // Tentativa negada por permissão: segurança, não ruído.
  AUTH_BLOCKED_EXECUTION: 'EVIDENCIA',
  EXECUTION_BLOCKED: 'TECNICO',
  EXECUTION_FAILED: 'TECNICO',
}

/** Tipos do executor que podem vencer por idade (`action = EXECUTION_EVENT`). */
export const TECNICO_EVENT_TYPES = Object.keys(EXECUTION_EVENTS).filter((type) => EXECUTION_EVENTS[type] === 'TECNICO')

export function classifyTimelineEvent(action: string, eventType?: string | null, linkedToCharge = false): TimelineClass | null {
  if (action === 'EXECUTION_EVENT') return EXECUTION_EVENTS[eventType ?? ''] ?? null
  // Registros antigos usavam o tipo direto em `action`.
  if (action === 'EXECUTION_BLOCKED') return 'TECNICO'
  if (linkedToCharge || FINANCEIRO.test(action)) return 'EVIDENCIA'
  return KNOWN.get(action) ?? (MENSAGENS.test(action) ? 'ESTADO' : null)
}
