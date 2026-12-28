import { Prisma } from '@prisma/client'
import { FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT } from '../finance/financial-report-events'
import { OPERACIONAL, TECNICO_EVENT_TYPES } from '../timeline/timeline-retention'

/**
 * TL-07 — o que pode vencer por idade, em um lugar só: o relatório conta e a manutenção apaga pela mesma condição.
 * Os prazos são PROPOSTAS. Categoria que não está aqui (dinheiro, evidências, estado, auditoria, mensagens, clientes,
 * métricas) não tem descarte: a manutenção recusa.
 */
const DAY = 86_400_000

/** Guardam a resposta de uma criação feita na tela. Os de dinheiro, mensagens e demonstração nunca vencem. */
export const EXPIRING_IDEMPOTENCY_SCOPES = ['customers.create', 'appointments.create', 'service_orders.create', 'service_orders.mark_done']

/** A chave destes eventos impede reenviar um relatório mensal ou um alerta já feito, e a tela de execuções os lê. */
const PERMANENT_OUTBOX_EVENTS = [FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT]

export type RetentionRule = {
  /** Prazo proposto e o menor que a manutenção aceita, em dias. */
  days: number
  minDays: number
  /** Só pode ser descartado o que estiver em um arquivo histórico verificado. */
  requiresArchive?: true
  /** Tabela e vínculos, sempre com apelido `t` e já limitados à empresa. */
  from: (orgId: string) => Prisma.Sql
  /** Tabela sozinha, para travar e apagar. */
  table: Prisma.Sql
  expired: (now: Date, days: number) => Prisma.Sql
}

export const daysAgo = (now: Date, days: number) => Prisma.sql`${new Date(now.getTime() - days * DAY).toISOString()}::timestamp`

export const RETENTION_RULES = {
  timeline: {
    days: 730, minDays: 7, requiresArchive: true, table: Prisma.sql`"TimelineEvent"`,
    from: (orgId) => Prisma.sql`"TimelineEvent" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."chargeId" IS NULL AND t."action" IN (${Prisma.join(OPERACIONAL)}) AND t."createdAt" < ${daysAgo(now, days)}`,
  },
  'execution-blocked': {
    days: 90, minDays: 30, table: Prisma.sql`"TimelineEvent"`,
    from: (orgId) => Prisma.sql`"TimelineEvent" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."createdAt" < ${daysAgo(now, days)} AND (t."action" = 'EXECUTION_BLOCKED'
      OR (t."action" = 'EXECUTION_EVENT' AND t."metadata"->>'eventType' IN (${Prisma.join(TECNICO_EVENT_TYPES)})))`,
  },
  // Só o aviso de cada pessoa: a notificação fica, porque a chave dela impede avisar de novo.
  notifications: {
    days: 180, minDays: 30, table: Prisma.sql`"NotificationRecipient"`,
    from: (orgId) => Prisma.sql`"NotificationRecipient" t JOIN "Notification" n ON n.id = t."notificationId" WHERE n."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`(t."readAt" < ${daysAgo(now, days)} OR (t."readAt" IS NULL AND t."createdAt" < ${daysAgo(now, Math.max(days, 365))}))`,
  },
  'whatsapp-events': {
    days: 30, minDays: 30, table: Prisma.sql`"WhatsAppWebhookEvent"`,
    from: (orgId) => Prisma.sql`"WhatsAppWebhookEvent" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`((t."status" = 'PROCESSED' AND COALESCE(t."processedAt", t."createdAt") < ${daysAgo(now, days)})
      OR (t."status" = 'FAILED' AND t."createdAt" < ${daysAgo(now, Math.max(days, 90))}))`,
  },
  outbox: {
    days: 30, minDays: 30, table: Prisma.sql`"OperationalOutboxEvent"`,
    from: (orgId) => Prisma.sql`"OperationalOutboxEvent" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."eventType" NOT IN (${Prisma.join(PERMANENT_OUTBOX_EVENTS)})
      AND ((t."status" = 'PROCESSED' AND t."processedAt" < ${daysAgo(now, days)}) OR (t."status" = 'FAILED' AND t."updatedAt" < ${daysAgo(now, Math.max(days, 180))}))`,
  },
  // Enquanto o evento de origem puder ser repetido, a entrega é a prova de que o cliente já o recebeu.
  'webhook-deliveries': {
    days: 90, minDays: 30, table: Prisma.sql`"WebhookDelivery"`,
    from: (orgId) => Prisma.sql`"WebhookDelivery" t JOIN "WebhookEndpoint" e ON e.id = t."endpointId" WHERE e."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."status" IN ('SUCCESS', 'FAILED') AND COALESCE(t."lastAttemptAt", t."createdAt") < ${daysAgo(now, days)}
      AND NOT EXISTS (SELECT 1 FROM "OperationalOutboxEvent" o WHERE o."orgId" = e."orgId" AND o."status" <> 'PROCESSED'
        AND t."idempotencyKey" LIKE 'outbox:' || o.id::text || ':%')`,
  },
  idempotency: {
    days: 30, minDays: 30, table: Prisma.sql`"IdempotencyRecord"`,
    from: (orgId) => Prisma.sql`"IdempotencyRecord" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."updatedAt" < ${daysAgo(now, days)} AND t."status" <> 'PROCESSING' AND t."scope" IN (${Prisma.join(EXPIRING_IDEMPOTENCY_SCOPES)})`,
  },
  // Pelo vencimento, nunca pela revogação: apagar a revogação de um acesso ainda no prazo poderia reabri-lo.
  sessions: {
    days: 90, minDays: 30, table: Prisma.sql`"UserSession"`,
    from: (orgId) => Prisma.sql`"UserSession" t WHERE t."orgId" = ${orgId}`,
    expired: (now, days) => Prisma.sql`t."expiresAt" < ${daysAgo(now, days)}`,
  },
} satisfies Record<string, RetentionRule>

export type RetentionCategoryKey = keyof typeof RETENTION_RULES

export function retentionRule(category: string): RetentionRule {
  if (!Object.prototype.hasOwnProperty.call(RETENTION_RULES, category)) {
    throw new Error(`A categoria "${category}" não vence por idade. Permitidas: ${Object.keys(RETENTION_RULES).join(', ')}.`)
  }
  return RETENTION_RULES[category as RetentionCategoryKey]
}
