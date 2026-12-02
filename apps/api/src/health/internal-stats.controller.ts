import { Controller, ForbiddenException, Get, Query, Request, UseGuards } from '@nestjs/common'
import { QueueMetricsExporterService } from '../common/metrics/queue-metrics-exporter.service'
import { QueueService } from '../queue/queue.service'
import { WhatsAppObservabilityService } from '../common/metrics/whatsapp-observability.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { OperationalDiagnosticsService } from './operational-diagnostics.service'
import { FINANCE_READER_ROLES, OperationalSignalsService } from './operational-signals.service'
import { QueueObservabilityService } from '../common/metrics/queue-observability.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'

@Controller('internal')
export class InternalStatsController {
  constructor(
    private readonly queueService: QueueService,
    private readonly waMetrics: WhatsAppObservabilityService,
    private readonly operationalDiagnosticsService: OperationalDiagnosticsService,
    private readonly operationalSignalsService: OperationalSignalsService,
    private readonly queueObservability: QueueObservabilityService,
    private readonly queueMetricsExporter: QueueMetricsExporterService,
  ) {}

  @UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('stats')
  async stats(@Request() req: any) {
    return {
      orgId: req.user.orgId,
      scope: 'organization',
      infrastructureMetrics: {
        available: false,
        reason: 'Métricas globais não são disponibilizadas a administradores de organização.',
      },
    }
  }


  @UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('metrics')
  metrics() {
    // The exporter aggregates process-wide queues and has no tenant filter.
    void this.queueMetricsExporter
    throw new ForbiddenException('Telemetria global da plataforma não está disponível para usuários de organização.')
  }
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('diagnostics/operational')
  async operationalDiagnostics(@Request() req: any, @Query('limit') limit?: string) {
    const parsedLimit = Number(limit ?? 100)
    return this.operationalDiagnosticsService.runForOrg(req.user.orgId, Number.isFinite(parsedLimit) ? parsedLimit : 100)
  }

  // §33 — explicit canonical roles (the OPERADOR/FINANCEIRO aliases resolved to MANAGER/STAFF/VIEWER); CONTRACTOR has
  // no access. The organization always comes from the authenticated session; financial signals only for ADMIN/MANAGER.
  @UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Get('operational-signals')
  async operationalSignals(@Request() req: any, @Query('limit') limit?: string) {
    const parsedLimit = Number(limit ?? 20)
    return this.operationalSignalsService.listForOrg(req.user.orgId, Number.isFinite(parsedLimit) ? parsedLimit : 20, { finance: FINANCE_READER_ROLES.has(req.user.role) })
  }

  @UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Get('operational-signals/next-best-action')
  async nextBestAction(@Request() req: any) {
    return this.operationalSignalsService.getNextBestAction(req.user.orgId, { finance: FINANCE_READER_ROLES.has(req.user.role) })
  }
}
