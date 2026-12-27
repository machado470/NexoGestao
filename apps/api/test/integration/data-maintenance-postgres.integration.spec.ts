import { randomBytes, randomUUID } from 'crypto'
import { mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { PrismaClient } from '@prisma/client'
import { runMaintenance } from '../../src/maintenance/maintenance.cli'
import { applyRetention, previewRetention, setRetentionPolicy } from '../../src/maintenance/retention'
import { RETENTION_RULES } from '../../src/maintenance/retention-rules'
import { archiveMonth, pruneMonth, restoreMonth, verifyMonth } from '../../src/maintenance/timeline-archive'
import { describeRealIntegration } from './infra-guards'

/** TL-07/TL-08 — descarte e arquivamento contra um PostgreSQL de verdade. */
describeRealIntegration('Retenção e arquivo histórico (PostgreSQL)', () => {
  jest.setTimeout(120_000)
  const db = new PrismaClient()
  const now = new Date('2026-12-27T12:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const key = randomBytes(32)
  const operator = 'teste'
  const orgs: string[] = []
  let dir: string, orgId: string, other: string, before: string | undefined

  const newOrg = async () => { const id = randomUUID(); orgs.push(id); await db.organization.create({ data: { id, name: 'Arquivo', slug: `arq-${id}` } }); return id }
  const snapshot = async (id: string) => JSON.stringify(await db.$queryRaw`SELECT * FROM "TimelineEvent" WHERE "orgId" = ${id} ORDER BY id`)
  const enable = (category: string, days: number, id = orgId) => setRetentionPolicy(db, { orgId: id, category, days, enabled: true, approvedBy: operator })
  const january = (n: number) => new Date(Date.UTC(2024, 0, 1 + (n % 31), 3, n % 60, 7, n % 1000))

  beforeAll(async () => { before = process.env.RETENTION_ENFORCEMENT; dir = await mkdtemp(join(tmpdir(), 'nexo-arquivo-')) })
  beforeEach(async () => { process.env.RETENTION_ENFORCEMENT = 'on'; orgId = await newOrg(); other = await newOrg() })
  afterAll(async () => {
    if (before === undefined) delete process.env.RETENTION_ENFORCEMENT; else process.env.RETENTION_ENFORCEMENT = before
    const where = { orgId: { in: orgs } }
    await db.timelineEvent.deleteMany({ where }); await db.whatsAppWebhookEvent.deleteMany({ where }); await db.charge.deleteMany({ where }); await db.customer.deleteMany({ where }); await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: where.orgId } })
    await db.$disconnect(); await rm(dir, { recursive: true, force: true })
  })

  /** 2.500 eventos operacionais em janeiro de 2024, um com cliente, mais o que não pode sair. */
  async function seedJanuary(id: string, n = 2_500) {
    const customer = await db.customer.create({ data: { orgId: id, name: 'C', phone: '+5511999990000' } })
    const charge = await db.charge.create({ data: { orgId: id, customerId: customer.id, amountCents: 1, dueDate: now } })
    await db.timelineEvent.createMany({ data: Array.from({ length: n }, (_, i) => ({ orgId: id, action: 'CUSTOMER_UPDATED', description: `Linha\n"${i}" ção`, createdAt: january(i), ...(i ? { metadata: { i, valor: 1.1, lista: [null, 'é'] } } : { customerId: customer.id }) })) })
    await db.timelineEvent.createMany({ data: [
      { orgId: id, action: 'PAYMENT_RECEIVED', createdAt: january(1) }, { orgId: id, action: 'OPERATIONAL_STATE_CHANGED', createdAt: january(1) },
      { orgId: id, action: 'EVENTO_NOVO', createdAt: january(1) }, { orgId: id, action: 'CUSTOMER_UPDATED', createdAt: january(1), chargeId: charge.id },
      { orgId: id, action: 'CUSTOMER_UPDATED', createdAt: new Date('2024-02-01T00:00:00Z') },
    ] })
    return customer.id
  }

  it('nasce desligada: sem a variável, sem política ou com ela desligada, nada sai', async () => {
    await db.timelineEvent.create({ data: { orgId, action: 'EXECUTION_BLOCKED', createdAt: ago(900) } })
    const apply = () => applyRetention(db, { orgId, category: 'execution-blocked', operator, now })
    await expect(apply()).rejects.toThrow('Sem política ligada')
    await setRetentionPolicy(db, { orgId, category: 'execution-blocked', days: 90, enabled: false, approvedBy: operator })
    await expect(apply()).rejects.toThrow('Sem política ligada')
    await enable('execution-blocked', 90)
    delete process.env.RETENTION_ENFORCEMENT
    await expect(apply()).rejects.toThrow('RETENTION_ENFORCEMENT')
    expect(await db.timelineEvent.count({ where: { orgId } })).toBe(1)
  })

  it('recusa categoria protegida e prazo abaixo do mínimo; a Timeline exige arquivo', async () => {
    for (const category of ['finance', 'audit', 'timeline-evidence', 'timeline-state', 'whatsapp-messages', 'customers', 'usage', 'toString']) {
      await expect(enable(category, 3_000)).rejects.toThrow('não vence por idade')
      await expect(applyRetention(db, { orgId, category, operator, now })).rejects.toThrow('não vence por idade')
    }
    for (const [category, rule] of Object.entries(RETENTION_RULES)) await expect(enable(category, rule.minDays - 1)).rejects.toThrow('Prazo inválido')
    await enable('timeline', 365)
    await expect(applyRetention(db, { orgId, category: 'timeline', operator, now })).rejects.toThrow('arquivo histórico')
  })

  it('apaga em cada categoria só o que venceu, só da empresa, e a simulação acerta a quantidade', async () => {
    for (const id of [orgId, other]) {
      const user = await db.user.create({ data: { orgId: id, email: `${randomUUID()}@teste.invalid`, role: 'ADMIN' } })
      const run = (eventType: string, days: number) => ({ orgId: id, action: 'EXECUTION_EVENT', createdAt: ago(days), metadata: { eventType } })
      await db.timelineEvent.createMany({ data: [run('EXECUTION_BLOCKED', 91), run('EXECUTION_FAILED', 91), run('EXECUTION_BLOCKED', 89), run('EXECUTION_EXECUTED', 900), run('EXECUTION_STARTED', 900), run('AUTH_BLOCKED_EXECUTION', 900)] })
      for (const [i, readAt, created] of [[0, ago(181), 400], [1, ago(1), 400], [2, null, 366], [3, null, 200]] as const) {
        await db.notification.create({ data: { orgId: id, eventKey: `k${i}`, payloadHash: 'h', type: 'T', title: 't', message: 'm', severity: 'INFO', source: 's', occurredAt: now, recipients: { create: { userId: user.id, readAt, createdAt: ago(created) } } } })
      }
      await db.whatsAppWebhookEvent.createMany({ data: ([['PROCESSED', 31], ['PROCESSED', 29], ['FAILED', 89], ['FAILED', 91], ['RECEIVED', 900]] as const).map(([status, days]) => ({ orgId: id, provider: 'p', eventType: 'e', payload: {}, status, createdAt: ago(days) })) })
      const outbox = (eventType: string, status: string, days: number) => ({ id: randomUUID(), orgId: id, eventType, status, processedAt: status === 'PROCESSED' ? ago(days) : null, updatedAt: ago(days), aggregateType: 'a', aggregateId: 'a', correlationId: 'c', idempotencyKey: randomUUID(), payload: {} })
      const failed = outbox('X', 'FAILED', 100)
      await db.operationalOutboxEvent.createMany({ data: [outbox('X', 'PROCESSED', 31), outbox('X', 'PROCESSED', 29), outbox('X', 'PENDING', 900), outbox('FINANCIAL_REPORT_DUE', 'PROCESSED', 900), outbox('FINANCIAL_LEDGER_MONITOR_CHANGED', 'PROCESSED', 900), outbox('X', 'FAILED', 181), failed] })
      const endpoint = await db.webhookEndpoint.create({ data: { orgId: id, url: 'https://exemplo.invalid', secret: 's', events: [] } })
      await db.webhookDelivery.createMany({ data: ([['SUCCESS', 91, null], ['SUCCESS', 89, null], ['PENDING', 900, null], ['SUCCESS', 900, `outbox:${failed.id}:endpoint:${endpoint.id}`]] as const).map(([status, days, idempotencyKey]) => ({ endpointId: endpoint.id, eventType: 'e', payload: {}, status, createdAt: ago(days), idempotencyKey })) })
      await db.idempotencyRecord.createMany({ data: ([['customers.create', 'COMPLETED', 31], ['customers.create', 'COMPLETED', 29], ['customers.create', 'PROCESSING', 900], ['finance.pay_charge', 'COMPLETED', 900], ['whatsapp.send_message', 'COMPLETED', 900], ['DEMO_BOOTSTRAP', 'COMPLETED', 900], ['escopo.novo', 'COMPLETED', 900]] as const).map(([scope, status, days], i) => ({ orgId: id, scope, key: `k${i}`, payloadHash: 'h', status, updatedAt: ago(days) })) })
      await db.userSession.createMany({ data: ([[91, null], [89, null], [-1, 900]] as const).map(([expired, revoked]) => ({ id: randomUUID(), orgId: id, userId: user.id, sessionVersion: 0, expiresAt: ago(expired), revokedAt: revoked ? ago(revoked) : null })) })
    }
    const expected = { 'execution-blocked': [6, 2], notifications: [4, 2], 'whatsapp-events': [5, 2], outbox: [7, 2], 'webhook-deliveries': [4, 1], idempotency: [7, 1], sessions: [3, 1] } as Record<string, [number, number]>
    for (const [category, [total, eligible]] of Object.entries(expected)) {
      const preview = await previewRetention(db, { orgId, category, now })
      expect([category, preview.total, preview.eligible]).toEqual([category, total, eligible])
      await enable(category, RETENTION_RULES[category as keyof typeof RETENTION_RULES].days)
      expect(await applyRetention(db, { orgId, category, operator, now, batch: 1 })).toMatchObject({ affected: eligible, status: 'COMPLETED' })
      expect(await applyRetention(db, { orgId, category, operator, now })).toMatchObject({ affected: 0 })
      expect(await previewRetention(db, { orgId, category, now })).toMatchObject({ total: total - eligible, eligible: 0 })
      expect(await previewRetention(db, { orgId: other, category, now })).toMatchObject({ total, eligible })
    }
    expect(await db.notification.count({ where: { orgId } })).toBe(4)
  })

  it('interrompida, continua do que restou; desligar a política vale para o próximo lote; duas ao mesmo tempo não somam errado', async () => {
    await db.timelineEvent.createMany({ data: Array.from({ length: 50 }, () => ({ orgId, action: 'EXECUTION_BLOCKED', createdAt: ago(200) })) })
    await enable('execution-blocked', 90)
    const input = { orgId, category: 'execution-blocked', operator, now, batch: 10 }
    expect(await applyRetention(db, { ...input, maxBatches: 2 })).toMatchObject({ affected: 20, status: 'PARTIAL' })
    const outcomes = await Promise.allSettled([applyRetention(db, { ...input, maxBatches: 1 }), applyRetention(db, { ...input, maxBatches: 1 })])
    const done = outcomes.reduce((sum, o) => sum + (o.status === 'fulfilled' ? o.value.affected : 0), 0)
    for (const o of outcomes) if (o.status === 'rejected') expect(String(o.reason)).toContain('Já existe uma manutenção')
    expect(await db.timelineEvent.count({ where: { orgId } })).toBe(30 - done)
    await setRetentionPolicy(db, { orgId, category: 'execution-blocked', days: 90, enabled: false, approvedBy: operator })
    await expect(applyRetention(db, input)).rejects.toThrow('Sem política ligada')
    const recorded = await db.maintenanceRun.aggregate({ where: { orgId, kind: 'RETENTION' }, _sum: { affected: true } })
    expect(recorded._sum.affected).toBe(20 + done)
  })

  it('arquiva, descarta e recupera: o banco volta idêntico, e repetir cada passo não muda nada', async () => {
    await seedJanuary(orgId); await seedJanuary(other, 10)
    const [original, otherBefore] = [await snapshot(orgId), await snapshot(other)]
    const input = { orgId, dir, month: '2024-01', operator, key, now }
    await enable('timeline', 365)
    await expect(pruneMonth(db, input)).rejects.toThrow('Não há arquivo')
    expect(await archiveMonth(db, input)).toEqual({ month: '2024-01', records: 2_500, skipped: false })
    expect(await archiveMonth(db, input)).toEqual({ month: '2024-01', records: 2_500, skipped: true })
    expect(await snapshot(orgId)).toBe(original)
    const raw = await readFile(join(dir, `timeline-${orgId}-2024-01.nexoarq`))
    expect(raw.includes('CUSTOMER_UPDATED')).toBe(false)
    expect(raw.length).toBeLessThan(original.length / 3)
    expect(raw.includes(key)).toBe(false)

    expect(await pruneMonth(db, { ...input, maxBatches: 1 })).toMatchObject({ affected: 1_000, status: 'PARTIAL' })
    expect(await pruneMonth(db, input)).toMatchObject({ affected: 1_500, skipped: 0, status: 'COMPLETED' })
    expect(await db.timelineEvent.count({ where: { orgId } })).toBe(5)
    expect(await pruneMonth(db, input)).toMatchObject({ affected: 0 })

    const partial = await restoreMonth(db, { ...input, fromAt: new Date('2024-01-10T00:00:00Z'), toAt: new Date('2024-01-11T00:00:00Z') })
    expect(partial.affected).toBe(await db.timelineEvent.count({ where: { orgId, createdAt: { gte: new Date('2024-01-10T00:00:00Z'), lt: new Date('2024-01-11T00:00:00Z') } } }))
    const [a, b] = await Promise.allSettled([restoreMonth(db, input), restoreMonth(db, input)])
    for (const o of [a, b]) if (o.status === 'rejected') expect(String(o.reason)).toContain('Já existe uma manutenção')
    await restoreMonth(db, input)
    expect(await restoreMonth(db, input)).toMatchObject({ affected: 0, skipped: 2_500 })
    expect(await snapshot(orgId)).toBe(original)
    expect(await snapshot(other)).toBe(otherBefore)
  })

  it('não descarta linha alterada depois do arquivo nem dentro do prazo, e religa só cadastro da própria empresa', async () => {
    const customerId = await seedJanuary(orgId, 20)
    const input = { orgId, dir, month: '2024-01', operator, key, now }
    await archiveMonth(db, input)
    await enable('timeline', 3_650)
    expect(await pruneMonth(db, input)).toMatchObject({ affected: 0, skipped: 20 })
    expect(await db.dataArchive.findFirst({ where: { orgId } })).toMatchObject({ prunedAt: null })
    await enable('timeline', 365)
    const changed = await db.timelineEvent.findFirstOrThrow({ where: { orgId, action: 'CUSTOMER_UPDATED', customerId: null, chargeId: null, createdAt: { lt: new Date('2024-02-01T00:00:00Z') } } })
    await db.timelineEvent.update({ where: { id: changed.id }, data: { description: 'corrigida' } })
    expect(await pruneMonth(db, input)).toMatchObject({ affected: 19, skipped: 1 })
    await db.charge.deleteMany({ where: { orgId } })
    await db.customer.update({ where: { id: customerId }, data: { orgId: other } })
    await restoreMonth(db, input)
    expect(await db.timelineEvent.count({ where: { orgId, customerId: { not: null } } })).toBe(0)
    expect(await db.timelineEvent.findUniqueOrThrow({ where: { id: changed.id } })).toMatchObject({ description: 'corrigida' })
  })

  it('recusa arquivo cortado, alterado, de outra empresa ou com outra chave, sem apagar nada', async () => {
    await seedJanuary(orgId, 1_200); await seedJanuary(other, 5)
    const input = { orgId, dir, month: '2024-01', operator, key, now }
    await archiveMonth(db, input); await archiveMonth(db, { ...input, orgId: other })
    await enable('timeline', 365)
    const [path, otherPath] = [orgId, other].map((id) => join(dir, `timeline-${id}-2024-01.nexoarq`))
    const good = await readFile(path), total = await db.timelineEvent.count({ where: { orgId } })
    const manifest = await db.dataArchive.findFirstOrThrow({ where: { orgId } })
    const refuse = async (message: string, k = key) => {
      for (const action of [pruneMonth, restoreMonth]) await expect(action(db, { ...input, key: k })).rejects.toThrow(message)
      expect(await db.timelineEvent.count({ where: { orgId } })).toBe(total)
    }
    await refuse('outra chave', randomBytes(32))
    await truncate(path, good.length - 40); await refuse('sha256')
    const flipped = Buffer.from(good); flipped[good.length - 60] ^= 1
    await writeFile(path, flipped); await refuse('sha256')
    // Mesmo com o manifesto adulterado, a cifra recusa.
    const { createHash } = await import('crypto')
    const forge = async (data: Buffer) => { await writeFile(path, data); await db.dataArchive.update({ where: { id: manifest.id }, data: { sha256: createHash('sha256').update(data).digest('hex') } }) }
    await forge(flipped); await refuse('corrompido')
    await forge(good.subarray(0, good.length - 40)); await refuse('incompleto')
    await forge(await readFile(otherPath)); await refuse('outra empresa')
    await forge(good); expect((await verifyMonth(db, input)).records).toBe(1_200)
    await rm(path); await refuse('não encontrado')
  })

  it('interrompido na gravação, não deixa manifesto nem arquivo com nome final, e a repetição completa', async () => {
    await seedJanuary(orgId, 1_500)
    const input = { orgId, dir, month: '2024-01', operator, key, now }
    let reads = 0
    const failing = new Proxy(db, { get: (target, prop) => prop === '$queryRaw' ? (...args: unknown[]) => { reads += 1; if (reads === 2) throw new Error('queda'); return (target.$queryRaw as any)(...args) } : (target as any)[prop] })
    await expect(archiveMonth(failing, input)).rejects.toThrow('queda')
    expect((await readdir(dir)).filter((name) => name.includes(orgId))).toEqual([])
    expect(await db.dataArchive.count({ where: { orgId } })).toBe(0)
    expect(await db.maintenanceRun.findFirst({ where: { orgId } })).toMatchObject({ status: 'FAILED', detail: 'queda' })
    expect(await archiveMonth(db, input)).toMatchObject({ records: 1_500 })
    await expect(archiveMonth(db, { ...input, month: '2026-12' })).rejects.toThrow('mês já encerrado')
  })

  it('duas execuções do mesmo mês: a atrasada não troca o arquivo já registrado nem deixa resto', async () => {
    await seedJanuary(orgId, 1_500)
    const input = { orgId, dir, month: '2024-01', operator, key, now }
    let release!: () => void, reached!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve }), reading = new Promise<void>((resolve) => { reached = resolve })
    const late = new Proxy(db, { get: (target, prop) => prop === '$queryRaw' ? async (...args: unknown[]) => { reached(); await gate; return (target.$queryRaw as any)(...args) } : (target as any)[prop] })
    const second = archiveMonth(late, input).catch((error: Error) => error)
    await reading
    expect(await archiveMonth(db, input)).toMatchObject({ records: 1_500, skipped: false })
    release()
    expect(await second).toMatchObject({ message: 'Este mês já foi arquivado por outra execução.' })
    expect((await verifyMonth(db, input)).records).toBe(1_500)
    expect((await readdir(dir)).filter((name) => name.includes(orgId))).toEqual([`timeline-${orgId}-2024-01.nexoarq`])
  })

  it('a ferramenta do operador faz o ciclo completo e exige os dados obrigatórios', async () => {
    await seedJanuary(orgId, 30)
    const [oldKey, out] = [process.env.ARCHIVE_ENCRYPTION_KEY, [] as any[]]
    process.env.ARCHIVE_ENCRYPTION_KEY = key.toString('base64')
    const cli = (line: string) => runMaintenance(line.split(' '), db, (text) => out.push(JSON.parse(text)))
    try {
      const base = `--org ${orgId} --from 2024-01 --to 2024-02 --dir ${dir}`
      await expect(cli(`archive ${base}`)).rejects.toThrow('--operator')
      await expect(cli('archive --org nao-existe')).rejects.toThrow('não encontrada')
      await expect(cli(`policy --org ${orgId} --category timeline --days 90 --operator w`)).rejects.toThrow('--on ou --off')
      for (const line of [`archive ${base} --operator w`, `verify ${base}`, `policy --org ${orgId} --category timeline --days 365 --on --operator w`, `prune ${base} --operator w`, `restore ${base} --operator w`]) await cli(line)
      expect(out.slice(0, 4).map((o) => o.records)).toEqual([30, 1, 30, 1])
      expect(out.slice(5).map((o) => o.affected)).toEqual([30, 1, 30, 1])
      process.env.ARCHIVE_ENCRYPTION_KEY = 'curta'
      await expect(cli(`verify ${base}`)).rejects.toThrow('32 bytes')
    } finally { if (oldKey === undefined) delete process.env.ARCHIVE_ENCRYPTION_KEY; else process.env.ARCHIVE_ENCRYPTION_KEY = oldKey }
  })
})
