import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { Roles } from '../auth/decorators/roles.decorator'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { TenantOperationsService } from './tenant-operations.service'
import { TenantOutboxHealthService } from './tenant-outbox-health.service'

type AuthenticatedRequest = Request & { user: { orgId: string } }

@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN')
@Controller('v1/operations')
export class TenantOperationsController {
  constructor(
    private readonly service: TenantOperationsService,
    private readonly outbox: TenantOutboxHealthService,
  ) {}

  @Get('tenant-summary')
  getSummary(@Req() req: AuthenticatedRequest) {
    return this.service.getSummary(req.user.orgId)
  }

  /** ECOM-21: read-only Outbox health of the caller's organization (orgId always from the session). */
  @Get('outbox')
  getOutbox(
    @Req() req: AuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('eventType') eventType?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
  ) {
    return this.outbox.health(req.user.orgId, { from, to, eventType, status, page })
  }
}
