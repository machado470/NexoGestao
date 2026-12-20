import {
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { GovernanceReadService } from './governance-read.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'

/**
 * §34 — before, summary/runs/latest/auto-score had only the JWT guard (any session, CONTRACTOR and deactivated users
 * included) and operational-state used the role aliases. Now: active user of the session's organization on every
 * route; governance reads follow the web `governance:read` (ADMIN/MANAGER/VIEWER); the operational state, shown on the
 * shared dashboard, keeps ADMIN/MANAGER/STAFF/VIEWER (no amounts in it).
 */
@Controller('governance')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER', 'VIEWER')
export class GovernanceReadController {
  constructor(
    private readonly read: GovernanceReadService,
  ) {}

  @Get('summary')
  async summary(@Req() req: any) {
    return this.read.getSummary(req.user.orgId)
  }

  @Get('runs')
  async runs(
    @Req() req: any,
    @Query('limit') limit?: string,
  ) {
    const parsed = Math.trunc(Number(limit ?? 20))
    return this.read.listRuns(
      req.user.orgId,
      Number.isFinite(parsed) ? Math.min(100, Math.max(1, parsed)) : 20,
    )
  }

  @Get('runs/latest')
  async latest(@Req() req: any) {
    return this.read.getLatestRun(req.user.orgId)
  }

  @Get('auto-score')
  async autoScore(@Req() req: any) {
    return this.read.getAutoScore(req.user.orgId)
  }

  @Get('operational-state')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async operationalState(@Req() req: any) {
    return this.read.getOperationalState(req.user.orgId)
  }
}
