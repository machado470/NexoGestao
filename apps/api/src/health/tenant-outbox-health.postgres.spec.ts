import { CanActivate, ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import request from 'supertest'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { PrismaService } from '../prisma/prisma.service'
import { sanitizeOutboxError } from '../outbox/outbox-sanitize'
import { TenantOperationsController } from './tenant-operations.controller'
import { TenantOperationsService } from './tenant-operations.service'
import { TenantOutboxHealthService } from './tenant-outbox-health.service'

describe('sanitizeOutboxError', () => {
  it('redacts secrets, bearer tokens, URLs, emails and long numbers', () => {
    const out = sanitizeOutboxError(
      'token=abc123 Authorization: Bearer eyJhbGciOi.x.y falhou em https://user:pw@hook.example.com/x para ana@cliente.com.br tel +55 (11) 99999-0000',
    )
    expect(out).not.toMatch(/abc123|eyJhbGciOi|hook\.example|ana@cliente|99999/)
    expect(out).toContain('<redacted-email>')
    expect(out).toContain('<redacted-number>')
  })
})

const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.OPERATIONAL_HEALTH_TEST_DATABASE_URL === url ? describe : describe.skip)('Tenant Outbox health with isolated PostgreSQL (ECOM-21)', () => {
  let app: INestApplication, db: PrismaClient, service: TenantOutboxHealthService
  const org = uuid(), foreign = uuid()
  const now = new Date('2026-12-04T12:00:00Z')
  // Fictitious values stored with the events. The URL token uses letters no UUID can contain, so a random id never matches it.
  const urlToken = 'TOKEN-FICTICIO-QUE-NAO-PODE-SAIR'
  const secrets = ['ana@cliente.com.br', '12345678901', 'actor-secret', 'eyJsecret', 'hooks.example.com', '11999990000', 'worker-x', urlToken]
  const exposedIn = (text: string) => secrets.filter((secret) => text.includes(secret))
  const minutes = (n: number) => new Date(now.getTime() - n * 60_000)
  const event = (data: Record<string, unknown>, orgId = org) =>
    db.operationalOutboxEvent.create({
      data: {
        orgId, eventType: 'CHARGE_CREATED', aggregateType: 'Charge', aggregateId: uuid(), correlationId: uuid(),
        idempotencyKey: uuid(), actorId: 'actor-secret', payload: { customerEmail: 'ana@cliente.com.br', cpf: '12345678901' },
        createdAt: minutes(60), availableAt: minutes(60), ...data,
      } as any,
    })

  class Identity implements CanActivate {
    canActivate(context: ExecutionContext) {
      const req = context.switchToHttp().getRequest()
      req.user = { orgId: req.headers['x-test-org'], role: req.headers['x-test-role'], active: true }
      return true
    }
  }

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id })) })
    const config = { get: (key: string) => ({ OUTBOX_LOCK_TIMEOUT_MS: '60000', OUTBOX_DELAY_ALERT_MS: '300000', OUTBOX_MAX_ATTEMPTS: '8' } as Record<string, string>)[key] }
    service = new TenantOutboxHealthService(db as any, config as ConfigService)
    await event({ status: 'PROCESSED', attempts: 0, processedAt: minutes(50) })
    await event({ status: 'PROCESSED', attempts: 2, processedAt: minutes(10), eventType: 'PAYMENT_RECEIVED' })
    await event({ status: 'PENDING', availableAt: minutes(1) }) // waiting, not delayed
    await event({ status: 'RETRY', attempts: 3, availableAt: minutes(30), lastError: `timeout em https://hooks.example.com/x?token=${urlToken} para ana@cliente.com.br` }) // delayed
    await event({ status: 'PROCESSING', attempts: 1, lockedAt: minutes(20), lockedBy: 'worker-x' }) // stalled
    await event({ status: 'PROCESSING', attempts: 1, lockedAt: new Date(now.getTime() - 10_000), lockedBy: 'worker-y' }) // healthy lock
    await event({ status: 'FAILED', attempts: 8, lastError: 'Authorization: Bearer eyJsecret 401 telefone 11999990000' })
    await event({ status: 'PROCESSED', processedAt: minutes(5) , createdAt: new Date('2026-10-01T00:00:00Z') }) // outside period, but newest success
    await event({ status: 'FAILED', attempts: 8 }, foreign)
    const module = await Test.createTestingModule({
      controllers: [TenantOperationsController],
      providers: [
        { provide: TenantOperationsService, useValue: {} },
        { provide: TenantOutboxHealthService, useValue: service },
        { provide: PrismaService, useValue: db },
        RolesGuard,
        Reflector,
      ],
    })
      .overrideGuard(JwtAuthGuard).useClass(Identity)
      .overrideGuard(ActiveUserGuard).useValue({ canActivate: () => true })
      .compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }))
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    await db.operationalOutboxEvent.deleteMany({ where: { orgId: { in: [org, foreign] } } })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('counts statuses, derived conditions, attempts, delay and last success for the organization', async () => {
    const r = await service.health(org, {}, now)
    expect(r.totals).toEqual({ PENDING: 1, RETRY: 1, PROCESSING: 2, PROCESSED: 2, FAILED: 1 })
    expect(r.stalled).toBe(1)
    expect(r.delayed).toBe(1)
    expect(r.retried).toBe(5)
    expect(r.maxAttempts).toBe(8)
    expect(r.maxDelayMs).toBe(30 * 60_000)
    expect(r.lastProcessed).toEqual({ at: minutes(5).toISOString(), eventType: 'CHARGE_CREATED' })
    expect(r.byType.map((t) => [t.eventType, t.total, t.failed, t.pending])).toEqual([
      ['CHARGE_CREATED', 6, 1, 4],
      ['PAYMENT_RECEIVED', 1, 0, 0],
    ])
    expect(r.readOnly).toBe(true)
    const conditions = r.events.items.map((i) => i.condition).filter(Boolean).sort()
    expect(conditions).toEqual(['DELAYED', 'STALLED'])
  })

  it('never exposes payloads or identifiers and redacts error messages', async () => {
    const r = await service.health(org, {}, now)
    const text = JSON.stringify(r)
    expect(exposedIn(text)).toEqual([])
    for (const key of ['payload', 'idempotencyKey', 'actorId', 'correlationId', 'lockedBy']) expect(text).not.toContain(`"${key}"`)
    expect(r.events.items.find((i) => i.status === 'FAILED')!.error).toContain('<redacted')
  })

  it('would fail if the stored error reached the response without redaction', async () => {
    const r = await service.health(org, {}, now)
    const retry = r.events.items.find((i) => i.status === 'RETRY')!
    const stored = await db.operationalOutboxEvent.findUniqueOrThrow({ where: { id: retry.id } })
    const leaking = JSON.stringify({ ...r, events: { ...r.events, items: [{ ...retry, error: stored.lastError }] } })
    expect(exposedIn(leaking)).toEqual(['ana@cliente.com.br', 'hooks.example.com', urlToken])
  })

  it('filters by period, type and status (including derived ones) and validates input', async () => {
    expect((await service.health(org, { status: 'FAILED' }, now)).events.total).toBe(1)
    expect((await service.health(org, { status: 'STALLED' }, now)).events.items.map((i) => i.status)).toEqual(['PROCESSING'])
    expect((await service.health(org, { status: 'DELAYED' }, now)).events.items.map((i) => i.status)).toEqual(['RETRY'])
    expect((await service.health(org, { eventType: 'PAYMENT_RECEIVED' }, now)).totals.PROCESSED).toBe(1)
    const october = await service.health(org, { from: '2026-09-30T00:00:00Z', to: '2026-10-02T00:00:00Z' }, now)
    expect(october.totals.PROCESSED).toBe(1)
    await expect(service.health(org, { status: 'DELETED' }, now)).rejects.toThrow('Situação')
    await expect(service.health(org, { eventType: "x'; drop" }, now)).rejects.toThrow('Tipo')
    await expect(service.health(org, { from: '2026-01-01T00:00:00Z', to: '2026-12-01T00:00:00Z' }, now)).rejects.toThrow('31 dias')
    await expect(service.health(org, { from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' }, now)).rejects.toThrow('Período')
    await expect(service.health(org, { page: '0' }, now)).rejects.toThrow('Página')
  })

  it('is ADMIN-only over HTTP and isolated by the session organization', async () => {
    for (const role of ['MANAGER', 'STAFF', 'VIEWER', 'OPERADOR', 'FINANCEIRO']) {
      await request(app.getHttpServer()).get('/v1/operations/outbox').set('x-test-org', org).set('x-test-role', role).expect(403)
    }
    const period = 'from=2026-12-03T00:00:00Z&to=2026-12-05T00:00:00Z'
    const mine = await request(app.getHttpServer()).get(`/v1/operations/outbox?${period}&orgId=${foreign}`).set('x-test-org', org).set('x-test-role', 'ADMIN').expect(200)
    expect(mine.body.totals.FAILED).toBe(1)
    const theirs = await request(app.getHttpServer()).get(`/v1/operations/outbox?${period}`).set('x-test-org', foreign).set('x-test-role', 'ADMIN').expect(200)
    expect(theirs.body.totals).toEqual({ PENDING: 0, RETRY: 0, PROCESSING: 0, PROCESSED: 0, FAILED: 1 })
    expect(theirs.body.lastProcessed).toBeNull()
  })
})
