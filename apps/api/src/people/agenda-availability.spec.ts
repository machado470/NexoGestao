import { BadRequestException } from '@nestjs/common'
import { agendaCivilDay, calculateAgendaAvailability } from './agenda-availability'

const date = '2026-12-14'
const day = agendaCivilDay(date, 'America/Sao_Paulo')
const range = (start: string, end: string) => ({ startsAt: new Date(start), endsAt: new Date(end) })
const local = (start: string, end: string) => range(date + 'T' + start + ':00-03:00', date + 'T' + end + ':00-03:00')
const schedule = (intervals = [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1020 }], weekday = 1) => ({
  version: 1, days: Array.from({length:7}, (_, i) => ({weekday:i+1, intervals: i+1 === weekday ? intervals : []})),
})
const calculate = (patch: Partial<Parameters<typeof calculateAgendaAvailability>[0]> = {}) => calculateAgendaAvailability({day,active:true,schedule:schedule(),appointments:[],exceptions:[],...patch})

describe('agenda availability — civil day and interval algebra', () => {
  it('uses the organization day, independent of the server, and rejects invalid dates', () => {
    expect(new Date(day.start).toISOString()).toBe('2026-12-14T03:00:00.000Z')
    expect(new Date(day.end).toISOString()).toBe('2026-12-15T03:00:00.000Z')
    expect(day.weekday).toBe(1)
    expect(() => agendaCivilDay('2026-02-30','UTC')).toThrow(BadRequestException)
    expect(() => agendaCivilDay('2026-12-14T00:00:00Z','UTC')).toThrow(BadRequestException)
  })
  it('subtracts pauses, merged exceptions and overlapping bookings without double counting', () => {
    const result = calculate({
      exceptions:[local('10:00','11:00'),local('10:30','11:30')],
      appointments:[local('08:00','09:00'),local('08:30','09:30'),local('10:00','11:00'),local('11:30','13:30')],
    })
    expect(result.status).toBe('READY')
    expect(result.metrics).toEqual({plannedMinutes:480,unavailableMinutes:90,effectiveMinutes:390,bookedMinutes:150,freeMinutes:240,bookedOutsideCapacityMinutes:120,occupancyPct:38.46})
    expect(result.free).toEqual([
      {startsAt:'2026-12-14T12:30:00.000Z',endsAt:'2026-12-14T13:00:00.000Z'},
      {startsAt:'2026-12-14T16:30:00.000Z',endsAt:'2026-12-14T20:00:00.000Z'},
    ])
  })
  it('clips appointments crossing midnight and distinguishes outside-capacity time', () => {
    const result = calculate({schedule:schedule([{startMinute:0,endMinute:120}]),appointments:[range('2026-12-14T02:30:00Z','2026-12-14T04:00:00Z')]})
    expect(result.metrics).toMatchObject({plannedMinutes:120,bookedMinutes:60,freeMinutes:60,occupancyPct:50})
  })
  it('does not invent capacity for inactive, missing or invalid schedules', () => {
    expect(calculate({schedule:null})).toMatchObject({status:'UNCONFIGURED',metrics:null,free:[]})
    expect(calculate({active:false})).toMatchObject({status:'INACTIVE',metrics:null,free:[]})
    expect(calculate({schedule:{}})).toMatchObject({status:'INVALID_SCHEDULE',metrics:null,free:[]})
    expect(calculate({schedule:schedule([])})).toMatchObject({status:'READY',metrics:{plannedMinutes:0,freeMinutes:0,occupancyPct:null},free:[]})
    expect(calculate({appointments:[local('10:00','09:00')]})).toMatchObject({status:'INVALID_INTERVAL',metrics:null,free:[]})
  })
  it('full-day unavailability has no occupancy denominator', () => {
    expect(calculate({exceptions:[local('07:00','18:00')]})).toMatchObject({metrics:{effectiveMinutes:0,freeMinutes:0,occupancyPct:null},free:[]})
  })
  it('counts elapsed minutes across DST and fails closed for ambiguous/nonexistent boundaries', () => {
    const spring = agendaCivilDay('2026-03-08','America/New_York')
    const autumn = agendaCivilDay('2026-11-01','America/New_York')
    const full = schedule([{startMinute:0,endMinute:1440}],7)
    expect(calculate({day:spring,schedule:full}).metrics?.plannedMinutes).toBe(1380)
    expect(calculate({day:autumn,schedule:full}).metrics?.plannedMinutes).toBe(1500)
    expect(calculate({day:spring,schedule:schedule([{startMinute:150,endMinute:240}],7)})).toMatchObject({status:'AMBIGUOUS_CIVIL_TIME',free:[],metrics:null})
    expect(calculate({day:autumn,schedule:schedule([{startMinute:90,endMinute:240}],7)})).toMatchObject({status:'AMBIGUOUS_CIVIL_TIME',free:[],metrics:null})
  })
})
