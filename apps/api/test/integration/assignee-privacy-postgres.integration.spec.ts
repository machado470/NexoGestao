import { ResponsibilityTransferService } from '../../src/people/responsibility-transfer.service'
import { Test } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { AgendaAvailabilityService } from '../../src/people/agenda-availability.service'
import { PeopleController } from '../../src/people/people.controller'
import { PeopleService } from '../../src/people/people.service'
import { PeopleOperationalSummaryService } from '../../src/people/people-operational-summary.service'
import { PersonAvailabilityExceptionsService } from '../../src/people/person-availability-exceptions.service'
import { PrismaService } from '../../src/prisma/prisma.service'
import { AuditService } from '../../src/audit/audit.service'
import { TimelineService } from '../../src/timeline/timeline.service'
import { RolesGuard } from '../../src/auth/guards/roles.guard'
import { JwtAuthGuard } from '../../src/auth/jwt-auth.guard'
import { describeRealIntegration } from './infra-guards'

describeRealIntegration('Assignee privacy with HTTP roles and PostgreSQL', () => {
  const db = new PrismaClient()
  const orgId = randomUUID(), otherOrgId = randomUUID()
  let app: INestApplication, person: any
  beforeAll(async () => {
    for (const id of [orgId, otherOrgId]) await db.organization.create({ data: { id, name: 'Privacy test', slug: `privacy-${id}` } })
    person = await db.person.create({ data: { orgId, name: 'Own active', role: 'TECH', email: 'private@example.test', workloadNotes: 'Private note', riskScore: 90 } })
    await db.person.create({ data: { orgId, name: 'Inactive', role: 'TECH', active: false } })
    await db.person.create({ data: { orgId: otherOrgId, name: 'Foreign', role: 'TECH' } })
    const module = await Test.createTestingModule({ controllers: [PeopleController], providers: [
      PeopleService, RolesGuard, { provide: PrismaService, useValue: db },
      { provide: AuditService, useValue: {} }, { provide: TimelineService, useValue: {} },
      { provide: PeopleOperationalSummaryService, useValue: {} }, { provide: PersonAvailabilityExceptionsService, useValue: {} }, AgendaAvailabilityService, { provide: ResponsibilityTransferService, useValue: {} },
    ] }).overrideGuard(JwtAuthGuard).useValue({ canActivate: context => {
      const req = context.switchToHttp().getRequest()
      req.user = { orgId, role: req.headers['x-test-role'] }
      return true
    } }).compile()
    app = module.createNestApplication(); await app.init()
  })
  afterAll(async () => {
    await app?.close()
    await db.person.deleteMany({ where: { orgId: { in: [orgId, otherOrgId] } } })
    await db.organization.deleteMany({ where: { id: { in: [orgId, otherOrgId] } } })
    await db.$disconnect()
  })
  it.each(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'])('returns only active tenant IDs/names for %s', async role => {
    const response = await request(app.getHttpServer()).get('/people/assignees').set('x-test-role', role).expect(200)
    expect(response.body).toEqual([{ id: person.id, name: person.name }])
  })
  it('keeps the complete directory restricted to administrators', async () => {
    await request(app.getHttpServer()).get('/people').set('x-test-role', 'VIEWER').expect(403)
    const response = await request(app.getHttpServer()).get('/people').set('x-test-role', 'ADMIN').expect(200)
    expect(response.body[0]).toMatchObject({ email: 'private@example.test', workloadNotes: 'Private note', riskScore: 90 })
  })
  it('keeps agenda availability administrative and tenant-scoped', async () => {
    const path = '/people/' + person.id + '/agenda-availability?date=2026-12-14'
    for (const role of ['MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR']) {
      await request(app.getHttpServer()).get(path).set('x-test-role', role).expect(403)
    }
    const foreign = await db.person.findFirstOrThrow({ where: { orgId: otherOrgId } })
    await request(app.getHttpServer()).get('/people/' + foreign.id + '/agenda-availability?date=2026-12-14&orgId=' + otherOrgId).set('x-test-role', 'ADMIN').expect(404)
    const missing = await request(app.getHttpServer()).get(path).set('x-test-role', 'ADMIN').expect(200)
    expect(missing.body).toMatchObject({ personId: person.id, status: 'UNCONFIGURED', metrics: null, free: [] })
    await request(app.getHttpServer()).get('/people/' + person.id + '/agenda-availability?date=2026-02-30').set('x-test-role', 'ADMIN').expect(400)
  })

  it('uses complete overlapping records and ignores canceled appointments in PostgreSQL', async () => {
    const schedule = { version: 1, days: Array.from({ length: 7 }, (_, i) => ({
      weekday: i + 1, intervals: i === 0 ? [{ startMinute: 0, endMinute: 240 }] : [],
    })) }
    const customer = await db.customer.create({ data: { orgId, name: 'Availability QA', phone: randomUUID() } })
    try {
      await db.person.update({ where: { id: person.id }, data: { weeklyWorkSchedule: schedule } })
      await db.appointment.createMany({ data: [
        { orgId, customerId: customer.id, assignedToPersonId: person.id, startsAt: new Date('2026-12-14T02:30:00Z'), endsAt: new Date('2026-12-14T04:00:00Z'), status: 'CONFIRMED' },
        { orgId, customerId: customer.id, assignedToPersonId: person.id, startsAt: new Date('2026-12-14T04:00:00Z'), endsAt: new Date('2026-12-14T05:00:00Z'), status: 'CANCELED' },
      ] })
      await db.personAvailabilityException.create({ data: { orgId, personId: person.id, startsAt: new Date('2026-12-14T05:00:00Z'), endsAt: new Date('2026-12-14T06:00:00Z') } })
      const result = await request(app.getHttpServer()).get('/people/' + person.id + '/agenda-availability?date=2026-12-14').set('x-test-role', 'ADMIN').expect(200)
      expect(result.body).toMatchObject({ status: 'READY', timezone: 'America/Sao_Paulo', metrics: {
        plannedMinutes: 240, unavailableMinutes: 60, effectiveMinutes: 180, bookedMinutes: 60, freeMinutes: 120, occupancyPct: 33.33,
      }, free: [
        { startsAt: '2026-12-14T04:00:00.000Z', endsAt: '2026-12-14T05:00:00.000Z' },
        { startsAt: '2026-12-14T06:00:00.000Z', endsAt: '2026-12-14T07:00:00.000Z' },
      ] })
    } finally {
      await db.personAvailabilityException.deleteMany({ where: { orgId, personId: person.id } })
      await db.appointment.deleteMany({ where: { orgId, customerId: customer.id } })
      await db.customer.delete({ where: { id: customer.id } })
    }
  })

})
