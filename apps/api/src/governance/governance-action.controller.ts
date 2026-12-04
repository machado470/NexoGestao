import { Body, Controller, ForbiddenException, Post, UseGuards } from '@nestjs/common'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { canReadFinance } from '../auth/finance-roles'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { GovernanceActionService } from './governance-action.service'

type AuthUser = {
  id?: string
  userId?: string
  sub?: string
  personId?: string
  role?: string
} | null | undefined

@Controller('governance/actions')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
export class GovernanceActionController {
  constructor(private readonly actionEngine: GovernanceActionService) {}

  @Post('execute')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  async executeAction(
    @Org() orgId: string,
    @User() user: AuthUser,
    @Body()
    body: {
      id: string
      type: 'charge' | 'message' | 'assignment' | 'schedule'
      label: string
      description: string
      execute?: unknown
      requiresConfirmation?: boolean
      context: Record<string, unknown>
    },
  ) {
    // §34: charge actions (WhatsApp payment reminder) follow `POST /finance/charges/:id/remind` (ADMIN/MANAGER); STAFF
    // could send them through this route before.
    if ((body?.type === 'charge' || String(body?.id ?? '').startsWith('charge.')) && !canReadFinance(user?.role)) {
      throw new ForbiddenException('Ações de cobrança exigem perfil financeiro (administrador ou gerente).')
    }
    const actorUserId = user?.id ?? user?.userId ?? user?.sub ?? null
    return this.actionEngine.execute(
      {
        orgId,
        userId: actorUserId,
        personId: user?.personId ?? null,
      },
      body,
    )
  }
}
