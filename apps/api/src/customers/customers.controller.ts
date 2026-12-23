import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  Res,
  Headers,
} from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'

import { CustomersService } from './customers.service'
import { CustomersOperationalSummaryService } from './customers-operational-summary.service'
import { CreateCustomerDto } from './dto/create-customer.dto'
import { UpdateCustomerDto } from './dto/update-customer.dto'
import { CustomerSummaryPageQueryDto } from './dto/customer-summary-page-query.dto'
import { ListCustomersQueryDto } from './dto/list-customers-query.dto'
import { QuotasService } from '../quotas/quotas.service'
import { canReadFinance } from '../auth/finance-roles'
import { redactCustomerWorkspace, redactOperationalRisk } from '../auth/financial-redaction'

@Controller('customers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly quotas: QuotasService,
    private readonly operationalSummary: CustomersOperationalSummaryService,
  ) {}

  @Get()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async list(@Org() orgId: string, @Query() query: ListCustomersQueryDto) {
    if (query.priority || query.riskState) {
      const summary = await this.operationalSummary.getSummary(orgId)
      const ids = summary.customers.filter(item => (!query.priority || item.priority === query.priority) && (!query.riskState || item.riskState === query.riskState)).map(item => item.customerId)
      return this.customers.list(orgId, query, ids)
    }
    return this.customers.list(orgId, query)
  }

  @Get('export')
  @Roles('ADMIN', 'MANAGER')
  async export(@Org() orgId: string, @Res() res,
    @Query('customerId', new ParseUUIDPipe({ optional: true })) customerId?: string,
    @User() actor?: { userId?: string; sub?: string; personId?: string },
  ) {
    const csv = await this.customers.exportCsv(orgId, customerId, actor?.userId ?? actor?.sub, actor?.personId)
    res.set('Content-Type', 'text/csv')
    res.set('Cache-Control', 'no-store')
    res.attachment(`customers-${orgId}-${Date.now()}.csv`)
    return res.send(csv)
  }

  @Get('operational-summary/page')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async operationalSummaryPage(@Org() orgId: string, @User() user: { role?: string } | undefined, @Query() query: CustomerSummaryPageQueryDto) {
    const summary = await this.operationalSummary.getSummaryPage(orgId, query.customerIds ?? [])
    // §37: overdue amounts in the risk factors are financial data (§34 rule).
    return canReadFinance(user?.role) ? summary : redactOperationalRisk(summary)
  }

  @Get('operational-summary')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async operationalSummaryForPortfolio(@Org() orgId: string, @User() user: { role?: string } | undefined) {
    const summary = await this.operationalSummary.getSummary(orgId)
    return canReadFinance(user?.role) ? summary : redactOperationalRisk(summary)
  }

  /** F2 · Lote 10: possíveis duplicados (mesmo CPF/CNPJ ou mesmo nome) para revisão; somente leitura. */
  @Get('duplicates')
  @Roles('ADMIN', 'MANAGER')
  duplicates(@Org() orgId: string) {
    return this.customers.duplicates(orgId)
  }

  @Get(':id')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  get(@Org() orgId: string, @Param('id') id: string) {
    return this.customers.get(orgId, id)
  }

  @Get(':id/workspace')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async workspace(@Org() orgId: string, @User() user: { role?: string } | undefined, @Param('id') id: string) {
    const workspace = await this.customers.workspace(orgId, id)
    // §37 (G7/AUD-36): charges, total spent and timeline amounts only for finance readers (ADMIN/MANAGER), as in §34.
    return canReadFinance(user?.role) ? workspace : redactCustomerWorkspace(workspace)
  }

  @Post()
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  async create(
    @Org() orgId: string,
    @User() user: any,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Body() body: CreateCustomerDto,
  ) {
    // Validar quota antes de criar
    await this.quotas.validateQuota(orgId, 'CREATE_CUSTOMER')

    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.customers.create({
      orgId,
      createdBy: actorUserId,
      personId: actorPersonId,
      name: body.name,
      phone: body.phone,
      email: body.email,
      notes: body.notes,
      cpfCnpj: body.cpfCnpj,
      address: body.address,
      idempotencyKey: body.idempotencyKey ?? idempotencyKeyHeader,
    })
  }

  @Patch(':id')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  update(
    @Org() orgId: string,
    @User() user: any,
    @Param('id') id: string,
    @Body() body: UpdateCustomerDto,
  ) {
    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.customers.update({
      orgId,
      updatedBy: actorUserId,
      personId: actorPersonId,
      id,
      data: body,
    })
  }
}
