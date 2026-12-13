import { BadRequestException } from '@nestjs/common'
import { zonedDayBounds } from '../common/zoned-day'
import { normalizeWeeklyWorkSchedule } from './person-weekly-work-schedule'

export type TimeRange = { startsAt: Date; endsAt: Date }
type Span = { start: number; end: number }
const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Resolve a requested civil date without assuming the server's timezone. */
export function agendaCivilDay(date: string, timezone: string) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('Informe a data no formato AAAA-MM-DD.')
  const nominal = new Date(date + 'T00:00:00.000Z')
  if (!Number.isFinite(nominal.getTime()) || nominal.toISOString().slice(0, 10) !== date || nominal.getUTCFullYear() < 2000 || nominal.getUTCFullYear() > 2100)
    throw new BadRequestException('Data civil inválida (2000 a 2100).')
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const wall = (instant: number) => {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, Number(p.value)]))
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  }
  const anchor = nominal.getTime()
  let match: number | undefined
  for (let delta = -36 * HOUR; delta <= 36 * HOUR; delta += 6 * HOUR) {
    const instant = anchor + delta
    if (new Date(wall(instant)).toISOString().slice(0, 10) === date) { match = instant; break }
  }
  if (match === undefined) throw new BadRequestException('Data inexistente no fuso da empresa.')
  const bounds = zonedDayBounds(new Date(match), timezone)
  const start = bounds.start.getTime(), end = bounds.end.getTime()
  const offsets = new Set<number>()
  for (let instant = start; instant < end; instant += HOUR) offsets.add(wall(instant) - instant)
  const finalSecond = end - 1000
  offsets.add(wall(finalSecond) - finalSecond)
  const resolveMinute = (minute: number): number | null => {
    if (minute === 1440) return end
    const intended = anchor + minute * MINUTE
    const candidates = [...offsets].map(offset => intended - offset).filter(instant => instant >= start && instant < end && wall(instant) === intended)
    return candidates.length === 1 ? candidates[0] : null
  }
  return { date, timezone, start, end, weekday: nominal.getUTCDay() || 7, resolveMinute }
}

function union(spans: Span[]): Span[] {
  const merged: Span[] = []
  for (const span of spans.filter(s => s.start < s.end).sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = merged[merged.length - 1]
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}
function intersect(a: Span[], b: Span[]): Span[] {
  const result: Span[] = []
  let i = 0, j = 0
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start), end = Math.min(a[i].end, b[j].end)
    if (start < end) result.push({ start, end })
    if (a[i].end <= b[j].end) i++; else j++
  }
  return result
}
function subtract(base: Span[], blocked: Span[]): Span[] {
  const result: Span[] = []
  let index = 0
  for (const span of base) {
    let cursor = span.start
    while (index < blocked.length && blocked[index].end <= cursor) index++
    let j = index
    while (j < blocked.length && blocked[j].start < span.end) {
      if (blocked[j].start > cursor) result.push({ start: cursor, end: Math.min(blocked[j].start, span.end) })
      cursor = Math.max(cursor, blocked[j].end)
      if (cursor >= span.end) break
      j++
    }
    if (cursor < span.end) result.push({ start: cursor, end: span.end })
  }
  return result
}
const millis = (spans: Span[]) => spans.reduce((total, span) => total + span.end - span.start, 0)
const serialize = (spans: Span[]) => spans.map(span => ({ startsAt: new Date(span.start).toISOString(), endsAt: new Date(span.end).toISOString() }))
const clip = (ranges: TimeRange[], day: Span) => union(ranges.map(range => ({
  start: Math.max(range.startsAt.getTime(), day.start), end: Math.min(range.endsAt.getTime(), day.end),
})))

export type AvailabilityStatus = 'READY' | 'UNCONFIGURED' | 'INACTIVE' | 'INVALID_SCHEDULE' | 'AMBIGUOUS_CIVIL_TIME' | 'INVALID_INTERVAL'
/** A read-only snapshot of planned capacity, not a booking guarantee or attendance report. */
export function calculateAgendaAvailability(input: {
  day: ReturnType<typeof agendaCivilDay>
  active: boolean
  schedule: unknown
  appointments: TimeRange[]
  exceptions: TimeRange[]
}) {
  const { day } = input
  const reference = { date: day.date, timezone: day.timezone, from: new Date(day.start).toISOString(), toExclusive: new Date(day.end).toISOString() }
  const unknown = (status: Exclude<AvailabilityStatus, 'READY'>) => ({
    status, ...reference, metrics: null, working: [], pauses: [], unavailable: [], booked: [], free: [], bookedOutsideCapacity: [],
  })
  if (!input.active) return unknown('INACTIVE')
  let schedule
  try { schedule = normalizeWeeklyWorkSchedule(input.schedule) } catch { return unknown('INVALID_SCHEDULE') }
  if (!schedule) return unknown('UNCONFIGURED')
  if ([...input.appointments, ...input.exceptions].some(range => !Number.isFinite(range.startsAt.getTime()) || !Number.isFinite(range.endsAt.getTime()) || range.startsAt >= range.endsAt))
    return unknown('INVALID_INTERVAL')
  const work: Span[] = []
  for (const period of schedule.days[day.weekday - 1].intervals) {
    const start = day.resolveMinute(period.startMinute), end = day.resolveMinute(period.endMinute)
    if (start === null || end === null || start >= end) return unknown('AMBIGUOUS_CIVIL_TIME')
    work.push({ start, end })
  }
  const working = union(work)
  const pauses = working.length ? subtract([{ start: working[0].start, end: working[working.length - 1].end }], working) : []
  const exceptions = clip(input.exceptions, day)
  const appointments = clip(input.appointments, day)
  const unavailable = intersect(working, exceptions)
  const capacity = subtract(working, unavailable)
  const booked = intersect(capacity, appointments)
  const free = subtract(capacity, booked)
  const bookedOutsideCapacity = subtract(appointments, capacity)
  const effectiveMs = millis(capacity), bookedMs = millis(booked)
  return {
    status: 'READY' as const, ...reference,
    metrics: {
      plannedMinutes: millis(working) / MINUTE,
      unavailableMinutes: millis(unavailable) / MINUTE,
      effectiveMinutes: effectiveMs / MINUTE,
      bookedMinutes: bookedMs / MINUTE,
      freeMinutes: millis(free) / MINUTE,
      bookedOutsideCapacityMinutes: millis(bookedOutsideCapacity) / MINUTE,
      occupancyPct: effectiveMs > 0 ? Math.round(bookedMs / effectiveMs * 10000) / 100 : null,
    },
    working: serialize(working), pauses: serialize(pauses), unavailable: serialize(unavailable),
    booked: serialize(booked), free: serialize(free), bookedOutsideCapacity: serialize(bookedOutsideCapacity),
  }
}
