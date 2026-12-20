import { BadRequestException, Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { DashboardService } from './dashboard.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'

import { User } from '../auth/decorators/user.decorator'
import { canReadFinance } from '../auth/finance-roles'
import { redactFinancialAlerts, redactFinancialMetrics } from './financial-redaction'

type SessionUser = { role: string }

/**
 * §34 — explicit canonical roles (was ADMIN + the former role aliases, i.e. ADMIN/MANAGER/STAFF/VIEWER) and the
 * active-user check on every route; financial data only for ADMIN/MANAGER. The organization always comes from the session.
 */
@Controller('dashboard')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /**
   * GET /dashboard/metrics
   * Retorna métricas operacionais gerais
   */
  @Get('metrics')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async getMetrics(@Org() orgId: string, @User() user: SessionUser, @Query('view') view?: string) {
    if (view === 'operations') return this.dashboard.operationalCounts(orgId)
    const metrics = await this.dashboard.getMetrics(orgId)
    return canReadFinance(user?.role) ? metrics : redactFinancialMetrics(metrics)
  }

  /**
   * GET /dashboard/kpi-comparison — V5: equivalent-period comparisons for the dashboard indicators
   * (new customers and service orders month-to-date vs. previous month, same elapsed time) and the
   * active/overdue service-order snapshot over the same population. No financial values.
   */
  @Get('kpi-comparison')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  getKpiComparison(@Org() orgId: string) {
    return this.dashboard.getKpiComparison(orgId)
  }

  /**
   * GET /dashboard/performance?days=7|30|90 — V5: payments registered per civil day and the
   * previous equivalent window. Financial data: finance reader roles only.
   */
  @Get('performance')
  @Roles('ADMIN', 'MANAGER')
  getPerformance(@Org() orgId: string, @User() user: SessionUser, @Query('days') days = '30') {
    if (!canReadFinance(user?.role)) throw new ForbiddenException('Acesso financeiro necessário')
    const period = days === '7' ? 7 : days === '30' ? 30 : days === '90' ? 90 : null
    if (period === null) throw new BadRequestException('Período inválido')
    return this.dashboard.getPerformance(orgId, period)
  }

  @Get('history')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  getHistory(@Org() orgId: string, @User() user: SessionUser, @Query('days') days = '30') {
    const period = days === '30' ? 30 : days === '60' ? 60 : days === '90' ? 90 : null
    if (period === null) throw new BadRequestException('Período inválido')
    return this.dashboard.getHistory(orgId, period, canReadFinance(user?.role))
  }

  /**
   * GET /dashboard/alerts
   * Retorna alertas operacionais: ordens atrasadas, cobranças vencidas, serviços do dia
   */
  @Get('alerts')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async getAlerts(@Org() orgId: string, @User() user: SessionUser, @Query('totals') totals?: string) {
    // `operationalQueueTotals` só vai para quem pede: a Web publicada antes dele recusa campo
    // desconhecido, e na promoção ela conversa por alguns minutos com esta API.
    const { operationalQueueTotals, ...rest } = await this.dashboard.getAlerts(orgId)
    const alerts = totals === '1' ? { ...rest, operationalQueueTotals } : rest
    return canReadFinance(user?.role) ? alerts : redactFinancialAlerts(alerts)
  }

  // Volumes only (no amounts): every role that sees the dashboard.
  @Get('executive-pipeline')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async getExecutivePipeline(@Org() orgId: string) {
    return this.dashboard.getExecutivePipeline(orgId)
  }

  /**
   * GET /dashboard/revenue
   * Retorna dados de faturamento por período (últimos 12 meses)
   */
  @Get('revenue')
  @Roles('ADMIN')
  async getRevenue(@Org() orgId: string) {
    return this.dashboard.getRevenueData(orgId)
  }

  /**
   * GET /dashboard/growth
   * Retorna crescimento de clientes por mês (últimos 12 meses)
   */
  @Get('growth')
  @Roles('ADMIN')
  async getGrowth(@Org() orgId: string) {
    return this.dashboard.getCustomerGrowth(orgId)
  }

  /**
   * GET /dashboard/service-orders-status
   * Retorna status detalhado das ordens de serviço
   */
  @Get('service-orders-status')
  @Roles('ADMIN')
  async getServiceOrdersStatus(@Org() orgId: string) {
    return this.dashboard.getServiceOrdersStatus(orgId)
  }

  /**
   * GET /dashboard/charges-status
   * Retorna status detalhado das cobranças
   */
  @Get('charges-status')
  @Roles('ADMIN')
  async getChargesStatus(@Org() orgId: string) {
    return this.dashboard.getChargesStatus(orgId)
  }
}
