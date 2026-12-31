import { PaymentRefundsService } from '../finance/payment-refunds.service'
import { PaymentDisputesService } from '../finance/payment-disputes.service'
import { writeAudit } from '../common/commercial/authorship'
import { readOrderMoney } from '../common/finance/order-money'
import { assertNotSuspended, lockSalesOrder, PAYMENT_LINK_CLOSE_EVENT } from '../finance/order-charges'
import { OutboxHandlerRegistry } from '../outbox/outbox-handlers'
import { OutboxService } from '../outbox/outbox.service'
import {
  Injectable,
  OnModuleInit,
  Optional,
  Logger,
  BadRequestException,
  ServiceUnavailableException,
  ConflictException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaService } from '../prisma/prisma.service'
import { ChargeStatus } from '@prisma/client'
import { FinanceService } from '../finance/finance.service'
import Stripe from 'stripe'
import { isStripeDisabled } from '../common/config/stripe-integration'

interface CreateCheckoutSessionDto {
  orgId: string
  chargeId: string
  customerId: string
  amount: number
  description: string
  successUrl: string
  cancelUrl: string
  actorUserId?: string | null
}

const STRIPE_CALL = { timeout: 5000, maxNetworkRetries: 0 }

@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name)
  private readonly stripe: Stripe | null
  private readonly stripeDisabled: boolean

  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
    private finance: FinanceService,
    @Optional() private readonly refunds?: PaymentRefundsService,
    @Optional() private readonly disputes?: PaymentDisputesService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly handlers?: OutboxHandlerRegistry,
  ) {
    this.stripeDisabled = isStripeDisabled(this.configService)
    const secretKey =
      this.configService.get<string>('STRIPE_SECRET_KEY') ||
      this.configService.get<string>('STRIPE_KEY') ||
      ''
    const isProduction =
      (this.configService.get<string>('NODE_ENV') || process.env.NODE_ENV || '')
        .toLowerCase()
        .trim() === 'production'

    if (!secretKey && isProduction && !this.stripeDisabled) {
      throw new Error('[Payments] STRIPE_SECRET_KEY/STRIPE_KEY é obrigatório em produção')
    }

    if (this.stripeDisabled) {
      this.stripe = null
      this.logger.log('[BOOT][Payments][disabled] Stripe explicitamente desativado')
    } else if (secretKey) {
      this.stripe = new Stripe(secretKey, { apiVersion: '2024-06-20' })
      this.logger.log('[BOOT][Payments] Stripe inicializado no PaymentsService')
    } else {
      this.stripe = null
      this.logger.warn('[BOOT][Payments][disabled] Stripe não configurado no PaymentsService (checkout online desabilitado)')
    }
  }

  onModuleInit() {
    this.handlers?.register(PAYMENT_LINK_CLOSE_EVENT, async (event) => {
      const { linkId } = event.payload as { linkId?: string }
      if (linkId) await this.closeLink(event.orgId, linkId)
    })
  }

  private assertStripeEnabled(operation: string) {
    if (!this.stripeDisabled) return
    throw new ServiceUnavailableException({
      code: 'INTEGRATION_DISABLED',
      integration: 'stripe',
      operation,
      message: 'Integração Stripe desativada neste ambiente.',
    })
  }

  /**
   * Cria uma sessão de checkout no Stripe
   */
  /** Soma dos pagamentos registrados na cobrança, exceto (opcional) o de uma referência externa. */
  private async paidCents(orgId: string, chargeId: string, exceptExternalRef?: string): Promise<number> {
    const result = await this.prisma.payment.aggregate({
      where: {
        orgId, chargeId,
        // `externalRef` nulo também conta: NOT sozinho descartaria os pagamentos manuais (NULL).
        ...(exceptExternalRef ? { OR: [{ externalRef: null }, { NOT: { externalRef: exceptExternalRef } }] } : {}),
      },
      _sum: { amountCents: true },
    })
    return result._sum.amountCents ?? 0
  }

  async createCheckoutSession(
    dto: CreateCheckoutSessionDto,
  ): Promise<{ sessionId: string; checkoutUrl: string }> {
    try {
      this.assertStripeEnabled('create_checkout_session')
      if (!this.stripe) {
        throw new BadRequestException('Stripe não configurado')
      }

      const charge = await this.prisma.charge.findFirst({
        where: {
          id: dto.chargeId,
          orgId: dto.orgId,
          customerId: dto.customerId,
        },
        select: {
          id: true,
          amountCents: true,
          currency: true,
          status: true,
          customerId: true,
          salesOrderId: true,
          customer: {
            select: {
              email: true,
              name: true,
            },
          },
        },
      })

      if (!charge) {
        throw new BadRequestException(
          'Cobrança não encontrada para este org/customer',
        )
      }

      if (charge.status !== 'PENDING' && charge.status !== 'OVERDUE') {
        throw new BadRequestException(
          'Apenas cobranças pendentes ou vencidas podem gerar checkout',
        )
      }

      if (charge.amountCents !== dto.amount) {
        throw new BadRequestException('Valor informado difere da cobrança')
      }

      // F2 · Lote 13 (revisão Codex): o checkout cobra o valor integral. Com pagamento parcial registrado
      // (Lote 7.1), o cartão cobraria acima do saldo; até o checkout trabalhar com saldo, fica bloqueado.
      if (await this.paidCents(dto.orgId, charge.id) > 0) {
        throw new BadRequestException({
          code: 'CHARGE_PARTIALLY_PAID',
          message: 'Cobrança com pagamento parcial registrado: receba o saldo pelo registro manual de pagamento.',
        })
      }

      if (charge.salesOrderId) await this.assertLinkAllowed(dto.orgId, charge.salesOrderId, charge.id)

      const session = await this.stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [
          {
            price_data: {
              currency: charge.currency.toLowerCase(),
              unit_amount: dto.amount,
              product_data: {
                name: dto.description,
              },
            },
            quantity: 1,
          },
        ],
        mode: 'payment',
        success_url: dto.successUrl,
        cancel_url: dto.cancelUrl,
        customer_email: charge.customer?.email || undefined,
        metadata: {
          orgId: dto.orgId,
          chargeId: dto.chargeId,
          customerId: dto.customerId,
          description: dto.description,
        },
        payment_intent_data: { metadata: {
          orgId: dto.orgId, chargeId: dto.chargeId, customerId: dto.customerId,
        } },
      })

      if (!session.url) {
        throw new BadRequestException('Stripe não retornou URL de checkout')
      }

      if (charge.salesOrderId) await this.recordLink(dto, charge.salesOrderId, charge.currency, session)

      this.logger.log(`Sessão Stripe criada: ${session.id}`)

      return {
        sessionId: session.id,
        checkoutUrl: session.url,
      }
    } catch (error) {
      this.logger.error(`Erro ao criar checkout: ${error}`)
      throw error
    }
  }

  /**
   * Lote A — cobrança de pedido: nenhum link enquanto ela passar do correto, e um só aberto por vez. O anterior é
   * encerrado no provedor antes; se ele não responder, não há link novo até o antigo encerrar ou vencer.
   */
  private async assertLinkAllowed(orgId: string, orderId: string, chargeId: string) {
    assertNotSuspended(await readOrderMoney(this.prisma, orgId, orderId), chargeId)
    const pending = await this.prisma.chargePaymentLink.findMany({
      where: { orgId, chargeId, status: { in: ['OPEN', 'CLOSING'] } }, select: { id: true },
    })
    for (const link of pending) {
      try {
        await this.closeLink(orgId, link.id)
      } catch (error) {
        this.logger.warn(`Link de pagamento ainda aberto no provedor. linkId=${link.id} erro=${error}`)
        throw new ConflictException({
          code: 'PAYMENT_LINK_STILL_OPEN',
          message: 'O link anterior desta cobrança ainda não foi encerrado. Tente de novo em alguns minutos.',
        })
      }
    }
  }

  /** Guarda o link emitido. Se a cobrança mudou enquanto o provedor respondia, ele já nasce para encerrar e não é entregue. */
  private async recordLink(dto: CreateCheckoutSessionDto, orderId: string, currency: string, session: Stripe.Checkout.Session) {
    const usable = await this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, dto.orgId, orderId)
      const money = await readOrderMoney(tx, dto.orgId, orderId)
      const active = money?.charge
      const usable = active?.id === dto.chargeId && active.status !== 'PAID' && !active.suspended && active.paidCents === 0 && active.amountCents === dto.amount
        && (await tx.chargePaymentLink.count({ where: { orgId: dto.orgId, chargeId: dto.chargeId, status: 'OPEN' } })) === 0
      const link = await tx.chargePaymentLink.create({
        data: {
          orgId: dto.orgId, chargeId: dto.chargeId, providerSessionId: session.id, amountCents: dto.amount, currency,
          status: usable ? 'OPEN' : 'CLOSING', expiresAt: new Date(session.expires_at * 1000), actorUserId: dto.actorUserId ?? null,
        },
      })
      if (!usable) {
        await this.outbox!.enqueue(tx, {
          orgId: dto.orgId, eventType: PAYMENT_LINK_CLOSE_EVENT, aggregateType: 'Charge', aggregateId: dto.chargeId, actorId: dto.actorUserId,
          idempotencyKey: `payment-link-close:${link.id}`, payload: { linkId: link.id },
        })
        return false
      }
      await writeAudit(tx, {
        orgId: dto.orgId, actorUserId: dto.actorUserId ?? null, action: 'PAYMENT_LINK_ISSUED', entityType: 'Charge', entityId: dto.chargeId,
        context: 'Link de pagamento emitido', metadata: { linkId: link.id, salesOrderId: orderId, amountCents: dto.amount, currency, expiresAt: link.expiresAt.toISOString() },
      })
      return true
    })
    if (!usable) throw new ConflictException('A cobrança mudou enquanto o link era emitido. Nenhum link foi entregue. Confira o valor e tente de novo.')
  }

  /**
   * Encerra no provedor um link que não vale mais. Pode repetir: vencido, encerrado e pago não chamam o provedor de novo.
   * Falha do provedor sobe para quem chamou, e a fila tenta outra vez.
   */
  private async closeLink(orgId: string, linkId: string) {
    const link = await this.prisma.chargePaymentLink.findFirst({ where: { id: linkId, orgId } })
    if (!link || link.status === 'CLOSED' || link.status === 'PAID') return
    let status: 'CLOSED' | 'PAID' = 'CLOSED'
    if (link.expiresAt.getTime() > Date.now()) {
      if (!this.stripe) throw new ServiceUnavailableException('Stripe não configurado')
      try {
        await this.stripe.checkout.sessions.expire(link.providerSessionId, {}, STRIPE_CALL)
      } catch (error) {
        // O provedor só encerra sessão aberta. A que já terminou responde com erro, e a situação dela diz como terminou.
        const session = await this.stripe.checkout.sessions.retrieve(link.providerSessionId, {}, STRIPE_CALL)
        if (session.status === 'open') throw error
        if (session.status === 'complete') status = 'PAID'
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.chargePaymentLink.updateMany({
        where: { id: link.id, orgId, status: { in: ['OPEN', 'CLOSING'] } }, data: { status, closedAt: new Date() },
      })
      if (!changed.count || status === 'PAID') return
      await writeAudit(tx, {
        orgId, actorUserId: null, action: 'PAYMENT_LINK_CLOSED', entityType: 'Charge', entityId: link.chargeId, context: 'Link de pagamento encerrado',
        metadata: { linkId: link.id, amountCents: link.amountCents, currency: link.currency },
      })
    })
  }

  /**
   * Processa webhook do Stripe usando SDK oficial
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<{ received: true }> {
    this.assertStripeEnabled('webhook')
    if (!this.stripe) {
      throw new ServiceUnavailableException('Stripe não configurado')
    }

    const secret = this.configService.get<string>('STRIPE_WEBHOOK_SECRET')

    if (!secret) {
      throw new ServiceUnavailableException(
        'STRIPE_WEBHOOK_SECRET não configurado',
      )
    }

    const event = this.stripe.webhooks.constructEvent(rawBody, signature, secret)

    this.logger.log(`Webhook Stripe recebido: ${event.type}`)

    if (['refund.created', 'refund.updated', 'refund.failed', 'charge.refund.updated'].includes(event.type)) {
      await this.reconcileRefund((event.data.object as Stripe.Refund).id, event.id)
      return { received: true }
    }
    // §36 (G1): disputes (chargebacks) are recorded and alerted, with no accounting effect (ADR 0007).
    if (['charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated'].includes(event.type)) {
      await this.reconcileDispute((event.data.object as Stripe.Dispute).id, event.id)
      return { received: true }
    }
    if (event.type === 'charge.refunded') {
      const charge = event.data.object as Stripe.Charge
      // A charge's embedded refunds list may be truncated; iterate the provider.
      for await (const refund of this.stripe.refunds.list({ charge: charge.id, limit: 100 }, { timeout: 5000, maxNetworkRetries: 0 })) {
        await this.reconcileRefund(refund.id, event.id)
      }
      return { received: true }
    }

    if (
      event.type === 'charge.succeeded' ||
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const object = event.data.object as Stripe.Charge | Stripe.Checkout.Session
      const orgId = object.metadata?.orgId
      const chargeId = object.metadata?.chargeId
      if (!orgId || !chargeId) return { received: true }
      const isCharge = event.type === 'charge.succeeded'
      const chargeObject = object as Stripe.Charge
      const session = object as Stripe.Checkout.Session
      const settled = isCharge
        ? chargeObject.paid === true && chargeObject.captured === true
        : session.mode === 'payment' && session.payment_status === 'paid'
      if (!settled) return { received: true }
      const amountCents = isCharge ? chargeObject.amount_captured : session.amount_total
      const currency = object.currency?.toLowerCase()
      const intent = object.payment_intent
      const intentId = typeof intent === 'string' ? intent : intent?.id
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || !currency || !intentId) {
        throw new BadRequestException('Pagamento Stripe liquidado sem valor, moeda ou referência válidos.')
      }
      const externalRef = `stripe:${intentId}`

      const internalCharge = await this.prisma.charge.findFirst({
        where: { id: chargeId, orgId },
        select: { id: true, orgId: true, amountCents: true, currency: true, status: true, salesOrderId: true },
      })
      if (!internalCharge) throw new BadRequestException('Cobrança Stripe não encontrada para esta organização.')
      // Lote A: em cobrança de pedido, o valor pode ter sido ajustado depois que o link saiu. O dinheiro entra pelo valor
      // real, uma única vez (payCharge), e o excesso vira saldo a devolver. Só moeda diferente vai para conciliação.
      const orderCharge = Boolean(internalCharge.salesOrderId)
      if ((!orderCharge && internalCharge.amountCents !== amountCents) || internalCharge.currency.toLowerCase() !== currency) {
        throw new ConflictException('Pagamento Stripe diverge do valor ou moeda da cobrança. Conciliação necessária.')
      }
      // F2 · Lote 13: checkout aberto antes de um pagamento parcial manual. O cartão já cobrou o valor integral,
      // acima do saldo: vai para conciliação (mesmo caminho da divergência acima), nunca some sem registro.
      // A repetição do próprio pagamento Stripe não conta (segue idempotente em payCharge).
      if (!orderCharge && await this.paidCents(orgId, chargeId, externalRef) > 0) {
        this.logger.error(`Pagamento Stripe integral em cobrança com pagamento parcial. chargeId=${chargeId} externalRef=${externalRef}`)
        throw new ConflictException('Pagamento Stripe recebido em cobrança com pagamento parcial registrado. Conciliação necessária.')
      }
      await this.finance.payCharge({
        orgId, chargeId, actorUserId: null, method: 'CARD',
        amountCents, currency, externalRef,
        idempotencyKey: `stripe-payment:${intentId}`,
      })
      if (orderCharge && !isCharge) {
        await this.prisma.chargePaymentLink.updateMany({
          where: { orgId, chargeId, providerSessionId: session.id, status: { not: 'PAID' } }, data: { status: 'PAID', closedAt: new Date() },
        })
      }

      this.logger.log(
        `Pagamento processado com sucesso via Stripe. event=${event.type} chargeId=${chargeId} externalRef=${externalRef ?? 'n/a'}`,
      )
    } else if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session
      const link = await this.prisma.chargePaymentLink.findFirst({
        where: { providerSessionId: session.id, orgId: session.metadata?.orgId ?? '' }, select: { id: true, orgId: true },
      })
      if (link) await this.closeLink(link.orgId, link.id)
    } else if (event.type === 'charge.failed') {
      const failedCharge = event.data.object as Stripe.Charge
      this.logger.warn(`Pagamento falhou: ${failedCharge.id}`)
    }

    return { received: true }
  }

  private async reconcileRefund(refundId: string, providerEventId: string) {
    if (!this.refunds) throw new ServiceUnavailableException('Conciliação de estornos indisponível')
    const refund = await this.stripe!.refunds.retrieve(refundId, {}, { timeout: 5000, maxNetworkRetries: 0 })
    if (!['succeeded', 'failed', 'canceled'].includes(refund.status ?? '')) return
    const intentId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id
    if (!intentId) throw new BadRequestException('Estorno sem PaymentIntent; conciliação necessária')
    const intent = await this.stripe!.paymentIntents.retrieve(intentId, {}, { timeout: 5000, maxNetworkRetries: 0 })
    const { orgId, chargeId } = intent.metadata
    if (!orgId || !chargeId) return // A payment outside this product's tenant mapping.
    if (refund.status === 'failed' || refund.status === 'canceled') {
      await this.refunds.reverse({ orgId, chargeId, paymentIntentId: intentId, providerRefundId: refund.id, providerEventId })
      return
    }
    await this.refunds.record({ orgId, chargeId, paymentIntentId: intentId, providerRefundId: refund.id, providerEventId,
      amountCents: refund.amount, currency: refund.currency, refundedAt: new Date(refund.created * 1000) })
  }

  /** Reads the dispute and its PaymentIntent from the provider (current state, not the possibly stale event body). */
  private async reconcileDispute(disputeId: string, providerEventId: string) {
    if (!this.disputes) throw new ServiceUnavailableException('Registro de contestações indisponível')
    const dispute = await this.stripe!.disputes.retrieve(disputeId, {}, { timeout: 5000, maxNetworkRetries: 0 })
    const intentId = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : dispute.payment_intent?.id
    if (!intentId) throw new BadRequestException('Contestação sem PaymentIntent; conciliação necessária')
    const intent = await this.stripe!.paymentIntents.retrieve(intentId, {}, { timeout: 5000, maxNetworkRetries: 0 })
    const { orgId, chargeId } = intent.metadata
    if (!orgId || !chargeId) return // A payment outside this product's tenant mapping.
    await this.disputes.record({ orgId, chargeId, paymentIntentId: intentId, providerDisputeId: dispute.id, providerEventId,
      status: dispute.status, reason: dispute.reason ?? null, amountCents: dispute.amount, currency: dispute.currency,
      openedAt: new Date(dispute.created * 1000) })
  }

  /**
   * Lista cobranças de uma organização
   */
  async listCharges(orgId: string, status?: string) {
    try {
      const result = await this.finance.listCharges(orgId, {
        status: status as ChargeStatus,
      } as any)

      return result.items
    } catch (error) {
      this.logger.error(`Erro ao listar cobranças: ${error}`)
      throw error
    }
  }

  /**
   * Verifica cobranças vencidas e envia notificações
   */
  async checkOverdueCharges(): Promise<void> {
    try {
      const orgs = await this.prisma.organization.findMany({
        select: { id: true },
      })

      for (const org of orgs) {
        const res = await this.finance.automateOverdueLifecycle(org.id)
        this.logger.log(
          `Org ${org.id}: ${res.updated} cobranças vencidas processadas`,
        )
      }
    } catch (error) {
      this.logger.error(`Erro ao verificar cobranças vencidas: ${error}`)
    }
  }
}
