import { Controller, Get, Req, UnauthorizedException, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { ExecutiveDashboardService } from './executive-dashboard.service'

@Controller('reports/executive')
// §35: mesmos dados da governança (execuções, risco e estado de pessoas) → mesma leitura de `/governance/*` (§34).
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER', 'VIEWER')
export class ExecutiveDashboardController {
  constructor(private readonly dashboard: ExecutiveDashboardService) {}

  @Get()
  overview(@Req() req: any) {
    if (!req?.user?.orgId) throw new UnauthorizedException()
    return this.dashboard.getOverview(req.user.orgId)
  }
}
