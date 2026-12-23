import { zonedDayBounds } from '../common/zoned-day'
import { agendaCivilDay, calculateAgendaAvailability } from '../people/agenda-availability'

/**
 * F2 · Lote 8 — disponibilidade real do responsável ao marcar ou remarcar.
 * Usa a mesma jornada semanal e as mesmas ausências da leitura de disponibilidade (people/agenda-availability).
 * - Sem jornada configurada: não restringe (comportamento anterior; a tela avisa que a jornada não está definida).
 * - Pessoa inativa, ausência registrada ou horário fora da jornada (inclui intervalos): recusa.
 * Conflito com outra visita do mesmo responsável continua com a restrição do banco (Appointment_no_overlap_per_responsible).
 */
export type AvailabilityVerdict =
  | { ok: true; reason: 'READY' | 'UNCONFIGURED' }
  | { ok: false; reason: 'INACTIVE' | 'ABSENCE' | 'OFF_HOURS' | 'INVALID_SCHEDULE' | 'AMBIGUOUS_CIVIL_TIME' }

/** Motivo de recusa, incluindo a capacidade diária avaliada pelo serviço de agenda. */
export type AvailabilityReason = Exclude<AvailabilityVerdict['reason'], 'READY' | 'UNCONFIGURED'> | 'CAPACITY_REACHED'

export const AVAILABILITY_MESSAGES: Record<Exclude<AvailabilityVerdict['reason'], 'READY' | 'UNCONFIGURED'>, string> = {
  INACTIVE: 'O responsável está inativo.',
  ABSENCE: 'O responsável tem uma ausência registrada nesse horário.',
  OFF_HOURS: 'O horário está fora da jornada do responsável (inclui intervalos).',
  INVALID_SCHEDULE: 'A jornada do responsável está inválida. Revise o cadastro da pessoa.',
  AMBIGUOUS_CIVIL_TIME: 'O horário cai numa mudança de fuso. Escolha outro horário.',
}

const DAY = 86_400_000

function civilDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant)
}

export function evaluateAvailability(input: {
  timezone: string
  active: boolean
  schedule: unknown
  startsAt: Date
  endsAt: Date
  exceptions: Array<{ startsAt: Date; endsAt: Date }>
}): AvailabilityVerdict {
  if (!input.active) return { ok: false, reason: 'INACTIVE' }
  if (input.schedule === null || input.schedule === undefined) return { ok: true, reason: 'UNCONFIGURED' }
  const start = input.startsAt.getTime(), end = input.endsAt.getTime()
  const first = civilDate(input.startsAt, input.timezone)
  const last = civilDate(new Date(end - 1), input.timezone)
  let date = first
  for (let guard = 0; guard < 31; guard++) {
    const day = agendaCivilDay(date, input.timezone)
    const result = calculateAgendaAvailability({ day, active: true, schedule: input.schedule, appointments: [], exceptions: input.exceptions })
    if (result.status === 'UNCONFIGURED') return { ok: true, reason: 'UNCONFIGURED' }
    if (result.status === 'INVALID_SCHEDULE' || result.status === 'AMBIGUOUS_CIVIL_TIME') return { ok: false, reason: result.status }
    if (result.status !== 'READY') return { ok: false, reason: 'OFF_HOURS' }
    const s = Math.max(start, day.start), e = Math.min(end, day.end)
    if (s < e) {
      const covered = result.free.some(span => new Date(span.startsAt).getTime() <= s && new Date(span.endsAt).getTime() >= e)
      if (!covered) {
        const hitsAbsence = result.unavailable.some(span => new Date(span.startsAt).getTime() < e && new Date(span.endsAt).getTime() > s)
        return { ok: false, reason: hitsAbsence ? 'ABSENCE' : 'OFF_HOURS' }
      }
    }
    if (date === last) return { ok: true, reason: 'READY' }
    date = new Date(new Date(`${date}T12:00:00.000Z`).getTime() + DAY).toISOString().slice(0, 10)
  }
  return { ok: false, reason: 'OFF_HOURS' } // visita de mais de 31 dias nunca cabe numa jornada
}


export type VisitVerdict = { ok: true } | { ok: false; reason: AvailabilityReason; booked?: number; capacity?: number }

/** Motivo da recusa (sem depender de estreitamento por `ok`, que exige strictNullChecks). */
export function verdictReason(verdict: VisitVerdict): AvailabilityReason | null {
  return verdict.ok ? null : (verdict as { reason: AvailabilityReason }).reason
}

/**
 * F2 · Lote 8/9 — avalia visitas de um responsável: jornada, ausências e capacidade diária (contando as visitas do
 * próprio lote no mesmo dia). Com `db` sendo a transação que travou a pessoa, a capacidade é segura contra
 * marcações simultâneas. Devolve `null` se a pessoa não pertence à empresa.
 */
export async function assessResponsibleVisits(db: any, orgId: string, personId: string, visits: Array<{ startsAt: Date; endsAt: Date }>, excludeIds: string[] = []) {
  if (!visits.length) return { results: [] as VisitVerdict[], capacity: null as number | null }
  const from = new Date(Math.min(...visits.map(v => v.startsAt.getTime())))
  const to = new Date(Math.max(...visits.map(v => v.endsAt.getTime())))
  const [org, person, exceptions] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { timezone: true } }),
    db.person.findFirst({ where: { id: personId, orgId }, select: { active: true, weeklyWorkSchedule: true, dailyAppointmentCapacity: true } }),
    db.personAvailabilityException.findMany({
      where: { orgId, personId, startsAt: { lt: to }, endsAt: { gt: from } },
      select: { startsAt: true, endsAt: true },
      take: 500,
    }),
  ])
  if (!org || !person) return null
  const capacity: number | null = person.dailyAppointmentCapacity && person.dailyAppointmentCapacity > 0 ? person.dailyAppointmentCapacity : null
  const bookedByDay = new Map<string, number>()
  const results: VisitVerdict[] = []
  for (const visit of visits) {
    const verdict = evaluateAvailability({ timezone: org.timezone, active: person.active, schedule: person.weeklyWorkSchedule, startsAt: visit.startsAt, endsAt: visit.endsAt, exceptions })
    if (!verdict.ok) { results.push({ ok: false, reason: (verdict as { reason: AvailabilityReason }).reason }); continue }
    if (!capacity) { results.push({ ok: true }); continue }
    const day = zonedDayBounds(visit.startsAt, org.timezone)
    const dayKey = day.start.toISOString()
    if (!bookedByDay.has(dayKey)) {
      bookedByDay.set(dayKey, await db.appointment.count({
        where: {
          orgId, assignedToPersonId: personId, status: { not: 'CANCELED' },
          startsAt: { gte: day.start, lt: day.end },
          ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
        },
      }))
    }
    const booked = bookedByDay.get(dayKey)!
    results.push(booked >= capacity ? { ok: false, reason: 'CAPACITY_REACHED', booked, capacity } : { ok: true })
    bookedByDay.set(dayKey, booked + 1) // a visita do lote ocupa a vaga, aceita ou como exceção
  }
  return { results, capacity }
}
