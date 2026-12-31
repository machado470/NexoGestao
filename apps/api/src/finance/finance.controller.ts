import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  MethodNotAllowedException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { Response } from 'express'
import { Throttle } from '@nestjs/throttler'
import { SensitiveThrottle } from '../common/throttling/throttling'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { OperationalStateGuard } from '../people/operational-state.guard'
import { FinanceService } from './finance.service'
import { ManualPaymentsService } from './manual-payments.service'
import { CreatePaymentDto } from './dto/create-payment.dto'
import { ChargesQueryDto } from './dto/charges-query.dto'
import { CreateChargeDto } from './dto/create-charge.dto'
import { UpdateChargeDto } from './dto/update-charge.dto'
import { CancelChargeDto } from './dto/cancel-charge.dto'
import { ManualRefundDto, ReconcileChargeDto, UndoRefundDto } from './dto/order-closing.dto'
import { PaymentRefundsService } from './payment-refunds.service'
import { TenantOperationsService } from '../common/tenant-ops/tenant-ops.service'
import {
  CommercialPolicyService,
  isCommercialBlocked,
} from '../common/commercial/commercial-policy.service'

type AuthUser = { userId?: string; sub?: string } | null | undefined

function requireActor(user: AuthUser) {
  const id = user?.userId ?? user?.sub
  if (!id) throw new UnauthorizedException()
  return id
}

function parseDueDate(value?: string | Date | null): Date | undefined {
  if (value == null) return undefined
  if (value instanceof Date) return value

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('dueDate inválido')
  }

  return parsed
}

@UseGuards(JwtAuthGuard, RolesGuard, OperationalStateGuard)
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly finance: FinanceService,
    private readonly tenantOps: TenantOperationsService,
    private readonly commercial: CommercialPolicyService,
    private readonly manualPayments: ManualPaymentsService,
    private readonly refunds: PaymentRefundsService,
  ) {}

  @Get('overview')
  @Roles('ADMIN', 'MANAGER')
  async overview(@Org() orgId: string) {
    const data = await this.finance.overview(orgId)
    return { ok: true, data }
  }

  @Post('charges/automation/overdue')
  @Roles('ADMIN', 'MANAGER')
  async processOverdue(@Org() orgId: string) {
    const data = await this.finance.automateOverdueLifecycle(orgId)
    return { ok: true, data }
  }

  @Get('operational-queue')
  @Roles('ADMIN', 'MANAGER')
  async operationalQueue(@Org() orgId: string, @Query('limit') limit?: string) {
    const data = await this.finance.getOperationalQueue(orgId, { limit: Number(limit) || 50 })
    return { ok: true, data }
  }

  @Get('charges')
  @Roles('ADMIN', 'MANAGER')
  async listCharges(@Org() orgId: string, @Query() query: ChargesQueryDto) {
    const data = await this.finance.listCharges(orgId, query)
    return { ok: true, data }
  }

  @Get('charges/export')
  @Roles('ADMIN', 'MANAGER')
  async exportCharges(@Org() orgId: string, @Res() res: Response,
    @Query('customerId', new ParseUUIDPipe({ optional: true })) customerId?: string,
    @User() actor?: { userId?: string; sub?: string; personId?: string },
  ) {
    const csv = await this.finance.exportChargesCsv(orgId, customerId, actor?.userId ?? actor?.sub, actor?.personId)
    res.set('Content-Type', 'text/csv')
    res.set('Cache-Control', 'no-store')
    res.attachment(`charges-${orgId}-${Date.now()}.csv`)
    return res.send(csv)
  }

  @Get('charges/stats')
  @Roles('ADMIN', 'MANAGER')
  async getChargeStats(@Org() orgId: string) {
    const data = await this.finance.getChargeStats(orgId)
    return { ok: true, data }
  }

  @Get('charges/revenue-by-month')
  @Roles('ADMIN', 'MANAGER')
  async getRevenueByMonth(@Org() orgId: string) {
    const data = await this.finance.getRevenueByMonth(orgId)
    return { ok: true, data }
  }

  @Get('open-balances')
  @Roles('ADMIN', 'MANAGER')
  async openBalances(@Org() orgId: string) {
    return { ok: true, data: await this.finance.openBalances(orgId) }
  }

  /** Lote A: cobranças de pedidos que esperam ajuste. */
  @Get('charges/suspended')
  @Roles('ADMIN', 'MANAGER')
  async suspendedCharges(@Org() orgId: string) {
    return { ok: true, data: await this.finance.suspendedCharges(orgId) }
  }

  /** Lote A: valores, pagamentos, reembolsos e link de um pedido de venda. */
  @Get('charges/order-settlements/:orderId')
  @Roles('ADMIN', 'MANAGER')
  async orderSettlement(@Org() orgId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return { ok: true, data: await this.finance.orderSettlement(orgId, orderId) }
  }

  @Get('charges/:id')
  @Roles('ADMIN', 'MANAGER')
  async getCharge(@Org() orgId: string, @Param('id') id: string) {
    const data = await this.finance.getCharge(orgId, id)
    return { ok: true, data }
  }

  @Get('payments/:id')
  @Roles('ADMIN', 'MANAGER')
  async getPayment(@Org() orgId: string, @Param('id') id: string) {
    const data = await this.finance.getPayment(orgId, id)
    return { ok: true, data }
  }

  @Post('charges')
  @Roles('ADMIN', 'MANAGER')
  async createCharge(
    @Org() orgId: string,
    @User() user: AuthUser,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Body() body: CreateChargeDto,
  ) {
    const commercialLimit = await this.commercial.enforceMeter(orgId, 'finance_critical_actions', { admissionOnly: true })
    if (isCommercialBlocked(commercialLimit)) {
      throw new BadRequestException(
        `Criação de cobrança bloqueada por política comercial: ${commercialLimit.reasonCode}`,
      )
    }

    const createChargeLimit = await this.tenantOps.enforceLimit({
      orgId,
      scope: 'finance:create-charge',
      limit: 40,
      windowMs: 60_000,
      blockedReason: 'tenant_finance_create_charge_rate_limit',
    })
    if (!createChargeLimit.allowed) {
      this.tenantOps.recordCriticalEvent(orgId, 'finance_create_charge_blocked', {
        reason: createChargeLimit.reason,
        used: createChargeLimit.used,
      })
      throw new BadRequestException(
        `Criação de cobrança bloqueada temporariamente: ${createChargeLimit.reason}`,
      )
    }

    const actorUserId = user?.userId ?? user?.sub ?? null
    const dueDate = parseDueDate(body.dueDate)
    if (!dueDate) throw new BadRequestException('dueDate é obrigatório')

    const data = await this.finance.createCharge({
      commercialAdmission: tx => this.commercial.assertMeterInTransaction(tx, orgId, 'finance_critical_actions'),
      orgId,
      customerId: body.customerId,
      amountCents: body.amountCents,
      dueDate,
      notes: body.notes,
      serviceOrderId: body.serviceOrderId,
      idempotencyKey: body.idempotencyKey ?? idempotencyKeyHeader,
      actorUserId,
    })
    this.tenantOps.increment(orgId, 'finance_charge_create')

    return { ok: true, data }
  }

  @Patch('charges/:id')
  @Roles('ADMIN', 'MANAGER')
  async updateCharge(
    @Org() orgId: string,
    @User() user: AuthUser,
    @Param('id') id: string,
    @Body() body: UpdateChargeDto,
  ) {
    const actorUserId = user?.userId ?? user?.sub ?? null

    const data = await this.finance.updateCharge({
      id,
      orgId,
      actorUserId,
      amountCents: body.amountCents,
      dueDate: parseDueDate(body.dueDate),
      status: body.status,
      notes: body.notes,
      expectedUpdatedAt: body.expectedUpdatedAt,
    })

    return { ok: true, data }
  }

  @Post('charges/:id/cancel')
  @Roles('ADMIN', 'MANAGER')
  async cancelCharge(
    @Org() orgId: string,
    @User() user: AuthUser,
    @Param('id') id: string,
    @Body() body: CancelChargeDto,
  ) {
    const actorUserId = user?.userId ?? user?.sub ?? null

    const data = await this.finance.cancelCharge({
      orgId,
      id,
      actorUserId,
      cancellationReason: body.cancellationReason,
      expectedUpdatedAt: body.expectedUpdatedAt,
    })

    return { ok: true, data }
  }

  @Delete('charges/:id')
  // F2 · Lote 12.1: só o administrador, como na tela. A exclusão física continua desativada (405): cobrança se cancela.
  @Roles('ADMIN')
  async deleteCharge() {
    throw new MethodNotAllowedException(
      'Exclusão física de cobrança foi desativada. Use POST /finance/charges/:id/cancel com cancellationReason.',
    )
  }

  @Post('charges/:chargeId/pay')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  @SensitiveThrottle()
  @Roles('ADMIN', 'MANAGER')
  async payCharge(
    @Org() orgId: string,
    @User() user: AuthUser,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Param('chargeId') chargeId: string,
    @Body() body: CreatePaymentDto,
  ) {
    const data = await this.manualPayments.pay(
      orgId, user?.userId ?? user?.sub ?? null, chargeId, body, idempotencyKeyHeader,
    )

    return { ok: true, data }
  }

  /** Lote A: leva a cobrança suspensa ao valor correto do pedido, com a confirmação de quem viu o valor. */
  @Post('charges/:id/reconcile')
  @Roles('ADMIN', 'MANAGER')
  async reconcileCharge(@Org() orgId: string, @User() user: AuthUser, @Param('id') id: string, @Body() body: ReconcileChargeDto) {
    const data = await this.finance.reconcileCharge({ orgId, id, actorUserId: requireActor(user), expectedChargeCents: body.expectedChargeCents })
    return { ok: true, data }
  }

  /** Lote A: registra o reembolso que a empresa já fez. O sistema não transfere nada. */
  @Post('payments/:id/refunds')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  @SensitiveThrottle()
  @Roles('ADMIN', 'MANAGER')
  async registerRefund(@Org() orgId: string, @User() user: AuthUser, @Param('id') id: string, @Body() body: ManualRefundDto) {
    const orderId = await this.refunds.registerManual({ ...body, orgId, paymentId: id, actorUserId: requireActor(user) })
    return { ok: true, data: await this.finance.orderSettlement(orgId, orderId) }
  }

  @Post('payments/refunds/:id/reverse')
  @Roles('ADMIN', 'MANAGER')
  async undoRefund(@Org() orgId: string, @User() user: AuthUser, @Param('id') id: string, @Body() body: UndoRefundDto) {
    const orderId = await this.refunds.undoManual({ orgId, refundId: id, reason: body.reason, actorUserId: requireActor(user) })
    return { ok: true, data: await this.finance.orderSettlement(orgId, orderId) }
  }

  @Post('charges/:chargeId/remind')
  @Roles('ADMIN', 'MANAGER')
  async remindCharge(
    @Org() orgId: string,
    @Param('chargeId') chargeId: string,
  ) {
    await this.finance.remindChargeInOrg(orgId, chargeId)
    return { ok: true }
  }
}
