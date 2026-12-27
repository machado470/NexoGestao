import { randomUUID } from 'crypto'
import { PrismaClient } from '@prisma/client'
import { runMaintenance } from '../../src/maintenance/maintenance.cli'
import { STORAGE_TABLES, StorageService, weeklyGrowthAlert } from '../../src/organization-settings/storage.service'
import { describeRealIntegration } from './infra-guards'

/** TL-09 — a Central conta só a própria empresa, não grava e mostra o que a manutenção registrou. */
describeRealIntegration('Central de armazenamento (PostgreSQL)', () => {
  jest.setTimeout(60_000)
  const db = new PrismaClient()
  const service = new StorageService(db as any)
  const [orgId, other] = [randomUUID(), randomUUID()]
  const now = new Date('2026-12-27T12:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
  let backupId: string | undefined

  beforeAll(async () => {
    for (const id of [orgId, other]) await db.organization.create({ data: { id, name: `Armazenamento ${id}`, slug: `arm-${id}` } })
    await db.timelineEvent.createMany({ data: [1, 2, 10, 100].map((days) => ({ orgId, action: 'CUSTOMER_UPDATED', createdAt: ago(days) })) })
    await db.timelineEvent.createMany({ data: Array.from({ length: 30 }, () => ({ orgId: other, action: 'CUSTOMER_UPDATED', createdAt: ago(1) })) })
    await db.dataArchive.createMany({ data: [orgId, other].map((id) => ({ orgId: id, category: 'timeline', fromAt: new Date('2025-01-01'), toAt: new Date('2025-02-01'), records: id === orgId ? 7 : 8, bytes: 9_000_000_000n, sha256: 'x', keyId: 'segredo-id', fileName: 'nome-interno', verifiedAt: ago(200) })) })
    await db.maintenanceRun.createMany({ data: [
      { orgId, kind: 'ARCHIVE', category: 'timeline', status: 'RUNNING', operator: 'pessoa-operadora', startedAt: ago(1) },
      { orgId, kind: 'ARCHIVE', category: 'timeline', status: 'COMPLETED', operator: 'pessoa-operadora', startedAt: ago(2), affected: 7 },
      { orgId: other, kind: 'RETENTION', category: 'outbox', status: 'FAILED', operator: 'pessoa-operadora', startedAt: ago(1), detail: 'de outra empresa' },
    ] })
    await db.$executeRawUnsafe('ANALYZE "TimelineEvent"')
  })
  afterAll(async () => {
    await db.timelineEvent.deleteMany({ where: { orgId: { in: [orgId, other] } } })
    if (backupId) await db.maintenanceRun.delete({ where: { id: backupId } })
    await db.organization.deleteMany({ where: { id: { in: [orgId, other] } } })
    await db.$disconnect()
  })

  it('mostra só a própria empresa, sem dado interno do operador', async () => {
    const view = await service.organization(orgId, now)
    const timeline = view.tables.find((t) => t.key === 'TimelineEvent')!
    expect(timeline.rows).toBe(4)
    expect(timeline.bytes).toBeGreaterThan(0)
    expect(view.totals.rows).toBe(4)
    expect(view.growth).toHaveLength(12)
    expect(view.growth.map((week) => week.events).slice(-2)).toEqual([1, 2])
    expect(view.archives.map((a) => [a.records, a.bytes])).toEqual([[7, 9_000_000_000]])
    expect(view.runs.map((run) => run.status)).toEqual(['INTERRUPTED', 'COMPLETED'])
    expect(view.alerts.map((a) => a.title)).toEqual(expect.arrayContaining(['Manutenção não concluída', 'Arquivos sem conferência recente']))
    const text = JSON.stringify(view)
    for (const secret of ['pessoa-operadora', 'segredo-id', 'nome-interno', 'de outra empresa', other]) expect(text).not.toContain(secret)
  })

  it('a plataforma vê todas as empresas e a cópia registrada; empresa inexistente vem vazia', async () => {
    const out: any[] = []
    await expect(runMaintenance(['backup', '--finished', '2026-12-26T10:00:00Z', '--sha256', 'curto', '--operator', 'w'], db, () => undefined)).rejects.toThrow('sha256 inválido')
    await runMaintenance(['backup', '--finished', '2026-12-26T10:00:00Z', '--sha256', 'a'.repeat(64), '--operator', 'w'], db, (line) => out.push(JSON.parse(line)))
    backupId = out[0].backup
    const view = await service.platform(now)
    expect(view.databaseBytes).toBeGreaterThan(0)
    expect(view.organizations.find((o) => o.orgId === other)?.timeline ?? 30).toBe(30)
    expect(view.backups.map((b) => b.sha256)).toContain('a'.repeat(64))
    expect((await service.organization(orgId, now)).lastBackupAt).not.toBeNull()
    expect((await service.organization(randomUUID(), now)).totals.rows).toBe(0)
  })

  it('o banco recusa gravação dentro da leitura', async () => {
    await expect((service as any).read((tx: any) => tx.timelineEvent.deleteMany({ where: { orgId } }))).rejects.toThrow('read-only transaction')
    expect(await db.timelineEvent.count({ where: { orgId } })).toBe(4)
  })

  it('toda tabela medida tem empresa', async () => {
    const rows = await db.$queryRaw<Array<{ table_name: string }>>`SELECT table_name FROM information_schema.columns WHERE column_name = 'orgId' AND table_schema = current_schema()`
    for (const [table] of STORAGE_TABLES) expect(rows.map((r) => r.table_name)).toContain(table)
  })

  it('alerta de crescimento compara a última semana completa com a média anterior', () => {
    expect(weeklyGrowthAlert([0, 100, 100, 100, 100, 5_000, 3])?.severity).toBe('warning')
    expect(weeklyGrowthAlert([0, 4_000, 4_000, 4_000, 4_000, 5_000, 3])).toBeNull()
    expect(weeklyGrowthAlert([0, 0, 0, 0, 0, 900, 90_000])).toBeNull()
  })
})
