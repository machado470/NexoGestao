import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common'
import { Org } from '../auth/decorators/org.decorator'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { ExceptionsService } from './exceptions.service'

// §38: creating an availability exception (vacation/leave/pause) pauses people governance, so it follows the canonical
// route `POST /people/:personId/availability-exceptions` (ADMIN). Before, any authenticated role — VIEWER (read-only,
// 2026-11-08 role separation) and CONTRACTOR included — could create one, even for themselves. The read keeps its access
// (P4, owner decision).
@Controller('exceptions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ExceptionsController {
  constructor(private readonly service: ExceptionsService) {}

  @Get('person/:personId')
  list(@Org() orgId: string, @Param('personId') personId: string) {
    return this.service.listForPerson(orgId, personId)
  }

  @Post()
  @Roles('ADMIN')
  create(
    @Org() orgId: string,
    @Body()
    body: {
      personId: string
      type: 'VACATION' | 'LEAVE' | 'PAUSE'
      reason: string
      startsAt: string
      endsAt: string
    },
  ) {
    return this.service.create({
      ...body,
      orgId,
      startsAt: new Date(body.startsAt),
      endsAt: new Date(body.endsAt),
    })
  }
}
