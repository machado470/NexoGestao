import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { DEMO_BOOTSTRAP_SCOPE } from '../demo/demo-inventory'
import { PrismaService } from '../prisma/prisma.service'
import { classifyTimelineEvent, type TimelineClass } from '../timeline/timeline-retention'

/**
 * Relatório de retenção SOMENTE LEITURA, por empresa (docs/product/PROPOSTA_RETENCAO_DADOS.md, reconciliada com a
 * seção 17 do Plano Mestre). Conta cada categoria e o que seria elegível pela regra proposta. Não apaga, não
 * anonimiza e não agenda nada: nenhum prazo daqui é política aprovada.
 *
 * TL-02:
 * - cada registro entra em uma única categoria, então os totais podem ser somados;
 * - o evento da Timeline é classificado pela finalidade; o que não tem classe conhecida nunca é elegível;
 * - as leituras são uma por vez, em uma transação que o próprio banco impede de gravar, com tempo máximo e a mesma
 *   fotografia dos dados para todas as contagens.
 */
type Action = 'MANTER' | 'APAGAR' | 'ANONIMIZAR' | 'AGREGAR'
const DAY = 86_400_000
const STATEMENT_TIMEOUT_MS = 20_000
const REPORT_TIMEOUT_MS = 60_000

/** Janelas por plano: hipótese comercial do Plano Mestre §17.3, usada só para simular. */
export const PLAN_WINDOW_HYPOTHESIS = [
  { plan: 'Free', days: 7 },
  { plan: 'Starter', days: 30 },
  { plan: 'Pro', days: 90 },
  { plan: 'Business', days: 365 },
] as const

export type RetentionCategory = {
  key: string
  label: string
  group: 'Financeiro e fiscal' | 'Clientes e operação' | 'Histórico e auditoria' | 'Comunicação' | 'Registros técnicos'
  total: number
  /** `null`: a categoria não vence por idade. */
  eligible: number | null
  rule: string
  action: Action
  note?: string
}
type Counts = { total: number; old: number }
type TimelineRow = Counts & { action: string; eventType: string | null; linked: boolean; d7: number; d30: number; d90: number; d365: number }

const count = Prisma.sql`COUNT(*)::float8`
const countIf = (condition: Prisma.Sql) => Prisma.sql`COUNT(*) FILTER (WHERE ${condition})::float8`

@Injectable()
export class RetentionReportService {
  /** Vários cliques em "Atualizar" esperam a mesma leitura. */
  private readonly running = new Map<string, Promise<Awaited<ReturnType<RetentionReportService['compute']>>>>()

  constructor(private readonly prisma: PrismaService) {}

  report(orgId: string, now = new Date()) {
    const current = this.running.get(orgId)
    if (current) return current
    const next = this.compute(orgId, now).finally(() => this.running.delete(orgId))
    this.running.set(orgId, next)
    return next
  }

  private compute(orgId: string, now: Date) {
    return this.prisma.$transaction((tx) => this.read(tx, orgId, now), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: REPORT_TIMEOUT_MS,
      maxWait: 10_000,
    })
  }

  private async read(tx: Prisma.TransactionClient, orgId: string, now: Date) {
    // Vale só para esta transação: a partir daqui o PostgreSQL recusa qualquer gravação.
    await tx.$queryRaw`SELECT set_config('transaction_read_only', 'on', true), set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`

    const days = (n: number) => Prisma.sql`${new Date(now.getTime() - n * DAY).toISOString()}::timestamp`
    const shift = (monthsBack: number) => { const d = new Date(now); d.setUTCMonth(d.getUTCMonth() - monthsBack); return Prisma.sql`${d.toISOString()}::timestamp` }
    /** Uma passada na tabela: total e quantos atendem à regra. */
    const counts = async (from: Prisma.Sql, old: Prisma.Sql) =>
      (await tx.$queryRaw<Counts[]>(Prisma.sql`SELECT ${count} AS total, ${countIf(old)} AS old FROM ${from}`))[0]
    const only = async (from: Prisma.Sql) => (await tx.$queryRaw<Array<{ total: number }>>(Prisma.sql`SELECT ${count} AS total FROM ${from}`))[0].total

    let finance = 0
    for (const table of ['Charge', 'Payment', 'FinancialReceiptEntry', 'TreasuryMovement']) {
      finance += await only(Prisma.sql`${Prisma.raw(`"${table}"`)} WHERE "orgId" = ${orgId}`)
    }
    const customers = await counts(
      Prisma.sql`"Customer" c WHERE c."orgId" = ${orgId}`,
      Prisma.sql`NOT c."active" AND c."updatedAt" < ${shift(60)}
        AND NOT EXISTS (SELECT 1 FROM "Charge" x WHERE x."customerId" = c.id AND x."status" IN ('PENDING', 'OVERDUE'))
        AND NOT EXISTS (SELECT 1 FROM "ServiceOrder" s WHERE s."customerId" = c.id AND s."status" NOT IN ('DONE', 'CANCELED'))`,
    )
    const operation = await only(Prisma.sql`"ServiceOrder" WHERE "orgId" = ${orgId}`) + await only(Prisma.sql`"Appointment" WHERE "orgId" = ${orgId}`)

    // O tipo só é lido do JSON nos eventos do executor.
    const timeline = await tx.$queryRaw<TimelineRow[]>(Prisma.sql`
      SELECT "action", CASE WHEN "action" = 'EXECUTION_EVENT' THEN "metadata"->>'eventType' END AS "eventType",
        "chargeId" IS NOT NULL AS linked, ${count} AS total, ${countIf(Prisma.sql`"createdAt" < ${shift(24)}`)} AS old,
        ${countIf(Prisma.sql`"createdAt" < ${days(7)}`)} AS d7, ${countIf(Prisma.sql`"createdAt" < ${days(30)}`)} AS d30,
        ${countIf(Prisma.sql`"createdAt" < ${days(90)}`)} AS d90, ${countIf(Prisma.sql`"createdAt" < ${days(365)}`)} AS d365
      FROM "TimelineEvent" WHERE "orgId" = ${orgId} GROUP BY 1, 2, 3`)
    const byClass = (wanted: TimelineClass | null) => {
      const rows = timeline.filter((row) => classifyTimelineEvent(row.action, row.eventType, row.linked) === wanted)
      const sum = (key: 'total' | 'old' | 'd7' | 'd30' | 'd90' | 'd365') => rows.reduce((acc, row) => acc + row[key], 0)
      return { total: sum('total'), old: sum('old'), d7: sum('d7'), d30: sum('d30'), d90: sum('d90'), d365: sum('d365'), names: rows.map((row) => row.eventType ?? row.action) }
    }
    const operational = byClass('OPERACIONAL')
    const technical = byClass('TECNICO')
    const evidence = byClass('EVIDENCIA')
    const state = byClass('ESTADO')
    const unknown = byClass(null)

    const audit = await counts(
      Prisma.sql`"AuditEvent" a LEFT JOIN "Person" p ON p.id = a."actorPersonId" AND p."orgId" = a."orgId" WHERE a."orgId" = ${orgId}`,
      Prisma.sql`a."createdAt" < ${shift(60)} AND NOT p."active" AND p."offboardedAt" < ${shift(60)}`,
    )
    const notifications = await only(Prisma.sql`"Notification" WHERE "orgId" = ${orgId}`)
    const recipients = await counts(
      Prisma.sql`"NotificationRecipient" r JOIN "Notification" n ON n.id = r."notificationId" WHERE n."orgId" = ${orgId}`,
      Prisma.sql`r."readAt" < ${days(180)} OR (r."readAt" IS NULL AND r."createdAt" < ${days(365)})`,
    )
    const messages = await counts(
      Prisma.sql`"WhatsAppMessage" WHERE "orgId" = ${orgId}`,
      Prisma.sql`"createdAt" < ${shift(24)} AND "status" NOT IN ('QUEUED', 'SENDING', 'UNCERTAIN')`,
    )
    const received = await counts(
      Prisma.sql`"WhatsAppWebhookEvent" WHERE "orgId" = ${orgId}`,
      Prisma.sql`("status" = 'PROCESSED' AND COALESCE("processedAt", "createdAt") < ${days(30)}) OR ("status" = 'FAILED' AND "createdAt" < ${days(90)})`,
    )
    const outbox = await counts(
      Prisma.sql`"OperationalOutboxEvent" WHERE "orgId" = ${orgId}`,
      Prisma.sql`("status" = 'PROCESSED' AND "processedAt" < ${days(30)}) OR ("status" = 'FAILED' AND "updatedAt" < ${days(180)})`,
    )
    const deliveries = await counts(
      Prisma.sql`"WebhookDelivery" d JOIN "WebhookEndpoint" e ON e.id = d."endpointId" WHERE e."orgId" = ${orgId}`,
      Prisma.sql`d."status" IN ('SUCCESS', 'FAILED') AND COALESCE(d."lastAttemptAt", d."createdAt") < ${days(90)}`,
    )
    const idempotency = await counts(
      Prisma.sql`"IdempotencyRecord" WHERE "orgId" = ${orgId}`,
      Prisma.sql`"updatedAt" < ${days(30)} AND "status" <> 'PROCESSING' AND "scope" <> ${DEMO_BOOTSTRAP_SCOPE}`,
    )
    const repetitions = await counts(Prisma.sql`"ExecutionDiagnostic" WHERE "orgId" = ${orgId}`, Prisma.sql`"lastAt" < ${days(7)}`)
    const usage = await counts(Prisma.sql`"UsageMetric" WHERE "orgId" = ${orgId}`, Prisma.sql`"createdAt" < ${shift(13)}`)
    const sessions = await counts(Prisma.sql`"UserSession" WHERE "orgId" = ${orgId}`, Prisma.sql`"revokedAt" < ${days(90)} OR "expiresAt" < ${days(90)}`)

    const history = 'Histórico e auditoria' as const
    const tech = 'Registros técnicos' as const
    const categories: RetentionCategory[] = [
      { key: 'finance', group: 'Financeiro e fiscal', label: 'Cobranças, pagamentos, recebimentos e tesouraria', total: finance, eligible: null, rule: '5 anos completos após o exercício (prazo legal a confirmar)', action: 'MANTER', note: 'Nunca apagado por idade; tesouraria e razão recusam alteração no banco.' },
      { key: 'customers', group: 'Clientes e operação', label: 'Clientes', total: customers.total, eligible: customers.old, rule: 'Inativo e sem alteração há 5 anos, sem cobrança nem O.S. em aberto', action: 'ANONIMIZAR', note: 'Some o dado pessoal; o cadastro fica para os vínculos.' },
      { key: 'operation', group: 'Clientes e operação', label: 'O.S. e agendamentos', total: operation, eligible: null, rule: '5 anos', action: 'MANTER' },
      { key: 'timeline', group: history, label: 'Histórico operacional (detalhe)', total: operational.total, eligible: operational.old, rule: 'Mais de 24 meses', action: 'AGREGAR', note: 'Só eventos de telas de histórico; o registro de negócio não muda.' },
      { key: 'timeline-evidence', group: history, label: 'Eventos de dinheiro, segurança, pessoas e governança', total: evidence.total, eligible: null, rule: 'Seguem o financeiro e a auditoria', action: 'MANTER' },
      { key: 'timeline-state', group: history, label: 'Eventos que o sistema ainda consulta', total: state.total, eligible: null, rule: 'Estado atual, limites, franquia e proteção contra repetição', action: 'MANTER', note: 'Só poderão vencer depois que a informação tiver tabela própria.' },
      { key: 'timeline-unclassified', group: history, label: 'Eventos sem classificação', total: unknown.total, eligible: null, rule: 'Guardados até serem classificados', action: 'MANTER', ...(unknown.names.length ? { note: `Tipos: ${[...new Set(unknown.names)].sort().slice(0, 10).join(', ')}.` } : {}) },
      { key: 'execution-blocked', group: tech, label: 'Bloqueios e falhas do executor', total: technical.total, eligible: technical.d90, rule: 'Mais de 90 dias', action: 'APAGAR', note: 'Execuções realizadas não entram: contam na franquia do plano.' },
      { key: 'audit', group: history, label: 'Auditoria', total: audit.total, eligible: audit.old, rule: 'Mais de 5 anos, de autor desligado há mais de 5 anos', action: 'ANONIMIZAR', note: 'O registro fica; some a identificação do autor.' },
      { key: 'notifications', group: 'Comunicação', label: 'Notificações, por destinatário', total: recipients.total, eligible: recipients.old, rule: 'Lidas há mais de 180 dias; não lidas criadas há mais de 365 dias', action: 'APAGAR', note: `São ${notifications.toLocaleString('pt-BR')} notificações; cada uma pode ter vários destinatários.` },
      { key: 'whatsapp-messages', group: 'Comunicação', label: 'Mensagens do WhatsApp', total: messages.total, eligible: messages.old, rule: 'Mais de 24 meses, com envio encerrado', action: 'ANONIMIZAR', note: 'O texto some; contagem e situação ficam.' },
      { key: 'whatsapp-events', group: tech, label: 'Eventos recebidos do WhatsApp (conteúdo bruto)', total: received.total, eligible: received.old, rule: 'Processados há mais de 30 dias; com falha há mais de 90 dias', action: 'APAGAR' },
      { key: 'outbox', group: tech, label: 'Fila de saída', total: outbox.total, eligible: outbox.old, rule: 'Processados há mais de 30 dias; falha definitiva há mais de 180 dias', action: 'APAGAR' },
      { key: 'webhook-deliveries', group: tech, label: 'Entregas de webhook', total: deliveries.total, eligible: deliveries.old, rule: 'Encerradas há mais de 90 dias', action: 'APAGAR', note: 'Entregas pendentes nunca entram.' },
      { key: 'idempotency', group: tech, label: 'Registros de repetição segura (idempotência)', total: idempotency.total, eligible: idempotency.old, rule: 'Concluídos há mais de 30 dias', action: 'APAGAR', note: 'Não entram os que estão em andamento nem o da demonstração, que é permanente.' },
      { key: 'execution-repetitions', group: tech, label: 'Contadores de repetição do executor', total: repetitions.total, eligible: repetitions.old, rule: 'Sem ocorrência há mais de 7 dias', action: 'APAGAR', note: 'O executor já descarta sozinho: é só o estado da repetição, sem histórico.' },
      { key: 'usage', group: tech, label: 'Métricas de uso (detalhe)', total: usage.total, eligible: usage.old, rule: 'Mais de 13 meses', action: 'AGREGAR' },
      { key: 'sessions', group: tech, label: 'Sessões de acesso', total: sessions.total, eligible: sessions.old, rule: 'Encerradas ou vencidas há mais de 90 dias', action: 'APAGAR' },
    ]
    return {
      evaluatedAt: now.toISOString(),
      readOnly: true as const,
      status: 'PROPOSTA' as const,
      notice: 'Relatório somente leitura. Nenhum dado é apagado ou anonimizado; as regras são propostas até a decisão.',
      totals: { records: categories.reduce((sum, c) => sum + c.total, 0), eligible: categories.reduce((sum, c) => sum + (c.eligible ?? 0), 0) },
      categories,
      planWindows: PLAN_WINDOW_HYPOTHESIS.map(({ plan, days: window }) => ({ plan, days: window, outside: operational[`d${window}`] })),
    }
  }
}
