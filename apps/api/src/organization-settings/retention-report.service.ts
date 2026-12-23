import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

/**
 * F2 · Lote 12.1 — relatório de retenção SOMENTE LEITURA, por empresa (proposta em
 * docs/product/PROPOSTA_RETENCAO_DADOS.md). Conta o total de cada categoria e quantos registros seriam elegíveis
 * pela regra proposta. Não apaga, não anonimiza e não agenda nada: as regras são propostas até a decisão.
 *
 * Todas as contagens usam índices já existentes (`orgId` + data, ou `orgId` + situação + data). As categorias que
 * não têm `orgId` direto são filtradas pela relação (entregas de webhook pelo endereço, destinatários pela notificação).
 */
type Action = 'MANTER' | 'APAGAR' | 'ANONIMIZAR' | 'AGREGAR'
const DAY = 86_400_000

export type RetentionCategory = {
  key: string
  label: string
  group: 'Financeiro e fiscal' | 'Clientes e operação' | 'Histórico e auditoria' | 'Comunicação' | 'Registros técnicos'
  total: number
  eligible: number | null
  rule: string
  action: Action
  note?: string
}

@Injectable()
export class RetentionReportService {
  constructor(private readonly prisma: PrismaService) {}

  async report(orgId: string, now = new Date()) {
    const db = this.prisma as any
    const before = (days: number) => new Date(now.getTime() - days * DAY)
    const months = (n: number) => { const d = new Date(now); d.setMonth(d.getMonth() - n); return d }
    const years = (n: number) => { const d = new Date(now); d.setFullYear(d.getFullYear() - n); return d }

    const [
      charges, payments, ledger, treasury,
      customers, inactiveCustomers, orders, appointments,
      timeline, timelineOld, blocked, blockedOld, audit, auditOld,
      notifications, readOld, unreadOld,
      waMessages, waMessagesOld, waEvents, waEventsProcessedOld, waEventsFailedOld,
      outbox, outboxProcessedOld, outboxFailedOld,
      deliveries, deliveriesOld, idempotency, idempotencyOld, usage, usageOld,
      sessions, sessionsOld,
    ] = await Promise.all([
      db.charge.count({ where: { orgId } }),
      db.payment.count({ where: { orgId } }),
      db.financialReceiptEntry.count({ where: { orgId } }),
      db.treasuryMovement.count({ where: { orgId } }),
      db.customer.count({ where: { orgId } }),
      // Inativo há 5 anos e sem cobrança em aberto: candidato a anonimização (o registro fica para os vínculos).
      db.customer.count({ where: { orgId, active: false, updatedAt: { lt: years(5) }, charges: { none: { status: { in: ['PENDING', 'OVERDUE'] } } } } }),
      db.serviceOrder.count({ where: { orgId } }),
      db.appointment.count({ where: { orgId } }),
      db.timelineEvent.count({ where: { orgId } }),
      // Detalhe com mais de 24 meses que não é de dinheiro (eventos ligados a cobrança seguem o financeiro).
      db.timelineEvent.count({ where: { orgId, createdAt: { lt: months(24) }, chargeId: null } }),
      db.timelineEvent.count({ where: { orgId, action: 'EXECUTION_BLOCKED' } }),
      db.timelineEvent.count({ where: { orgId, action: 'EXECUTION_BLOCKED', createdAt: { lt: before(90) } } }),
      db.auditEvent.count({ where: { orgId } }),
      db.auditEvent.count({ where: { orgId, createdAt: { lt: years(5) } } }),
      db.notification.count({ where: { orgId } }),
      db.notificationRecipient.count({ where: { notification: { orgId }, readAt: { not: null }, createdAt: { lt: before(180) } } }),
      db.notificationRecipient.count({ where: { notification: { orgId }, readAt: null, createdAt: { lt: before(365) } } }),
      db.whatsAppMessage.count({ where: { orgId } }),
      db.whatsAppMessage.count({ where: { orgId, createdAt: { lt: months(24) } } }),
      db.whatsAppWebhookEvent.count({ where: { orgId } }),
      db.whatsAppWebhookEvent.count({ where: { orgId, status: 'PROCESSED', createdAt: { lt: before(30) } } }),
      db.whatsAppWebhookEvent.count({ where: { orgId, status: 'FAILED', createdAt: { lt: before(90) } } }),
      db.operationalOutboxEvent.count({ where: { orgId } }),
      db.operationalOutboxEvent.count({ where: { orgId, status: 'PROCESSED', createdAt: { lt: before(30) } } }),
      db.operationalOutboxEvent.count({ where: { orgId, status: 'FAILED', createdAt: { lt: before(180) } } }),
      db.webhookDelivery.count({ where: { endpoint: { orgId } } }),
      db.webhookDelivery.count({ where: { endpoint: { orgId }, createdAt: { lt: before(90) } } }),
      db.idempotencyRecord.count({ where: { orgId } }),
      db.idempotencyRecord.count({ where: { orgId, createdAt: { lt: before(30) } } }),
      db.usageMetric.count({ where: { orgId } }),
      db.usageMetric.count({ where: { orgId, createdAt: { lt: months(13) } } }),
      db.userSession.count({ where: { orgId } }),
      db.userSession.count({ where: { orgId, OR: [{ revokedAt: { lt: before(90) } }, { expiresAt: { lt: before(90) } }] } }),
    ])

    const categories: RetentionCategory[] = [
      { key: 'finance', group: 'Financeiro e fiscal', label: 'Cobranças, pagamentos, recebimentos e tesouraria', total: charges + payments + ledger + treasury, eligible: null, rule: '5 anos completos após o exercício (prazo legal a confirmar)', action: 'MANTER', note: 'Nunca apagado por idade; tesouraria e razão recusam alteração no banco.' },
      { key: 'customers', group: 'Clientes e operação', label: 'Clientes', total: customers, eligible: inactiveCustomers, rule: 'Inativo há 5 anos, sem cobrança em aberto', action: 'ANONIMIZAR', note: 'Some o dado pessoal; o cadastro fica para os vínculos.' },
      { key: 'operation', group: 'Clientes e operação', label: 'O.S. e agendamentos', total: orders + appointments, eligible: null, rule: '5 anos', action: 'MANTER' },
      { key: 'timeline', group: 'Histórico e auditoria', label: 'Histórico de eventos (detalhe)', total: timeline, eligible: timelineOld, rule: 'Mais de 24 meses, exceto eventos de cobrança', action: 'AGREGAR' },
      { key: 'execution-blocked', group: 'Histórico e auditoria', label: 'Bloqueios do executor', total: blocked, eligible: blockedOld, rule: 'Mais de 90 dias', action: 'APAGAR' },
      { key: 'audit', group: 'Histórico e auditoria', label: 'Auditoria', total: audit, eligible: auditOld, rule: 'Mais de 5 anos (anonimizar o autor desligado)', action: 'ANONIMIZAR' },
      { key: 'notifications', group: 'Comunicação', label: 'Notificações', total: notifications, eligible: readOld + unreadOld, rule: 'Lidas há mais de 180 dias; não lidas há mais de 365 dias', action: 'APAGAR', note: 'Contagem por destinatário.' },
      { key: 'whatsapp-messages', group: 'Comunicação', label: 'Mensagens do WhatsApp', total: waMessages, eligible: waMessagesOld, rule: 'Mais de 24 meses', action: 'ANONIMIZAR', note: 'O texto some; contagem e situação ficam.' },
      { key: 'whatsapp-events', group: 'Registros técnicos', label: 'Eventos recebidos do WhatsApp (conteúdo bruto)', total: waEvents, eligible: waEventsProcessedOld + waEventsFailedOld, rule: 'Processados há mais de 30 dias; com falha há mais de 90 dias', action: 'APAGAR' },
      { key: 'outbox', group: 'Registros técnicos', label: 'Fila de saída', total: outbox, eligible: outboxProcessedOld + outboxFailedOld, rule: 'Processados há mais de 30 dias; falha definitiva há mais de 180 dias', action: 'APAGAR' },
      { key: 'webhook-deliveries', group: 'Registros técnicos', label: 'Entregas de webhook', total: deliveries, eligible: deliveriesOld, rule: 'Mais de 90 dias', action: 'APAGAR' },
      { key: 'idempotency', group: 'Registros técnicos', label: 'Registros de repetição segura (idempotência)', total: idempotency, eligible: idempotencyOld, rule: 'Mais de 30 dias', action: 'APAGAR' },
      { key: 'usage', group: 'Registros técnicos', label: 'Métricas de uso (detalhe)', total: usage, eligible: usageOld, rule: 'Mais de 13 meses', action: 'AGREGAR' },
      { key: 'sessions', group: 'Registros técnicos', label: 'Sessões encerradas ou vencidas', total: sessions, eligible: sessionsOld, rule: 'Encerradas ou vencidas há mais de 90 dias', action: 'APAGAR' },
    ]
    return {
      evaluatedAt: now.toISOString(),
      readOnly: true as const,
      status: 'PROPOSTA' as const,
      notice: 'Relatório somente leitura. Nenhum dado é apagado ou anonimizado; as regras são propostas até a decisão.',
      totals: { records: categories.reduce((sum, c) => sum + c.total, 0), eligible: categories.reduce((sum, c) => sum + (c.eligible ?? 0), 0) },
      categories,
    }
  }
}
