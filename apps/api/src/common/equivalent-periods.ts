import { zonedDayBounds } from './zoned-day'
import { zonedMonthBounds } from './zoned-month'

/**
 * Equivalent comparison windows in the organization's civil calendar.
 * A partial current period (today until now, month until now) is compared with the
 * previous period truncated to the same elapsed time, so a morning is never compared
 * with a whole day. All bounds are half-open: [from, to).
 */
export type PeriodWindow = { from: Date; to: Date }
export type EquivalentPeriods = { current: PeriodWindow; previous: PeriodWindow }

const HOUR = 60 * 60 * 1000

/** Start of the civil day `offset` days away from the day containing `instant`. */
export function shiftCivilDay(instant: Date, timeZone: string, offset: number): Date {
  const { start } = zonedDayBounds(instant, timeZone)
  // Noon of the target day is never ambiguous, even across DST transitions.
  return zonedDayBounds(new Date(start.getTime() + offset * 24 * HOUR + 12 * HOUR), timeZone).start
}

/** Today until `now` vs. yesterday until the same elapsed time of day. */
export function todayVsYesterday(now: Date, timeZone: string): EquivalentPeriods {
  const today = zonedDayBounds(now, timeZone)
  const yesterday = zonedDayBounds(new Date(today.start.getTime() - HOUR), timeZone)
  const elapsed = now.getTime() - today.start.getTime()
  return {
    current: { from: today.start, to: now },
    previous: { from: yesterday.start, to: new Date(Math.min(yesterday.start.getTime() + elapsed, yesterday.end.getTime())) },
  }
}

/** Month-to-date vs. the previous civil month truncated to the same elapsed time. */
export function monthToDateVsPrevious(now: Date, timeZone: string): EquivalentPeriods {
  const month = zonedMonthBounds(timeZone, undefined, now)
  const previous = zonedMonthBounds(timeZone, undefined, new Date(month.start.getTime() - HOUR))
  const elapsed = now.getTime() - month.start.getTime()
  return {
    current: { from: month.start, to: now },
    previous: { from: previous.start, to: new Date(Math.min(previous.start.getTime() + elapsed, previous.end.getTime())) },
  }
}

/**
 * The last `days` civil days (today included, until `now`) vs. the `days` civil days
 * before them, truncated to the same elapsed time on the last day.
 */
export function rollingDaysVsPrevious(now: Date, timeZone: string, days: number): EquivalentPeriods {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new RangeError('Invalid number of days')
  const currentFrom = shiftCivilDay(now, timeZone, -(days - 1))
  const previousFrom = shiftCivilDay(now, timeZone, -(2 * days - 1))
  const todayStart = zonedDayBounds(now, timeZone).start
  const previousLastDayStart = shiftCivilDay(now, timeZone, -days)
  const previousLastDayEnd = zonedDayBounds(new Date(previousLastDayStart.getTime() + 12 * HOUR), timeZone).end
  const elapsed = now.getTime() - todayStart.getTime()
  return {
    current: { from: currentFrom, to: now },
    previous: { from: previousFrom, to: new Date(Math.min(previousLastDayStart.getTime() + elapsed, previousLastDayEnd.getTime())) },
  }
}

/** Percentage change, or null when there is no comparable base (previous = 0). */
export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

export function serializeWindow(window: PeriodWindow) {
  return { from: window.from.toISOString(), to: window.to.toISOString() }
}
