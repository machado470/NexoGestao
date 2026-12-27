import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

/**
 * TL-09 — Central de Armazenamento, SOMENTE LEITURA. A empresa vê só o que é dela; a visão de todas as empresas é uma
 * rota separada, da administração da plataforma. Tudo em SQL direto, com a empresa em cada consulta, dentro de uma
 * transação que o banco impede de gravar.
 *
 * O PostgreSQL não mede bytes por empresa. O consumo é estimado: linhas da empresa x tamanho médio da linha na tabela,
 * com índices.
 */
const DAY = 86_400_000
export const WEEKS = 12
/** Manutenção que não terminou neste prazo foi interrompida (o processo caiu). */
const STUCK_MS = 2 * 60 * 60_000
const BACKUP_MAX_DAYS = 7

/** As tabelas que crescem com o uso. As demais somam pouco e ficam fora da estimativa. */
export const STORAGE_TABLES = [
  ['TimelineEvent', 'Histórico (Timeline)'], ['AuditEvent', 'Auditoria'], ['WhatsAppMessage', 'Mensagens do WhatsApp'],
  ['WhatsAppWebhookEvent', 'Eventos recebidos do WhatsApp'], ['OperationalOutboxEvent', 'Fila de saída'], ['Notification', 'Notificações'],
  ['IdempotencyRecord', 'Registros de repetição segura'], ['UsageMetric', 'Métricas de uso'], ['ServiceOrder', 'Ordens de serviço'],
  ['Appointment', 'Agendamentos'], ['Charge', 'Cobranças'], ['Payment', 'Pagamentos'], ['Customer', 'Clientes'], ['UserSession', 'Sessões'],
] as const

export type StorageAlert = { severity: 'warning' | 'info'; title: string; description: string }
type Run = { kind: string; category: string; status: string; affected: number; skipped: number; detail: string | null; startedAt: Date; finishedAt: Date | null }
type Tx = Prisma.TransactionClient

export function weeklyGrowthAlert(weeks: number[]): StorageAlert | null {
  // A semana atual ainda não acabou: compara a última completa com a média das quatro anteriores.
  const last = weeks[weeks.length - 2] ?? 0
  const base = weeks.slice(-6, -2)
  const average = base.reduce((sum, n) => sum + n, 0) / Math.max(1, base.length)
  if (last < 1_000 || last <= average * 2) return null
  return { severity: 'warning', title: 'Histórico crescendo acima do normal', description: `${last.toLocaleString('pt-BR')} eventos na última semana completa; a média das quatro anteriores era ${Math.round(average).toLocaleString('pt-BR')}.` }
}

const backupAlert = (last: Date | null, now: Date): StorageAlert | null =>
  !last ? { severity: 'warning', title: 'Nenhuma cópia conferida registrada', description: 'Ainda não há registro de uma cópia do banco restaurada e conferida.' }
    : now.getTime() - last.getTime() > BACKUP_MAX_DAYS * DAY ? { severity: 'warning', title: 'Cópia conferida desatualizada', description: `A última cópia restaurada e conferida tem mais de ${BACKUP_MAX_DAYS} dias.` } : null

@Injectable()
export class StorageService {
  constructor(private readonly prisma: PrismaService) {}

  private read<T>(work: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('transaction_read_only', 'on', true), set_config('statement_timeout', '20000', true)`
      return work(tx)
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000, maxWait: 10_000 })
  }

  /** Bytes por linha, com índices. Tabela nunca analisada (`reltuples` = -1) não tem média confiável. */
  private async rowSizes(tx: Tx) {
    const rows = await tx.$queryRaw<Array<{ table: string; bytes: number; rows: number }>>`
      SELECT c.relname AS "table", pg_total_relation_size(c.oid)::float8 AS bytes, c.reltuples::float8 AS rows
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relkind = 'r'`
    return new Map(rows.map((row) => [row.table, row]))
  }

  private async lastBackup(tx: Tx) {
    const [row] = await tx.$queryRaw<Array<{ at: Date | null }>>`SELECT MAX("finishedAt") AS at FROM "MaintenanceRun" WHERE "kind" = 'BACKUP' AND "orgId" IS NULL AND "status" = 'COMPLETED'`
    return row?.at ?? null
  }

  private runView = (run: Run, now: Date) => ({
    kind: run.kind, category: run.category, affected: run.affected, skipped: run.skipped,
    status: run.status === 'RUNNING' && now.getTime() - run.startedAt.getTime() > STUCK_MS ? 'INTERRUPTED' : run.status,
    detail: run.detail, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null,
  })

  organization(orgId: string, now = new Date()) {
    return this.read(async (tx) => {
      const sizes = await this.rowSizes(tx)
      const counts = await tx.$queryRaw<Array<{ table: string; rows: number }>>(Prisma.join(STORAGE_TABLES.map(([table]) =>
        Prisma.sql`SELECT ${table} AS "table", COUNT(*)::float8 AS rows FROM ${Prisma.raw(`"${table}"`)} WHERE "orgId" = ${orgId}`), ' UNION ALL '))
      const tables = STORAGE_TABLES.map(([table, label]) => {
        const rows = counts.find((c) => c.table === table)?.rows ?? 0
        const size = sizes.get(table)
        return { key: table, label, rows, bytes: size && size.rows > 0 ? Math.round(rows * size.bytes / size.rows) : null }
      }).sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0) || b.rows - a.rows)

      const start = new Date(now.getTime() - WEEKS * 7 * DAY)
      const grouped = await tx.$queryRaw<Array<{ week: number; events: number }>>`
        SELECT FLOOR(EXTRACT(EPOCH FROM "createdAt" - ${start.toISOString()}::timestamp) / 604800)::int AS week, COUNT(*)::float8 AS events
        FROM "TimelineEvent" WHERE "orgId" = ${orgId} AND "createdAt" >= ${start.toISOString()}::timestamp AND "createdAt" < ${now.toISOString()}::timestamp GROUP BY 1`
      const growth = Array.from({ length: WEEKS }, (_, i) => ({ from: new Date(start.getTime() + i * 7 * DAY).toISOString(), events: grouped.find((g) => g.week === i)?.events ?? 0 }))

      const archives = await tx.$queryRaw<Array<{ category: string; fromAt: Date; toAt: Date; records: number; bytes: number; verifiedAt: Date | null; prunedAt: Date | null }>>`
        SELECT "category", "fromAt", "toAt", "records", "bytes"::float8 AS bytes, "verifiedAt", "prunedAt" FROM "DataArchive" WHERE "orgId" = ${orgId} ORDER BY "fromAt" DESC LIMIT 60`
      const runs = (await tx.$queryRaw<Run[]>`
        SELECT "kind", "category", "status", "affected", "skipped", "detail", "startedAt", "finishedAt" FROM "MaintenanceRun" WHERE "orgId" = ${orgId} ORDER BY "startedAt" DESC LIMIT 30`).map((run) => this.runView(run, now))
      const policies = await tx.$queryRaw<Array<{ category: string; days: number; enabled: boolean }>>`
        SELECT "category", "days", "enabled" FROM "RetentionPolicy" WHERE "orgId" = ${orgId} ORDER BY "category"`
      const lastBackupAt = await this.lastBackup(tx)

      const alerts: StorageAlert[] = []
      const growing = weeklyGrowthAlert(growth.map((week) => week.events)); if (growing) alerts.push(growing)
      const backup = backupAlert(lastBackupAt, now); if (backup) alerts.push(backup)
      const broken = runs.filter((run) => run.status === 'FAILED' || run.status === 'INTERRUPTED').length
      if (broken) alerts.push({ severity: 'warning', title: 'Manutenção não concluída', description: `${broken} das últimas ${runs.length} manutenções falharam ou foram interrompidas. Repetir é seguro.` })
      const stale = archives.filter((a) => !a.verifiedAt || now.getTime() - a.verifiedAt.getTime() > 180 * DAY).length
      if (stale) alerts.push({ severity: 'info', title: 'Arquivos sem conferência recente', description: `${stale} arquivos históricos não são conferidos há mais de 180 dias.` })

      return {
        evaluatedAt: now.toISOString(), readOnly: true as const,
        totals: { rows: tables.reduce((sum, t) => sum + t.rows, 0), bytes: tables.reduce((sum, t) => sum + (t.bytes ?? 0), 0) },
        tables, growth, alerts, runs, policies, lastBackupAt: lastBackupAt?.toISOString() ?? null,
        archives: archives.map((a) => ({ ...a, fromAt: a.fromAt.toISOString(), toAt: a.toAt.toISOString(), verifiedAt: a.verifiedAt?.toISOString() ?? null, prunedAt: a.prunedAt?.toISOString() ?? null })),
      }
    })
  }

  /** Todas as empresas: só pela rota da administração da plataforma. */
  platform(now = new Date()) {
    return this.read(async (tx) => {
      const sizes = await this.rowSizes(tx)
      const [{ bytes: databaseBytes }] = await tx.$queryRaw<Array<{ bytes: number }>>`SELECT pg_database_size(current_database())::float8 AS bytes`
      const usable = STORAGE_TABLES.filter(([table]) => (sizes.get(table)?.rows ?? 0) > 0)
      const organizations = usable.length ? await tx.$queryRaw<Array<{ orgId: string; name: string; rows: number; bytes: number; timeline: number }>>(Prisma.sql`
        SELECT u."orgId", o."name", SUM(u.rows)::float8 AS rows, SUM(u.rows * u.width)::float8 AS bytes, COALESCE(SUM(u.rows) FILTER (WHERE u.source = 'TimelineEvent'), 0)::float8 AS timeline
        FROM (${Prisma.join(usable.map(([table]) => { const size = sizes.get(table)!; return Prisma.sql`SELECT "orgId", ${table} AS source, COUNT(*)::float8 AS rows, ${size.bytes / size.rows}::float8 AS width FROM ${Prisma.raw(`"${table}"`)} GROUP BY "orgId"` }), ' UNION ALL ')}) u
        JOIN "Organization" o ON o.id = u."orgId" GROUP BY 1, 2 ORDER BY bytes DESC, rows DESC LIMIT 50`) : []
      const backups = await tx.$queryRaw<Array<{ finishedAt: Date; sha256: string | null }>>`
        SELECT "finishedAt", "detail" AS sha256 FROM "MaintenanceRun" WHERE "kind" = 'BACKUP' AND "orgId" IS NULL AND "status" = 'COMPLETED' AND "finishedAt" IS NOT NULL ORDER BY "finishedAt" DESC LIMIT 10`
      const limit = Number(process.env.DATABASE_VOLUME_MB)
      const volumeBytes = Number.isFinite(limit) && limit > 0 ? limit * 1_048_576 : null
      const alerts: StorageAlert[] = []
      if (volumeBytes && databaseBytes / volumeBytes >= 0.7) alerts.push({ severity: 'warning', title: 'Volume do banco perto do limite', description: `O banco ocupa ${Math.round(databaseBytes / volumeBytes * 100)}% do volume, sem contar o log de transações.` })
      const backup = backupAlert(backups[0]?.finishedAt ?? null, now); if (backup) alerts.push(backup)
      return {
        evaluatedAt: now.toISOString(), readOnly: true as const, databaseBytes, volumeBytes, organizations, alerts,
        tables: [...sizes.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 10).map(({ table, bytes }) => ({ key: table, bytes })),
        backups: backups.map((b) => ({ finishedAt: b.finishedAt.toISOString(), sha256: b.sha256 })),
      }
    })
  }
}
