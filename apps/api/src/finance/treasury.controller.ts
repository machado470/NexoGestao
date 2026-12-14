import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { OperationalStateGuard } from '../people/operational-state.guard'
import { TreasuryService } from './treasury.service'
import { TreasuryAccountDto, TreasuryPayablesDto, TreasuryTransferDto, TreasuryPaymentDto, TreasuryReversalDto } from './treasury.dto'

// Closed by design in V9 Lote 4. No request parameter, environment variable or tenant
// preference can enable writes. A subsequent reviewed release must validate reversals,
// lifecycle/retention and transactional commercial admission before opening this gate.
export function assertTreasuryWritesAvailable(): never {
  throw new ForbiddenException('Tesouraria em conferência: novos lançamentos ainda não estão habilitados.')
}

export function treasuryPage(value?: string): number {
  if (value === undefined) return 1
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value) || Number(value) > 100000) {
    throw new BadRequestException('Página inválida.')
  }
  return Number(value)
}

@Controller('finance/treasury')
@UseGuards(JwtAuthGuard, RolesGuard, OperationalStateGuard)
@Roles('ADMIN', 'MANAGER')
export class TreasuryController {
  constructor(private readonly treasury: TreasuryService) {}

  private actor(orgId: string, user: { sub?: string; userId?: string } | null | undefined) {
    const actorUserId = user?.userId ?? user?.sub
    if (!orgId || !actorUserId) throw new UnauthorizedException()
    return { orgId, actorUserId }
  }

  @Get('overview')
  async overview(@Org() orgId: string, @User() user: {sub?:string; userId?:string},
    @Query('accountPage') accountPage?: string, @Query('payablePage') payablePage?: string,
    @Query('movementPage') movementPage?: string) {
    const data = await this.treasury.overview(this.actor(orgId,user), {
      accountPage: treasuryPage(accountPage), payablePage: treasuryPage(payablePage), movementPage: treasuryPage(movementPage),
    })
    return { ...data, writesEnabled: false as const }
  }

  @Post('accounts')
  createAccount(@Body() _body: TreasuryAccountDto) {
    return assertTreasuryWritesAvailable()
  }

  @Post('payables')
  createPayables(@Body() _body: TreasuryPayablesDto) {
    return assertTreasuryWritesAvailable()
  }

  @Post('transfers')
  transfer(@Body() _body: TreasuryTransferDto) {
    return assertTreasuryWritesAvailable()
  }

  @Post('reversals')
  @Roles('ADMIN')
  reverseMovement(@Body() _body: TreasuryReversalDto) {
    return assertTreasuryWritesAvailable()
  }

  @Post('payable-payments')
  payPayable(@Body() _body: TreasuryPaymentDto) {
    return assertTreasuryWritesAvailable()
  }
}
