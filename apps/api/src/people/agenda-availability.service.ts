import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { agendaCivilDay, calculateAgendaAvailability } from './agenda-availability'

const MAX_DAY_RECORDS = 10_000

@Injectable()
export class AgendaAvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async getDay(orgId: string, personId: string, date: string) {
    return this.prisma.$transaction(async tx => {
      const org = await tx.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
      if (!org) throw new NotFoundException('Organização não encontrada.')
      const person = await tx.person.findFirst({ where: { id: personId, orgId }, select: { id: true, active: true, weeklyWorkSchedule: true } })
      if (!person) throw new NotFoundException('Pessoa não encontrada.')
      const day = agendaCivilDay(date, org.timezone)
      const overlap = { startsAt: { lt: new Date(day.end) }, endsAt: { gt: new Date(day.start) } }
      const [appointments, exceptions] = person.active && person.weeklyWorkSchedule !== null ? await Promise.all([
        tx.appointment.findMany({
          where: { orgId, assignedToPersonId: person.id, status: { not: 'CANCELED' }, ...overlap },
          select: { startsAt: true, endsAt: true }, take: MAX_DAY_RECORDS + 1,
        }),
        tx.personAvailabilityException.findMany({
          where: { orgId, personId: person.id, ...overlap },
          select: { startsAt: true, endsAt: true }, take: MAX_DAY_RECORDS + 1,
        }),
      ]) : [[], []]
      if (appointments.length > MAX_DAY_RECORDS || exceptions.length > MAX_DAY_RECORDS)
        throw new ServiceUnavailableException('Não foi possível calcular a disponibilidade completa deste dia.')
      return { personId: person.id, ...calculateAgendaAvailability({ day, active: person.active, schedule: person.weeklyWorkSchedule, appointments, exceptions }) }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  }
}
