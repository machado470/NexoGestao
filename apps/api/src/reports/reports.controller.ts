import { Controller, Get, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { ReportsService } from './reports.service'

@Controller('reports')
// §35: mesmos dados da governança (execuções, risco e estado de pessoas) → mesma leitura de `/governance/*` (§34).
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER', 'VIEWER')
export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  @Get('executive-report')
  executiveReport(@Req() req: any) {
    if (!req?.user?.orgId) throw new UnauthorizedException()
    return this.service.getExecutiveReport(req.user.orgId)
  }

  @Get('metrics')
  metrics(@Req() req: any, @Query('days') days?: string) {
    if (!req?.user?.orgId) throw new UnauthorizedException()
    const n = days ? Number(days) : undefined
    return this.service.getExecutiveMetrics(
      req.user.orgId,
      Number.isFinite(n) ? n : undefined,
    )
  }
}
