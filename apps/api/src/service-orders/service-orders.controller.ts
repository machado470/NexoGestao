import { Throttle } from '@nestjs/throttler'
import {
  Body,
  Controller,
  DefaultValuePipe,
  Header,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
  UseInterceptors,
  Headers,
} from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { canReadFinance } from '../auth/finance-roles'
import { redactServiceOrderCharge } from '../auth/financial-redaction'

import { ServiceOrdersService } from './service-orders.service'
import { ServiceOrderPublicShapeInterceptor } from './service-order-public-shape.interceptor'
import { ServiceOrderTenantAccessGuard } from './service-order-tenant-access.guard'
import { CreateServiceOrderDto } from './dto/create-service-order.dto'
import { UpdateServiceOrderDto } from './dto/update-service-order.dto'
import { QuotasService } from '../quotas/quotas.service'
import { FinanceService } from '../finance/finance.service'

@Controller('service-orders')
@UseInterceptors(ServiceOrderPublicShapeInterceptor)
@UseGuards(JwtAuthGuard, RolesGuard)
export class ServiceOrdersController {
  constructor(
    private readonly serviceOrders: ServiceOrdersService,
    private readonly quotas: QuotasService,
    private readonly finance: FinanceService,
  ) {}

  @Get()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async list(@Org() orgId: string, @User() user: { role?: string } | undefined, @Query() query: any) {
    const page = await this.serviceOrders.list(orgId, query)
    // §37: the linked charge amount is financial data (§34 rule); status keeps driving the operational workflow.
    if (canReadFinance(user?.role) || !Array.isArray((page as any)?.data)) return page
    return { ...page, data: (page as any).data.map(redactServiceOrderCharge) }
  }

  @Get('assigned')
  @Roles('CONTRACTOR')
  @Header('Cache-Control', 'private, no-store')
  listAssigned(
    @Org() orgId: string,
    @User() user: { personId?: string },
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  ) {
    if (!user.personId) throw new UnauthorizedException()
    return this.serviceOrders.listAssigned(orgId, user.personId, page)
  }

  @Get('assigned/:id')
  @Roles('CONTRACTOR')
  @Header('Cache-Control', 'private, no-store')
  getAssigned(
    @Org() orgId: string,
    @User() user: { personId?: string },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    if (!user.personId) throw new UnauthorizedException()
    return this.serviceOrders.getAssigned(orgId, user.personId, id)
  }

  @Get(':id')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async get(@Org() orgId: string, @User() user: { role?: string } | undefined, @Param('id') id: string) {
    const order = await this.serviceOrders.get(orgId, id)
    return canReadFinance(user?.role) ? order : redactServiceOrderCharge(order as any)
  }

  @Post()
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  async create(
    @Org() orgId: string,
    @User() user: any,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Body() body: CreateServiceOrderDto,
  ) {
    await this.quotas.validateQuota(orgId, 'CREATE_SERVICE_ORDER')

    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.serviceOrders.create({
      orgId,
      createdBy: actorUserId,
      personId: actorPersonId,
      customerId: body.customerId,
      title: body.title,
      description: body.description,
      priority: body.priority,
      scheduledFor: body.scheduledFor,
      appointmentId: body.appointmentId,
      assignedToPersonId: body.assignedToPersonId,
      amountCents: body.amountCents,
      dueDate: body.dueDate,
      idempotencyKey: body.idempotencyKey ?? idempotencyKeyHeader,
    })
  }

  @Patch(':id')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  @UseGuards(ServiceOrderTenantAccessGuard)
  update(
    @Org() orgId: string,
    @User() user: any,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: UpdateServiceOrderDto,
  ) {
    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.serviceOrders.update({
      orgId,
      updatedBy: actorUserId,
      personId: actorPersonId,
      id,
      data: body as any,
      idempotencyKey: body.idempotencyKey ?? idempotencyKeyHeader,
    })
  }

  /**
   * POST /service-orders/:id/generate-charge
   * Gera cobrança manualmente para uma OS finalizada (DONE).
   * Útil quando a geração automática falhou ou foi pulada.
   * Idempotente: se já existe cobrança para a OS, atualiza se necessário.
   */
  @Post(':id/generate-charge')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER')
  async generateCharge(
    @Org() orgId: string,
    @User() user: any,
    @Param('id') id: string,
  ) {
    const actorUserId = user?.userId ?? null

    const os = await this.serviceOrders.get(orgId, id)

    return this.finance.ensureChargeForServiceOrderDone({
      orgId,
      serviceOrderId: id,
      customerId: os?.customerId ?? undefined,
      amountCents: os?.amountCents ?? 0,
      dueDate: os?.dueDate ?? null,
      actorUserId,
    })
  }
}
