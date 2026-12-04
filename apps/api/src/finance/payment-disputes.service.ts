import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'

/** Stripe dispute states after which the dispute is over (won, lost, inquiry closed, prevented). */
export const CLOSED_DISPUTE_STATUSES: ReadonlySet<string> = new Set(['won', 'lost', 'warning_closed', 'prevented'])
const STATUS_LABEL: Record<string, string> = {
  warning_needs_response: 'consulta aguardando resposta', warning_under_review: 'consulta em análise', warning_closed: 'consulta encerrada',
  needs_response: 'aguardando resposta', under_review: 'em análise', won: 'ganha', lost: 'perdida', prevented: 'evitada',
}
export const disputeStatusLabel = (status: string) => STATUS_LABEL[status] ?? status

export type DisputeInput = {
  orgId: string; chargeId: string; paymentIntentId: string; providerDisputeId: string; providerEventId: string
  status: string; reason: string | null; amountCents: number; currency: string; openedAt: Date
}

/**
 * §36 (G1) — records provider disputes (chargebacks) and their state, **without any accounting effect**: nothing here
 * touches payments, refunds, the receipts ledger, settlements or the monthly result (ADR 0007 keeps that decision with the
 * owner). Idempotent per provider dispute; the payment row is locked so concurrent webhooks are serialized; a closed
 * dispute never reopens from a stale event; every new dispute and state change is audited and on the timeline.
 */
@Injectable()
export class PaymentDisputesService {
  constructor(private readonly prisma: PrismaService, private readonly timeline: TimelineService) {}

  async record(input: DisputeInput, retried = false): Promise<{ dispute: { id: string; status: string }; duplicate: boolean }> {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || !Number.isFinite(input.openedAt.getTime()) || !/^[a-z]{3}$/i.test(input.currency) || !input.status) {
      throw new BadRequestException('Contestação sem valor, moeda, data ou estado válidos')
    }
    const currency = input.currency.toUpperCase()
    const result = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findFirst({ where: { orgId: input.orgId, chargeId: input.chargeId, externalRef: `stripe:${input.paymentIntentId}`, charge: { orgId: input.orgId } }, include: { charge: true } })
      // A dispute that arrives before the payment was reconciled must be retried by the provider, not acknowledged and lost.
      if (!payment) throw new ServiceUnavailableException('Pagamento da contestação ainda não conciliado. Repetir evento.')
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} AND "orgId" = ${input.orgId} FOR UPDATE`
      if (payment.charge.currency.toUpperCase() !== currency) throw new ConflictException('Moeda da contestação diverge do pagamento')
      if (input.amountCents > payment.amountCents) throw new ConflictException('Contestação maior que o pagamento original')
      const closing = CLOSED_DISPUTE_STATUSES.has(input.status)
      const existing = await tx.paymentDispute.findUnique({ where: { providerDisputeId: input.providerDisputeId } })
      if (existing && (existing.orgId !== input.orgId || existing.paymentId !== payment.id)) throw new ConflictException('Contestação vinculada a outro pagamento')
      if (existing && (existing.status === input.status || (existing.closedAt && !closing))) {
        return { dispute: existing, change: null as null | 'opened' | 'status', payment, previous: existing.status }
      }
      const dispute = existing
        ? await tx.paymentDispute.update({ where: { id: existing.id }, data: { status: input.status, reason: input.reason, amountCents: input.amountCents,
            lastProviderEventId: input.providerEventId, ...(closing && !existing.closedAt ? { closedAt: new Date() } : {}) } })
        : await tx.paymentDispute.create({ data: { orgId: input.orgId, paymentId: payment.id, chargeId: input.chargeId, providerDisputeId: input.providerDisputeId,
            paymentIntentId: input.paymentIntentId, status: input.status, reason: input.reason, amountCents: input.amountCents, currency, openedAt: input.openedAt,
            lastProviderEventId: input.providerEventId, closedAt: closing ? new Date() : null } })
      return { dispute, change: existing ? 'status' as const : 'opened' as const, payment, previous: existing?.status ?? null }
    }).catch(async (error) => {
      // Two first deliveries of the same dispute: the loser of the unique race re-reads (idempotent).
      if (!retried && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null
      throw error
    })
    if (!result) return this.record(input, true)
    if (!result.change) return { dispute: result.dispute, duplicate: true }

    const { dispute, payment } = result
    const description = result.change === 'opened'
      ? `Contestação (chargeback) aberta pelo cliente no provedor: ${disputeStatusLabel(dispute.status)}`
      : `Contestação (chargeback) ${disputeStatusLabel(dispute.status)}`
    const timelineInput = { orgId: input.orgId, action: result.change === 'opened' ? 'PAYMENT_DISPUTE_OPENED' : 'PAYMENT_DISPUTE_UPDATED', description,
      customerId: payment.charge.customerId, chargeId: input.chargeId, serviceOrderId: payment.charge.serviceOrderId,
      metadata: { actorUserId: null, provider: 'stripe', disputeId: dispute.id, providerDisputeId: dispute.providerDisputeId, paymentId: payment.id, chargeId: input.chargeId,
        amountCents: dispute.amountCents, currency: dispute.currency, status: dispute.status, previousState: result.previous, reasonCode: dispute.reason, accountingEffect: false } }
    // Audit and timeline after the dispute row is committed; a failure here never loses the dispute (it is already stored).
    await this.prisma.auditEvent.create({ data: { orgId: input.orgId, action: timelineInput.action, entityType: 'PAYMENT', entityId: payment.id, context: description, metadata: timelineInput.metadata } })
    await this.timeline.log(timelineInput)
    return { dispute, duplicate: false }
  }

  open(orgId: string, sample = 20) {
    return openDisputes(this.prisma, orgId, sample)
  }
}

/** Open disputes (not closed) per currency — never summed across currencies — most recent first. Read-only. */
export async function openDisputes(prisma: Pick<PrismaService, 'paymentDispute'>, orgId: string, sample = 20) {
  const [totals, items] = await Promise.all([
    prisma.paymentDispute.groupBy({ by: ['currency'], where: { orgId, closedAt: null }, _count: { _all: true }, _sum: { amountCents: true }, orderBy: { currency: 'asc' } }),
    prisma.paymentDispute.findMany({ where: { orgId, closedAt: null }, orderBy: [{ openedAt: 'desc' }, { id: 'asc' }], take: sample,
      select: { id: true, chargeId: true, status: true, reason: true, amountCents: true, currency: true, openedAt: true } }),
  ])
  return {
    count: totals.reduce((n, t) => n + t._count._all, 0),
    byCurrency: totals.map((t) => ({ currency: t.currency, count: t._count._all, amountCents: t._sum.amountCents ?? 0 })),
    items: items.map((d) => ({ ...d, openedAt: d.openedAt.toISOString(), statusLabel: disputeStatusLabel(d.status) })),
    accountingEffect: false as const,
  }
}
