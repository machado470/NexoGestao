import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Headers,
} from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'

import { AppointmentsService } from './appointments.service'
import { CreateAppointmentDto } from './dto/create-appointment.dto'
import { AppointmentSeriesPreviewDto, CreateAppointmentSeriesDto, CancelAppointmentSeriesDto, RescheduleAppointmentSeriesDto } from './dto/appointment-series-preview.dto'
import { UpdateAppointmentDto } from './dto/update-appointment.dto'
import { Throttle } from '@nestjs/throttler'
import { QuotasService } from '../quotas/quotas.service'

@Controller('appointments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AppointmentsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly quotas: QuotasService,
  ) {}

  @Get()
  // Listas e grade são reconsultadas após edições e mudanças de período/filtro.
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  list(@Org() orgId: string, @Query() query: any) {
    if (query?.summary === 'counts') return this.appointments.countsByStatus(orgId, query.from, query.to)
    return this.appointments.list(orgId, query)
  }

  @Get(':id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  get(@Org() orgId: string, @Param('id') id: string) {
    return this.appointments.get(orgId, id)
  }

  @Post('series/preview')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  previewSeries(@Org() orgId: string, @Body() body: AppointmentSeriesPreviewDto) {
    return this.appointments.previewSeries(orgId, body)
  }

  @Post('series')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  createSeries(@Org() orgId: string, @User() user: any, @Body() body: CreateAppointmentSeriesDto) {
    return this.appointments.createSeries(
      orgId, { userId: user?.userId ?? null, personId: user?.personId ?? null, role: user?.role ?? null }, body,
      () => this.quotas.validateQuota(orgId, 'CREATE_APPOINTMENT', body.count),
    )
  }

  @Post()
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  async create(
    @Org() orgId: string,
    @User() user: any,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Body() body: CreateAppointmentDto,
  ) {
    await this.quotas.validateQuota(orgId, 'CREATE_APPOINTMENT')

    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.appointments.create({
      orgId,
      createdBy: actorUserId,
      personId: actorPersonId,
      customerId: body.customerId,
      assignedToPersonId: body.assignedToPersonId,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      status: body.status as any,
      notes: body.notes,
      idempotencyKey: body.idempotencyKey ?? idempotencyKeyHeader,
      allowOutsideAvailability: body.allowOutsideAvailability === true,
      actorRole: user?.role ?? null,
    })
  }

  @Patch(':id/series/following')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  rescheduleSeries(@Org() orgId: string, @User() user: any, @Param('id') id: string, @Body() body: RescheduleAppointmentSeriesDto) {
    return this.appointments.rescheduleSeries(
      orgId, id, { userId: user?.userId ?? null, personId: user?.personId ?? null, role: user?.role ?? null }, body,
    )
  }

  @Patch(':id/series/following/cancel')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  cancelSeries(@Org() orgId: string, @User() user: any, @Param('id') id: string, @Body() body: CancelAppointmentSeriesDto) {
    return this.appointments.cancelSeries(
      orgId, id, { userId: user?.userId ?? null, personId: user?.personId ?? null, role: user?.role ?? null }, body.expectedUpdatedAt,
    )
  }

  @Patch(':id')
  @Roles('ADMIN', 'MANAGER', 'STAFF')
  update(
    @Org() orgId: string,
    @User() user: any,
    @Param('id') id: string,
    @Body() body: UpdateAppointmentDto,
  ) {
    const actorUserId = user?.userId ?? null
    const actorPersonId = user?.personId ?? null

    return this.appointments.update({
      orgId,
      updatedBy: actorUserId,
      personId: actorPersonId,
      id,
      data: body as any,
      actorRole: user?.role ?? null,
    })
  }
}
