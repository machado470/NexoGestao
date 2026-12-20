import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { TimelineService } from './timeline.service'
import { Org } from '../auth/decorators/org.decorator'
import { TimelineQueryDto } from './dto/timeline-query.dto'
import { User } from '../auth/decorators/user.decorator'
import { canReadFinance } from '../auth/finance-roles'
import { redactTimelineFinance } from './timeline.presenter'

type SessionUser = { role?: string }

/** §36 (G6): amounts in event metadata only for finance readers (ADMIN/MANAGER), as on the dashboard (§34). */
@Controller('timeline')
@UseGuards(JwtAuthGuard)
export class TimelineController {
  constructor(private readonly timeline: TimelineService) {}

  @Get()
  async listByOrg(@Org() orgId: string, @User() user: SessionUser, @Query() query: TimelineQueryDto) {
    const data = redactTimelineFinance(await this.timeline.listByOrg(orgId, query), canReadFinance(user?.role))
    return { ok: true, data }
  }

  @Get('customers/:customerId')
  async listByCustomer(
    @Org() orgId: string,
    @User() user: SessionUser,
    @Param('customerId') customerId: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.timeline.listByCustomerInOrg(
      orgId,
      customerId,
      limit ? Number(limit) : 100,
    )
    return { ok: true, data: redactTimelineFinance(data, canReadFinance(user?.role)) }
  }

  @Get('service-orders/:serviceOrderId')
  async listByServiceOrder(
    @Org() orgId: string,
    @User() user: SessionUser,
    @Param('serviceOrderId') serviceOrderId: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.timeline.listByServiceOrderInOrg(
      orgId,
      serviceOrderId,
      limit ? Number(limit) : 100,
    )
    return { ok: true, data: redactTimelineFinance(data, canReadFinance(user?.role)) }
  }
}
