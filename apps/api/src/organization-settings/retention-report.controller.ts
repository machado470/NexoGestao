import { Controller, Get, Request, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { RetentionReportService } from './retention-report.service'

/** F2 · Lote 12.1 — relatório de retenção da própria empresa, somente leitura, para o administrador. */
@Controller('organization-settings/retention-report')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN')
export class RetentionReportController {
  constructor(private readonly retention: RetentionReportService) {}

  @Get()
  report(@Request() req: any) {
    return this.retention.report(req.user.orgId)
  }
}
