import { PaymentRefundsService } from '../finance/payment-refunds.service'
import { PaymentDisputesService } from '../finance/payment-disputes.service'
import {
  Injectable,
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
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name)
  private readonly stripe: Stripe | null
  private readonly stripeDisabled: boolean

  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
    private finance: FinanceService,
    @Optional() private readonly refunds?: PaymentRefundsService,
    @Optional() private readonly disputes?: PaymentDisputesService,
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
        select: { id: true, orgId: true, amountCents: true, currency: true, status: true },
      })
      if (!internalCharge) throw new BadRequestException('Cobrança Stripe não encontrada para esta organização.')
      if (internalCharge.amountCents !== amountCents || internalCharge.currency.toLowerCase() !== currency) {
        throw new ConflictException('Pagamento Stripe diverge do valor ou moeda da cobrança. Conciliação necessária.')
      }
      // F2 · Lote 13: checkout aberto antes de um pagamento parcial manual. O cartão já cobrou o valor integral,
      // acima do saldo: vai para conciliação (mesmo caminho da divergência acima), nunca some sem registro.
      // A repetição do próprio pagamento Stripe não conta (segue idempotente em payCharge).
      if (await this.paidCents(orgId, chargeId, externalRef) > 0) {
        this.logger.error(`Pagamento Stripe integral em cobrança com pagamento parcial. chargeId=${chargeId} externalRef=${externalRef}`)
        throw new ConflictException('Pagamento Stripe recebido em cobrança com pagamento parcial registrado. Conciliação necessária.')
      }
      await this.finance.payCharge({
        orgId, chargeId, actorUserId: null, method: 'CARD',
        amountCents, currency, externalRef,
        idempotencyKey: `stripe-payment:${intentId}`,
      })

      this.logger.log(
        `Pagamento processado com sucesso via Stripe. event=${event.type} chargeId=${chargeId} externalRef=${externalRef ?? 'n/a'}`,
      )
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
