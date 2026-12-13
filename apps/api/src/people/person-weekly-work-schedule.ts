import { BadRequestException } from '@nestjs/common'

export type WeeklyWorkSchedule = {
  version: 1
  days: Array<{ weekday: number; intervals: Array<{ startMinute: number; endMinute: number }> }>
}

function invalid(message: string): never {
  throw new BadRequestException({ code: 'INVALID_WEEKLY_WORK_SCHEDULE', message })
}

function hasExactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

/** Local civil minutes, Monday=1, Sunday=7. Null means unconfigured; empty days mean explicit rest days.
 * Each day is explicit. Cross-midnight shifts must be split across civil days.
 * Gaps between work intervals represent breaks; no default jornada is inferred.
 */
export function normalizeWeeklyWorkSchedule(value: unknown): WeeklyWorkSchedule | null {
  if (value === null) return null
  if (!hasExactKeys(value, ['version', 'days']) || value.version !== 1 || !Array.isArray(value.days) || value.days.length !== 7) {
    invalid('Informe a versão 1 e os sete dias da semana.')
  }
  const days: WeeklyWorkSchedule['days'] = []
  const seen = new Set<number>()
  for (const day of value.days) {
    if (!hasExactKeys(day, ['weekday', 'intervals']) || typeof day.weekday !== 'number' ||
      !Number.isInteger(day.weekday) || day.weekday < 1 || day.weekday > 7 || seen.has(day.weekday) ||
      !Array.isArray(day.intervals) || day.intervals.length > 8) {
      invalid('Cada dia deve ser único (1 a 7) e ter até oito períodos.')
    }
    seen.add(day.weekday)
    const intervals: WeeklyWorkSchedule['days'][number]['intervals'] = []
    for (const interval of day.intervals) {
      if (!hasExactKeys(interval, ['startMinute', 'endMinute']) ||
        typeof interval.startMinute !== 'number' || typeof interval.endMinute !== 'number' ||
        !Number.isInteger(interval.startMinute) || !Number.isInteger(interval.endMinute) ||
        interval.startMinute < 0 || interval.endMinute > 1440 || interval.startMinute >= interval.endMinute) {
        invalid('Períodos devem ter início e fim válidos no mesmo dia (0 a 1440 minutos).')
      }
      intervals.push({ startMinute: interval.startMinute, endMinute: interval.endMinute })
    }
    intervals.sort((a, b) => a.startMinute - b.startMinute)
    for (let index = 1; index < intervals.length; index++) {
      if (intervals[index].startMinute < intervals[index - 1].endMinute) invalid('Períodos de trabalho não podem se sobrepor.')
    }
    days.push({ weekday: day.weekday, intervals })
  }
  days.sort((a, b) => a.weekday - b.weekday)
  return { version: 1, days }
}
