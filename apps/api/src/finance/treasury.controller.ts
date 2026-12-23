import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { OperationalStateGuard } from '../people/operational-state.guard'
import { TreasuryService, TreasuryWriteAdmission } from './treasury.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'
import { TreasuryAccountDto, TreasuryPayablesDto, TreasuryTransferDto, TreasuryPaymentDto, TreasuryReversalDto } from './treasury.dto'

import { treasuryWritesReleased } from './treasury-release'

// Versioned release gate (treasury-release.ts): no request, environment variable or tenant preference can activate it.
// Keep closed until metering, lifecycle, source integration and authenticated QA are approved.
export function assertTreasuryWritesAvailable(): void {
  if (!treasuryWritesReleased()) throw new ForbiddenException('Tesouraria em conferência: novos lançamentos ainda não estão habilitados.')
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
  constructor(private readonly treasury: TreasuryService, private readonly commercial: CommercialPolicyService) {}

  private admission(orgId: string): TreasuryWriteAdmission {
    return {
      lock: tx => this.commercial.lockMeterInTransaction(tx, orgId, 'finance_critical_actions'),
      assert: tx => this.commercial.assertMeterInTransaction(tx, orgId, 'finance_critical_actions'),
    }
  }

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
    return { ...data, writesEnabled: treasuryWritesReleased() }
  }

  @Get('sources')
  sources(@Org() orgId: string, @User() user: {sub?:string; userId?:string},
    @Query('receiptPage') receiptPage?: string, @Query('expensePage') expensePage?: string) {
    return this.treasury.sourceReview(this.actor(orgId,user), {
      receiptPage: treasuryPage(receiptPage), expensePage: treasuryPage(expensePage),
    })
  }

  @Get('cash-flow')
  cashFlow(@Org() orgId: string, @User() user: {sub?:string; userId?:string},
    @Query('currency') currency?: string, @Query('accountId') accountId?: string,
    @Query('historyDays') historyDays?: string, @Query('forecastDays') forecastDays?: string) {
    const period = (value: string | undefined, allowed: string[], fallback: number) => {
      if (value === undefined) return fallback
      if (!allowed.includes(value)) throw new BadRequestException('Período inválido.')
      return Number(value)
    }
    return this.treasury.cashFlow(this.actor(orgId,user), {
      currency, accountId, historyDays: period(historyDays,['30','90','180'],30),
      forecastDays: period(forecastDays,['30','60','90'],30),
    })
  }

  @Post('accounts')
  createAccount(@Body() body: TreasuryAccountDto, @Org() orgId: string, @User() user: {sub?:string; userId?:string}) {
    assertTreasuryWritesAvailable()
    return this.treasury.createAccount(this.actor(orgId,user), body, this.admission(orgId))
      .then(result => ({ ok: true, data: { ids: [result.id] } }))
  }

  @Post('payables')
  createPayables(@Body() body: TreasuryPayablesDto, @Org() orgId: string, @User() user: {sub?:string; userId?:string}) {
    assertTreasuryWritesAvailable()
    return this.treasury.createPayables(this.actor(orgId,user), body, this.admission(orgId))
      .then(result => ({ ok: true, data: { ids: result.map(row => row.id) } }))
  }

  @Post('transfers')
  transfer(@Body() body: TreasuryTransferDto, @Org() orgId: string, @User() user: {sub?:string; userId?:string}) {
    assertTreasuryWritesAvailable()
    return this.treasury.transfer(this.actor(orgId,user), body, this.admission(orgId))
      .then(result => ({ ok: true, data: { ids: [result.id] } }))
  }

  @Post('reversals')
  @Roles('ADMIN')
  reverseMovement(@Body() body: TreasuryReversalDto, @Org() orgId: string, @User() user: {sub?:string; userId?:string}) {
    assertTreasuryWritesAvailable()
    return this.treasury.reverseMovement(this.actor(orgId,user), body, this.admission(orgId))
      .then(result => ({ ok: true, data: { ids: [result.id] } }))
  }

  @Post('payable-payments')
  payPayable(@Body() body: TreasuryPaymentDto, @Org() orgId: string, @User() user: {sub?:string; userId?:string}) {
    assertTreasuryWritesAvailable()
    return this.treasury.payPayable(this.actor(orgId,user), body, this.admission(orgId))
      .then(result => ({ ok: true, data: { ids: [result.id] } }))
  }
}
