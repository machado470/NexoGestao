import { actorSession } from '../auth/actor-session'
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { TimelineService } from '../timeline/timeline.service'
import { PeopleService } from './people.service'
import { normalizeWeeklyWorkSchedule } from './person-weekly-work-schedule'

const week = () => ({
  version: 1,
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    intervals: index < 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1020 }] : [],
  })),
})

describe('weekly work schedule validation', () => {
  it('distinguishes missing schedule from explicit rest days and normalizes order', () => {
    expect(normalizeWeeklyWorkSchedule(null)).toBeNull()
    const input = week()
    input.days.reverse()
    input.days[6].intervals.reverse()
    expect(normalizeWeeklyWorkSchedule(input)).toEqual(week())
    expect(normalizeWeeklyWorkSchedule({ version: 1, days: week().days.map(day => ({ ...day, intervals: [] })) })?.days.every(day => day.intervals.length === 0)).toBe(true)
  })

  it.each([
    undefined,
    {},
    { ...week(), version: 2 },
    { ...week(), orgId: 'foreign' },
    { ...week(), days: week().days.slice(1) },
    { ...week(), days: [...week().days.slice(0, 6), week().days[0]] },
    { ...week(), days: [{ weekday: 0, intervals: [] }, ...week().days.slice(1)] },
    ...[
      [{ startMinute: 480, endMinute: 720 }, { startMinute: 719, endMinute: 900 }],
      [{ startMinute: 1020, endMinute: 480 }],
      [{ startMinute: -1, endMinute: 480 }],
      [{ startMinute: 480, endMinute: 1441 }],
      [{ startMinute: 480.5, endMinute: 720 }],
      [{ startMinute: 480, endMinute: 480 }],
      [{ startMinute: '480', endMinute: 720 }],
      Array.from({ length: 9 }, (_, i) => ({ startMinute: i * 10, endMinute: i * 10 + 5 })),
    ].map(intervals => ({ ...week(), days: [{ weekday: 1, intervals }, ...week().days.slice(1)] })),
  ])('rejects invalid or ambiguous schedules: %p', value => {
    expect(() => normalizeWeeklyWorkSchedule(value)).toThrow(BadRequestException)
  })

  it('accepts civil-day boundaries and adjacent non-overlapping periods', () => {
    const input = week()
    input.days[0].intervals = [{ startMinute: 0, endMinute: 720 }, { startMinute: 720, endMinute: 1440 }]
    expect(normalizeWeeklyWorkSchedule(input)).toEqual(input)
  })
})

const session = (sub: string) => actorSession({ sub, orgId: 'org-a', personId: `person-${sub}`, sessionVersion: 0, exp: 4_102_444_800 })

describe('weekly work schedule persistence', () => {
  const updatedAt = new Date('2026-12-13T12:00:00.000Z')
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
    user: { findFirst: jest.fn() },
    person: { findFirst: jest.fn(), updateMany: jest.fn() },
    auditEvent: { create: jest.fn() },
  }
  const prisma = { ...tx, $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) }
  const service = new PeopleService(prisma as unknown as PrismaService, {} as AuditService, {} as TimelineService)
  const save = (weeklyWorkSchedule: unknown, actor: string | null = 'admin') => service.updatePerson('p1', 'org-a', {
    expectedUpdatedAt: updatedAt.toISOString(), weeklyWorkSchedule,
  }, actor ? session(actor) : null)

  beforeEach(() => {
    jest.clearAllMocks()
    tx.user.findFirst.mockResolvedValue({ id: 'admin' })
    tx.person.findFirst.mockResolvedValue({ id: 'p1', active: true, updatedAt })
    tx.person.updateMany.mockResolvedValue({ count: 1 })
    tx.auditEvent.create.mockResolvedValue({ id: 'event' })
  })

  it('saves a validated schedule with tenant/version checks and transactional audit', async () => {
    await save(week())
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(tx.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'admin', orgId: 'org-a', role: { in: ['ADMIN'] }, active: true }) }))
    expect(tx.person.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', orgId: 'org-a', updatedAt },
      data: expect.objectContaining({ weeklyWorkSchedule: week() }),
    })
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      orgId: 'org-a', personId: 'p1', actorUserId: 'admin', action: 'PERSON_WORK_SCHEDULE_UPDATED', metadata: { configured: true },
    }) })
  })

  it('clears explicitly without assigning default hours', async () => {
    await save(null)
    expect(tx.person.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ weeklyWorkSchedule: Prisma.DbNull }) }))
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ metadata: { configured: false } }) })
  })

  it('preserves the schedule when omitted from an ordinary person update', async () => {
    await service.updatePerson('p1', 'org-a', { expectedUpdatedAt: updatedAt.toISOString(), name: 'Novo nome' }, session('admin'))
    expect(tx.person.updateMany.mock.calls[0][0].data).not.toHaveProperty('weeklyWorkSchedule')
    expect(tx.auditEvent.create).toHaveBeenCalledTimes(1)
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'PERSON_UPDATED', actorUserId: 'admin' }) })
  })

  it('rejects stale versions and never audits a failed write', async () => {
    tx.person.updateMany.mockResolvedValue({ count: 0 })
    await expect(save(week())).rejects.toBeInstanceOf(ConflictException)
    expect(tx.auditEvent.create).not.toHaveBeenCalled()
  })

  it('rejects foreign/missing people, invalid schedules and inactive actors', async () => {
    tx.person.findFirst.mockResolvedValueOnce(null)
    await expect(save(week())).rejects.toBeInstanceOf(NotFoundException)
    await expect(save({})).rejects.toBeInstanceOf(BadRequestException)
    tx.user.findFirst.mockResolvedValueOnce(null)
    await expect(save(week())).rejects.toBeInstanceOf(ForbiddenException)
    await expect(save(week(), null)).rejects.toBeInstanceOf(ForbiddenException)
    expect(tx.person.updateMany).not.toHaveBeenCalled()
    expect(tx.auditEvent.create).not.toHaveBeenCalled()
  })
})
