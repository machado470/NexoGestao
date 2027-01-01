import { randomBytes, randomUUID } from 'crypto'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { PrismaClient } from '@prisma/client'
import { applyRetention, RETENTION_BATCH, setRetentionPolicy } from '../../src/maintenance/retention'
import { RETENTION_RULES } from '../../src/maintenance/retention-rules'
import { archiveMonth, pruneMonth, restoreMonth } from '../../src/maintenance/timeline-archive'
import { describeRealIntegration } from './infra-guards'

/** O tamanho do lote e o teto da execução valem para qualquer plano que o PostgreSQL escolher. */
const OFF = ['enable_hashjoin', 'enable_mergejoin', 'enable_hashagg', 'enable_sort', 'enable_material']
const withPlan = (settings: string[]) => {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/none')
  if (settings.length) url.searchParams.set('options', settings.map((name) => `-c ${name}=off`).join(' '))
  return new PrismaClient({ datasources: { db: { url: url.toString() } } })
}

describeRealIntegration('Limite do lote na retenção (PostgreSQL)', () => {
  jest.setTimeout(180_000)
  const normal = withPlan([]), nested = withPlan(OFF)
  const plans = [['plano padrão', normal], ['laço aninhado, sem hash nem ordenação', nested]] as const
  const now = new Date('2026-12-27T12:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const operator = 'teste', category = 'execution-blocked', key = randomBytes(32)
  const orgs: string[] = []
  let dir: string, orgId: string, other: string, before: string | undefined

  const newOrg = async () => { const id = randomUUID(); orgs.push(id); await normal.organization.create({ data: { id, name: 'Lote', slug: `lote-${id}` } }); return id }
  const enable = (name: string, days: number, enabled = true) => setRetentionPolicy(normal, { orgId, category: name, days, enabled, approvedBy: operator })
  const blocked = (id: string, n: number, days: number) => normal.timelineEvent.createMany({ data: Array.from({ length: n }, () => ({ orgId: id, action: 'EXECUTION_BLOCKED', createdAt: ago(days) })) })
  const left = (id = orgId) => normal.timelineEvent.count({ where: { orgId: id } })
  const runs = () => normal.maintenanceRun.findMany({ where: { orgId, kind: 'RETENTION' }, orderBy: { startedAt: 'asc' } })
  const lastRun = async () => (await runs()).at(-1)!
  /** Troca a transação de cada lote por uma versão observada; a primeira chamada só confere a política. */
  const observed = (wrap: (tx: any, call: number) => any) => {
    let call = 0
    return new Proxy(normal, { get: (target: any, prop) => prop === '$transaction'
      ? (work: (tx: any) => Promise<unknown>, options: object) => { const current = call; call += 1; return target.$transaction((tx: any) => work(wrap(tx, current)), options) }
      : target[prop] }) as PrismaClient
  }

  beforeAll(async () => { before = process.env.RETENTION_ENFORCEMENT; dir = await mkdtemp(join(tmpdir(), 'nexo-lote-')) })
  beforeEach(async () => { process.env.RETENTION_ENFORCEMENT = 'on'; orgId = await newOrg(); other = await newOrg() })
  afterAll(async () => {
    if (before === undefined) delete process.env.RETENTION_ENFORCEMENT; else process.env.RETENTION_ENFORCEMENT = before
    const where = { orgId: { in: orgs } }
    await normal.timelineEvent.deleteMany({ where }); await normal.whatsAppWebhookEvent.deleteMany({ where }); await normal.user.deleteMany({ where })
    await normal.organization.deleteMany({ where: { id: where.orgId } })
    await normal.$disconnect(); await nested.$disconnect(); await rm(dir, { recursive: true, force: true })
  })

  it('a segunda conexão usa mesmo outro plano', async () => {
    for (const name of OFF) {
      const [row] = await nested.$queryRawUnsafe<Array<Record<string, string>>>(`SHOW ${name}`)
      expect(Object.values(row)).toEqual(['off'])
    }
  })

  describe.each(plans)('%s', (_name, db) => {
    it.each([1, 20, RETENTION_BATCH])('lote de %i: cada execução apaga no máximo lote × teto', async (batch) => {
      const total = batch * 2 + 7
      await blocked(orgId, total, 200); await blocked(orgId, 3, 10); await blocked(other, 4, 200)
      await enable(category, 90)
      const run = (maxBatches?: number) => applyRetention(db, { orgId, category, operator, now, batch, maxBatches })
      expect(await run(1)).toMatchObject({ affected: batch, status: 'PARTIAL' })
      expect(await left()).toBe(total - batch + 3)
      expect(await run(1)).toMatchObject({ affected: batch, status: 'PARTIAL' })
      expect(await run()).toMatchObject({ affected: 7, status: 'COMPLETED' })
      expect(await run()).toMatchObject({ affected: 0, status: 'COMPLETED' })
      expect((await runs()).map((r) => r.affected)).toEqual([batch, batch, 7, 0])
      expect([await left(), await left(other)]).toEqual([3, 4])
    })

    it('teto de vários lotes, lote maior que o permitido e lote maior que o disponível', async () => {
      await blocked(orgId, RETENTION_BATCH + 100, 200)
      await enable(category, 90)
      const run = (batch: number, maxBatches?: number) => applyRetention(db, { orgId, category, operator, now, batch, maxBatches })
      expect(await run(20, 3)).toMatchObject({ affected: 60, status: 'PARTIAL' })
      expect(await run(RETENTION_BATCH * 5, 1)).toMatchObject({ affected: RETENTION_BATCH, status: 'PARTIAL' })
      expect(await run(50, 1)).toMatchObject({ affected: 40, status: 'COMPLETED' })
      expect(await left()).toBe(0)
    })

    it('vale para todas as categorias, inclusive as que dependem de outra tabela', async () => {
      for (const id of [orgId, other]) {
        const user = await normal.user.create({ data: { orgId: id, email: `${randomUUID()}@teste.invalid`, role: 'ADMIN' } })
        const endpoint = await normal.webhookEndpoint.create({ data: { orgId: id, url: 'https://exemplo.invalid', secret: 's', events: [] } })
        await blocked(id, 4, 900); await blocked(id, 1, 1)
        for (const [i, days] of [900, 900, 900, 900, 1].entries()) {
          const at = ago(days)
          await normal.notification.create({ data: { orgId: id, eventKey: `k${i}`, payloadHash: 'h', type: 'T', title: 't', message: 'm', severity: 'INFO', source: 's', occurredAt: now, recipients: { create: { userId: user.id, readAt: at, createdAt: at } } } })
          await normal.whatsAppWebhookEvent.create({ data: { orgId: id, provider: 'p', eventType: 'e', payload: {}, status: 'PROCESSED', createdAt: at } })
          await normal.operationalOutboxEvent.create({ data: { id: randomUUID(), orgId: id, eventType: 'X', status: 'PROCESSED', processedAt: at, updatedAt: at, aggregateType: 'a', aggregateId: 'a', correlationId: 'c', idempotencyKey: randomUUID(), payload: {} } })
          await normal.webhookDelivery.create({ data: { endpointId: endpoint.id, eventType: 'e', payload: {}, status: 'SUCCESS', createdAt: at } })
          await normal.idempotencyRecord.create({ data: { orgId: id, scope: 'customers.create', key: `k${i}`, payloadHash: 'h', status: 'COMPLETED', updatedAt: at } })
          await normal.userSession.create({ data: { id: randomUUID(), orgId: id, userId: user.id, sessionVersion: 0, expiresAt: at } })
        }
      }
      const count: Record<string, (id: string) => Promise<number>> = {
        'execution-blocked': left,
        notifications: (id) => normal.notificationRecipient.count({ where: { notification: { orgId: id } } }),
        'whatsapp-events': (id) => normal.whatsAppWebhookEvent.count({ where: { orgId: id } }),
        outbox: (id) => normal.operationalOutboxEvent.count({ where: { orgId: id } }),
        'webhook-deliveries': (id) => normal.webhookDelivery.count({ where: { endpoint: { orgId: id } } }),
        idempotency: (id) => normal.idempotencyRecord.count({ where: { orgId: id } }),
        sessions: (id) => normal.userSession.count({ where: { orgId: id } }),
      }
      expect(Object.keys(count).sort()).toEqual(Object.entries(RETENTION_RULES).filter(([, rule]) => !('requiresArchive' in rule)).map(([name]) => name).sort())
      for (const [name, rows] of Object.entries(count)) {
        await enable(name, 180)
        const run = (batch: number) => applyRetention(db, { orgId, category: name, operator, now, batch, maxBatches: 1 })
        expect([name, (await run(1)).affected, await rows(orgId)]).toEqual([name, 1, 4])
        expect([name, (await run(2)).affected, await rows(orgId)]).toEqual([name, 2, 2])
        expect([name, (await run(2)).affected, await rows(orgId), await rows(other)]).toEqual([name, 1, 1, 5])
      }
    })

    it('linha em uso por outra transação fica para depois, sem passar do lote', async () => {
      await blocked(orgId, 12, 200)
      await enable(category, 90)
      const held = (await normal.timelineEvent.findMany({ where: { orgId }, take: 5, select: { id: true } })).map((row) => row.id)
      await normal.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TimelineEvent" WHERE id = ANY(${held}) FOR UPDATE`
        expect(await applyRetention(db, { orgId, category, operator, now, batch: 4, maxBatches: 1 })).toMatchObject({ affected: 4 })
        expect(await applyRetention(db, { orgId, category, operator, now, batch: 4 })).toMatchObject({ affected: 3 })
        // Enquanto estava em uso, uma delas deixou de vencer.
        await tx.timelineEvent.update({ where: { id: held[0] }, data: { createdAt: ago(1) } })
      }, { timeout: 60_000 })
      expect((await normal.timelineEvent.findMany({ where: { orgId } })).map((row) => row.id).sort()).toEqual([...held].sort())
      expect(await applyRetention(db, { orgId, category, operator, now, batch: 4 })).toMatchObject({ affected: 4 })
      expect((await normal.timelineEvent.findMany({ where: { orgId } })).map((row) => row.id)).toEqual([held[0]])
    })

    it('arquivo histórico: cada bloco apaga só as suas linhas idênticas, e o mês só fecha quando nada resta', async () => {
      const event = (id: string, i: number) => ({ orgId: id, action: 'CUSTOMER_UPDATED', description: `Linha ${i}`, metadata: { i }, createdAt: new Date(Date.UTC(2024, 0, 1 + (i % 31), 3, i % 60)) })
      await normal.timelineEvent.createMany({ data: Array.from({ length: 1_030 }, (_, i) => event(orgId, i)) })
      await normal.timelineEvent.createMany({ data: Array.from({ length: 5 }, (_, i) => event(other, i)) })
      const input = { orgId, dir, month: '2024-01', operator, key, now }
      await archiveMonth(normal, input)
      await enable('timeline', 365)
      const archived = await normal.timelineEvent.findMany({ where: { orgId }, orderBy: { id: 'asc' } })
      const late = await normal.timelineEvent.create({ data: event(orgId, 5_000) })
      const closed = async () => (await normal.dataArchive.findFirstOrThrow({ where: { orgId } })).prunedAt !== null
      const [changed, held] = [archived[0].id, archived[1_029].id]
      await normal.timelineEvent.update({ where: { id: changed }, data: { description: 'corrigida' } })

      // Primeiro bloco: 1.000 linhas do arquivo, menos a que mudou.
      expect(await pruneMonth(db, { ...input, maxBatches: 1 })).toMatchObject({ affected: 999, skipped: 1, status: 'PARTIAL' })
      expect([await left(), await closed()]).toEqual([32, false])
      await normal.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TimelineEvent" WHERE id = ${held} FOR UPDATE`
        expect(await pruneMonth(db, input)).toMatchObject({ affected: 29, skipped: 2 })
      }, { timeout: 60_000 })
      expect((await normal.timelineEvent.findMany({ where: { orgId } })).map((row) => row.id).sort()).toEqual([changed, held, late.id].sort())
      expect(await closed()).toBe(false)
      expect(await pruneMonth(db, input)).toMatchObject({ affected: 1, skipped: 1 })
      expect(await closed()).toBe(false)

      // Devolvida ao conteúdo arquivado, a última linha sai e o mês fecha. A que nunca foi arquivada continua.
      await normal.timelineEvent.update({ where: { id: changed }, data: { description: archived[0].description } })
      expect(await pruneMonth(db, input)).toMatchObject({ affected: 1, skipped: 0 })
      expect([await closed(), await left(), await left(other)]).toEqual([true, 1, 5])
      expect((await runs()).map((r) => r.affected)).toEqual([999, 29, 1, 1])

      const day = { fromAt: new Date('2024-01-10T00:00:00Z'), toAt: new Date('2024-01-11T00:00:00Z') }
      const wanted = archived.filter((row) => row.createdAt >= day.fromAt && row.createdAt < day.toAt).length
      expect(await restoreMonth(db, { ...input, ...day })).toMatchObject({ affected: wanted })
      await restoreMonth(db, input)
      expect(await normal.timelineEvent.findMany({ where: { orgId, id: { not: late.id } }, orderBy: { id: 'asc' } })).toEqual(archived)
      expect(await left(other)).toBe(5)
    })
  })

  it('se o banco informar mais linhas que o lote, desfaz o lote, mantém os anteriores e registra a falha', async () => {
    await blocked(orgId, 30, 200)
    await enable(category, 90)
    const over = observed((tx, call) => call < 2 ? tx : new Proxy(tx, { get: (target: any, prop) => prop === '$executeRaw'
      ? async (...args: unknown[]) => { await target.$executeRaw(...args); return 11 }
      : target[prop] }))
    await expect(applyRetention(over, { orgId, category, operator, now, batch: 10, maxBatches: 3 })).rejects.toThrow('passou do limite')
    expect(await left()).toBe(20)
    expect(await lastRun()).toMatchObject({ status: 'FAILED', affected: 10, detail: expect.stringContaining('passou do limite') })
    expect(await applyRetention(normal, { orgId, category, operator, now, batch: 10 })).toMatchObject({ affected: 20, status: 'COMPLETED' })
  })

  it('queda depois de apagar e antes de registrar desfaz o lote, e a repetição continua do que restou', async () => {
    await blocked(orgId, 25, 200)
    await enable(category, 90)
    const failing = observed((tx, call) => call < 2 ? tx : new Proxy(tx, { get: (target: any, prop) => prop === 'maintenanceRun' ? { update: async () => { throw new Error('queda') } } : target[prop] }))
    await expect(applyRetention(failing, { orgId, category, operator, now, batch: 10 })).rejects.toThrow('queda')
    expect([await left(), (await lastRun()).affected, (await lastRun()).status]).toEqual([15, 10, 'FAILED'])
    expect(await applyRetention(normal, { orgId, category, operator, now, batch: 10 })).toMatchObject({ affected: 15, status: 'COMPLETED' })
  })

  it('conexão derrubada no meio do lote não apaga nem conta nada desse lote', async () => {
    await blocked(orgId, 25, 200)
    await enable(category, 90)
    const killed = observed((tx, call) => call < 2 ? tx : new Proxy(tx, { get: (target: any, prop) => prop === '$executeRaw'
      ? async (...args: unknown[]) => {
        const n = await target.$executeRaw(...args)
        const [{ pid }] = await target.$queryRaw`SELECT pg_backend_pid() AS pid`
        await nested.$queryRaw`SELECT pg_terminate_backend(${pid}::int)`
        return n
      }
      : target[prop] }))
    await expect(applyRetention(killed, { orgId, category, operator, now, batch: 10 })).rejects.toThrow()
    expect([await left(), (await lastRun()).affected]).toEqual([15, 10])
    expect(await applyRetention(normal, { orgId, category, operator, now, batch: 10 })).toMatchObject({ affected: 15, status: 'COMPLETED' })
  })

  it('política desligada ou com prazo maior entre dois lotes já vale para o lote seguinte', async () => {
    const between = (change: () => Promise<unknown>) => {
      const client = observed((tx) => tx) as any
      let batches = 0
      return new Proxy(client, { get: (target: any, prop) => prop === '$transaction'
        ? async (...args: unknown[]) => { batches += 1; if (batches === 3) await change(); return target.$transaction(...args) }
        : target[prop] }) as PrismaClient
    }
    await blocked(orgId, 30, 200)
    await enable(category, 90)
    await expect(applyRetention(between(() => enable(category, 90, false)), { orgId, category, operator, now, batch: 10 })).rejects.toThrow('Sem política ligada')
    expect([await left(), (await lastRun()).affected, (await lastRun()).status]).toEqual([20, 10, 'FAILED'])
    await enable(category, 90)
    expect(await applyRetention(between(() => enable(category, 365)), { orgId, category, operator, now, batch: 10 })).toMatchObject({ affected: 10, status: 'COMPLETED' })
    expect(await left()).toBe(10)
  })

  it('duas execuções ao mesmo tempo nunca somam mais que os lotes que concluíram', async () => {
    await blocked(orgId, 100, 200)
    await enable(category, 90)
    const outcomes = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => applyRetention(i % 2 ? nested : normal, { orgId, category, operator, now, batch: 7, maxBatches: 2 })))
    for (const o of outcomes) if (o.status === 'rejected') expect(String(o.reason)).toContain('Já existe uma manutenção')
    const all = await runs()
    expect(all.every((r) => r.affected <= 14 && r.affected % 7 === 0)).toBe(true)
    expect(await left()).toBe(100 - all.reduce((sum, r) => sum + r.affected, 0))
  })
})
