import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common'
import { Org } from '../auth/decorators/org.decorator'
import { Roles } from '../auth/decorators/roles.decorator'
import { RolesGuard } from '../auth/guards/roles.guard'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { canReadFinance } from '../auth/finance-roles'
import { redactOperationalRisk } from '../auth/financial-redaction'
import { RiskService } from './risk.service'

@Controller('risk')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RiskController {
  constructor(private readonly risk: RiskService) {}

  @Get('people/:personId')
  async getPersonRisk(
    @Org() orgId: string,
    @Param('personId') personId: string,
  ) {
    return this.risk.getPersonRiskExplanation(personId, orgId)
  }

  /**
   * §37: customer risk is customer data — same roles as every `/customers` read (CONTRACTOR never reads customers) —
   * and its overdue amount is financial data (§34 rule: only ADMIN/MANAGER).
   */
  @Get('customers/:customerId')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async getCustomerRisk(
    @Req() req: any,
    @Param('customerId') customerId: string,
  ) {
    const risk = await this.risk.getCustomerOperationalRisk(
      req.user.orgId,
      customerId,
    )
    return canReadFinance(req.user?.role) ? risk : redactOperationalRisk(risk)
  }
}
