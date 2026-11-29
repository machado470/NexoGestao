import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { DashboardService } from './dashboard.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'

import { User } from '../auth/decorators/user.decorator'

@Controller('dashboard')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /**
   * GET /dashboard/metrics
   * Retorna métricas operacionais gerais
   */
  @Get('metrics')
  @UseGuards(ActiveUserGuard)
  @Roles('ADMIN', 'OPERADOR', 'FINANCEIRO')
  async getMetrics(@Org() orgId: string) {
    return this.dashboard.getMetrics(orgId)
  }

  @Get('history')
  @UseGuards(ActiveUserGuard)
  @Roles('ADMIN', 'OPERADOR', 'FINANCEIRO')
  getHistory(@Org() orgId: string, @User() user: { role: string }, @Query('days') days = '30') {
    const period = days === '30' ? 30 : days === '60' ? 60 : days === '90' ? 90 : null
    if (period === null) throw new BadRequestException('Período inválido')
    const includeFinance = ['ADMIN', 'MANAGER', 'FINANCEIRO'].includes(user.role)
    return this.dashboard.getHistory(orgId, period, includeFinance)
  }

  /**
   * GET /dashboard/alerts
   * Retorna alertas operacionais: ordens atrasadas, cobranças vencidas, serviços do dia
   */
  @Get('alerts')
  @UseGuards(ActiveUserGuard)
  @Roles('ADMIN', 'OPERADOR', 'FINANCEIRO')
  async getAlerts(@Org() orgId: string) {
    return this.dashboard.getAlerts(orgId)
  }

  @Get('executive-pipeline')
  @UseGuards(ActiveUserGuard)
  @Roles('ADMIN', 'OPERADOR', 'FINANCEIRO')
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
