import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { writeAudit } from '../common/commercial/authorship'
import { CLOSING_WRITES_OFF, closingWritesEnabled } from '../common/commercial/closing-writes'
import { readOrderMoney } from '../common/finance/order-money'
import { localDateRange, safeTimeZone } from '../common/finance/receipt-ledger'
import { lockSalesOrder } from './order-charges'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'

@Injectable()
export class PaymentRefundsService {
  constructor(private readonly prisma: PrismaService, private readonly timeline: TimelineService) {}

  async record(input: { orgId: string; chargeId: string; paymentIntentId: string; providerRefundId: string; providerEventId: string; amountCents: number; currency: string; refundedAt: Date }) {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || !Number.isFinite(input.refundedAt.getTime())) throw new BadRequestException('Estorno sem valor ou data válidos')
    const result = await this.prisma.$transaction(async tx => {
      const payment = await tx.payment.findFirst({ where: { orgId: input.orgId, chargeId: input.chargeId, externalRef: `stripe:${input.paymentIntentId}`, charge: { orgId: input.orgId } }, include: { charge: true } })
      // Out-of-order refund before settlement must be retried, not acknowledged and lost.
      if (!payment) throw new ServiceUnavailableException('Pagamento do estorno ainda não conciliado. Repetir evento.')
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} AND "orgId" = ${input.orgId} FOR UPDATE`
      const existing = await tx.paymentRefund.findUnique({ where: { providerRefundId: input.providerRefundId } })
      if (existing) {
        if (existing.orgId !== input.orgId || existing.paymentId !== payment.id || existing.amountCents !== input.amountCents || existing.currency.toLowerCase() !== input.currency.toLowerCase()) throw new ConflictException('Referência de estorno divergente')
        if (existing.reversedAt) throw new ConflictException('Estorno revertido exige conciliação antes de nova confirmação')
        return { refund: existing, duplicate: true, event: null, timelineInput: null }
      }
      if (payment.charge.currency.toLowerCase() !== input.currency.toLowerCase()) throw new ConflictException('Moeda do estorno diverge do pagamento')
      const active = await tx.paymentRefund.aggregate({where:{paymentId:payment.id,orgId:input.orgId,reversedAt:null},_sum:{amountCents:true}})
      if ((active._sum.amountCents ?? 0) + input.amountCents > payment.amountCents) throw new ConflictException('Estornos excedem o pagamento original')
      const refund = await tx.paymentRefund.create({ data: { orgId: input.orgId, paymentId: payment.id, providerRefundId: input.providerRefundId, providerEventId: input.providerEventId, amountCents: input.amountCents, currency: input.currency.toUpperCase(), refundedAt: input.refundedAt } })
      const timelineInput = { orgId: input.orgId, action: 'PAYMENT_REFUNDED', description: 'Estorno de pagamento confirmado pelo provedor', customerId: payment.charge.customerId, chargeId: input.chargeId, serviceOrderId: payment.charge.serviceOrderId,
        metadata: { actorUserId: null, provider: 'stripe', refundId: refund.id, providerRefundId: input.providerRefundId, paymentId: payment.id, chargeId: input.chargeId, amountCents: input.amountCents, currency: input.currency.toUpperCase(), refundedAt: input.refundedAt.toISOString() } }
      const event = await this.timeline.logInTransaction(timelineInput, tx)
      await tx.auditEvent.create({ data: { orgId: input.orgId, action: 'PAYMENT_REFUNDED', entityType: 'PAYMENT', entityId: payment.id, context: timelineInput.description, metadata: timelineInput.metadata } })
      return { refund, duplicate: false, event, timelineInput }
    })
    if (result.event && result.timelineInput) await this.timeline.dispatchPersistedEventWebhook(result.timelineInput, result.event.id)
    return { refund: result.refund, duplicate: result.duplicate }
  }
  async reverse(input: { orgId: string; chargeId: string; paymentIntentId: string; providerRefundId: string; providerEventId: string }) {
    const result = await this.prisma.$transaction(async tx => {
      const payment = await tx.payment.findFirst({ where: { orgId: input.orgId, chargeId: input.chargeId, externalRef: `stripe:${input.paymentIntentId}`, charge: { orgId: input.orgId } }, include: { charge: true } })
      if (!payment) throw new ServiceUnavailableException('Pagamento da reversão ainda não conciliado')
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} AND "orgId" = ${input.orgId} FOR UPDATE`
      const refund = await tx.paymentRefund.findUnique({ where: { providerRefundId: input.providerRefundId } })
      if (!refund) return { duplicate: true, event: null, timelineInput: null } // Pending/failed refunds were never booked.
      if (refund.orgId !== input.orgId || refund.paymentId !== payment.id) throw new ConflictException('Reversão vinculada a outro pagamento')
      if (refund.reversedAt) return { duplicate: true, event: null, timelineInput: null }
      // This is the known local reconciliation time, not an invented bank settlement date.
      const reversedAt = new Date()
      await tx.paymentRefund.update({ where: { id: refund.id }, data: { reversedAt, reversalProviderEventId: input.providerEventId } })
      const timelineInput = { orgId: input.orgId, action: 'PAYMENT_REFUND_REVERSED', description: 'Estorno revertido após falha ou cancelamento confirmado pelo provedor', customerId: payment.charge.customerId, chargeId: input.chargeId, serviceOrderId: payment.charge.serviceOrderId,
        metadata: { actorUserId: null, provider: 'stripe', refundId: refund.id, providerRefundId: input.providerRefundId, paymentId: payment.id, chargeId: input.chargeId, amountCents: refund.amountCents, reversedAt: reversedAt.toISOString() } }
      const event = await this.timeline.logInTransaction(timelineInput, tx)
      await tx.auditEvent.create({ data: { orgId: input.orgId, action: 'PAYMENT_REFUND_REVERSED', entityType: 'PAYMENT', entityId: payment.id, context: timelineInput.description, metadata: timelineInput.metadata } })
      return { duplicate: false, event, timelineInput }
    })
    if (result.event && result.timelineInput) await this.timeline.dispatchPersistedEventWebhook(result.timelineInput, result.event.id)
    return { duplicate: result.duplicate }
  }

  /**
   * Lote A — reembolso que a empresa já fez, fora do sistema, de um pagamento manual de pedido. Só registra: nada é
   * transferido nem avisado ao cliente. O limite é o menor entre o saldo a devolver do pedido e o que resta do pagamento.
   */
  async registerManual(input: { orgId: string; paymentId: string; actorUserId: string; entryKey: string; amountCents: number; refundedOn: string; reason: string }) {
    if (!closingWritesEnabled()) throw new ConflictException(CLOSING_WRITES_OFF)
    const reason = this.reason(input.reason, 'Informe o motivo do reembolso.')
    const payment = await this.prisma.payment.findFirst({
      where: { id: input.paymentId, orgId: input.orgId },
      select: { id: true, amountCents: true, paidAt: true, externalRef: true, method: true, charge: true, org: { select: { timezone: true } } },
    })
    const orderId = payment?.charge.salesOrderId
    if (!payment || payment.charge.orgId !== input.orgId) throw new NotFoundException('Pagamento não encontrado')
    if (!orderId) throw new BadRequestException('Só pagamento de pedido de venda aceita reembolso registrado aqui.')
    if (payment.externalRef) {
      throw new BadRequestException({ code: 'REFUND_AT_PROVIDER', message: 'Este pagamento veio do Stripe. Faça o reembolso no Stripe; ele aparece aqui sozinho.' })
    }
    const refundedAt = this.refundMoment(input.refundedOn, payment.paidAt, safeTimeZone(payment.org.timezone))
    const requestHash = createHash('sha256').update(JSON.stringify([payment.id, input.amountCents, input.refundedOn, reason])).digest('hex')
    const { charge } = payment
    const saved = await this.prisma.$transaction(async tx => {
      await lockSalesOrder(tx, input.orgId, orderId)
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} AND "orgId" = ${input.orgId} FOR UPDATE`
      const previous = await tx.paymentRefund.findUnique({ where: { orgId_entryKey: { orgId: input.orgId, entryKey: input.entryKey } } })
      if (previous) {
        if (previous.requestHash !== requestHash) throw new ConflictException('A chave deste reembolso já foi usada com outros dados. Confira os reembolsos antes de tentar novamente.')
        return null
      }
      const before = await readOrderMoney(tx, input.orgId, orderId)
      const refunded = await tx.paymentRefund.aggregate({ where: { paymentId: payment.id, orgId: input.orgId, reversedAt: null }, _sum: { amountCents: true } })
      const limitCents = Math.min(before?.toReturnCents ?? 0, payment.amountCents - (refunded._sum.amountCents ?? 0))
      if (input.amountCents > limitCents) {
        throw new BadRequestException({
          code: 'REFUND_ABOVE_LIMIT',
          message: limitCents > 0
            ? `O reembolso não pode passar de ${(limitCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: charge.currency })}. Nada foi registrado.`
            : 'Não há saldo a devolver neste pagamento. Nada foi registrado.',
          details: { limitCents },
        })
      }
      const refund = await tx.paymentRefund.create({
        data: {
          orgId: input.orgId, paymentId: payment.id, source: 'MANUAL', entryKey: input.entryKey, requestHash, reason, actorUserId: input.actorUserId,
          amountCents: input.amountCents, currency: charge.currency.toUpperCase(), refundedAt,
        },
      })
      const after = await readOrderMoney(tx, input.orgId, orderId)
      const timelineInput = {
        orgId: input.orgId, action: 'PAYMENT_REFUNDED', description: 'Reembolso registrado', customerId: charge.customerId, chargeId: charge.id,
        metadata: {
          actorUserId: input.actorUserId, provider: null, refundId: refund.id, paymentId: payment.id, chargeId: charge.id, salesOrderId: orderId, reason,
          amountCents: input.amountCents, currency: refund.currency, method: payment.method, refundedAt: refundedAt.toISOString(),
          before: { refundedCents: before!.refundedCents, toReturnCents: before!.toReturnCents }, after: { refundedCents: after!.refundedCents, toReturnCents: after!.toReturnCents },
        },
      }
      return this.publish(tx, timelineInput, payment.id, input.actorUserId)
    }).catch((error: { code?: string }) => {
      if (error?.code === 'P2002') throw new ConflictException('A chave deste reembolso já foi usada com outros dados. Confira os reembolsos antes de tentar novamente.')
      throw error
    })
    await saved?.()
    return charge.id
  }

  /** Desfaz um reembolso manual lançado por engano, com motivo. O registro continua no histórico. Repetir não muda nada. */
  async undoManual(input: { orgId: string; refundId: string; actorUserId: string; reason: string }) {
    if (!closingWritesEnabled()) throw new ConflictException(CLOSING_WRITES_OFF)
    const reason = this.reason(input.reason, 'Informe o motivo para desfazer o reembolso.')
    const refund = await this.prisma.paymentRefund.findFirst({ where: { id: input.refundId, orgId: input.orgId }, include: { payment: { include: { charge: true } } } })
    const orderId = refund?.payment.charge.salesOrderId
    if (!refund) throw new NotFoundException('Reembolso não encontrado')
    if (refund.source !== 'MANUAL' || !orderId) throw new BadRequestException('Reembolso do Stripe só muda no Stripe.')
    const { charge } = refund.payment
    const saved = await this.prisma.$transaction(async tx => {
      await lockSalesOrder(tx, input.orgId, orderId)
      const before = await readOrderMoney(tx, input.orgId, orderId)
      const reversedAt = new Date()
      const undone = await tx.paymentRefund.updateMany({
        where: { id: refund.id, orgId: input.orgId, reversedAt: null },
        data: { reversedAt, reversedByUserId: input.actorUserId, reversalReason: reason },
      })
      if (!undone.count) return null
      const after = await readOrderMoney(tx, input.orgId, orderId)
      const timelineInput = {
        orgId: input.orgId, action: 'PAYMENT_REFUND_REVERSED', description: 'Reembolso desfeito', customerId: charge.customerId, chargeId: charge.id,
        metadata: {
          actorUserId: input.actorUserId, provider: null, refundId: refund.id, paymentId: refund.paymentId, chargeId: charge.id, salesOrderId: orderId, reason,
          amountCents: refund.amountCents, currency: refund.currency, reversedAt: reversedAt.toISOString(),
          before: { refundedCents: before!.refundedCents, toReturnCents: before!.toReturnCents }, after: { refundedCents: after!.refundedCents, toReturnCents: after!.toReturnCents },
        },
      }
      return this.publish(tx, timelineInput, refund.paymentId, input.actorUserId)
    })
    await saved?.()
    return charge.id
  }

  /** Histórico do cliente e Auditoria na mesma transação; o aviso externo sai depois de gravar. */
  private async publish(tx: Prisma.TransactionClient, event: { orgId: string; action: string; description: string; customerId: string; chargeId: string; metadata: Prisma.InputJsonObject }, paymentId: string, actorUserId: string) {
    const saved = await this.timeline.logInTransaction(event, tx)
    await writeAudit(tx, { orgId: event.orgId, actorUserId, action: event.action, entityType: 'PAYMENT', entityId: paymentId, context: event.description, metadata: event.metadata })
    return () => this.timeline.dispatchPersistedEventWebhook(event, saved.id)
  }

  private reason(value: string, message: string) {
    const reason = value.trim()
    if (reason.length < 3) throw new BadRequestException(message)
    return reason
  }

  /** O dia informado, no fuso da empresa, do dia do pagamento até hoje. A hora só ordena: nunca antes do pagamento nem depois de agora. */
  private refundMoment(day: string, paidAt: Date, timeZone: string) {
    const range = localDateRange(day, day, timeZone)
    const now = new Date()
    if (!range || range.end <= paidAt || range.start > now) throw new BadRequestException({ code: 'REFUND_DATE_INVALID', message: 'A data do reembolso vai do dia do pagamento até hoje.' })
    const moment = range.end > now ? now : new Date(range.start.getTime() + 12 * 60 * 60 * 1000)
    return moment < paidAt ? paidAt : moment
  }
}
