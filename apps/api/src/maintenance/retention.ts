import { Prisma, type PrismaClient } from '@prisma/client'
import { retentionRule } from './retention-rules'

/**
 * TL-07 — descarte por empresa e categoria, DESLIGADO por padrão. Só apaga com as três condições juntas: a variável
 * RETENTION_ENFORCEMENT=on no processo, a política da empresa ligada (com quem aprovou) e o comando do operador.
 * Nada aqui é agendado e não existe rota HTTP para isto.
 */
export const RETENTION_BATCH = 1_000
type Db = PrismaClient
export type RunResult = { runId: string; affected: number; skipped: number; status: 'COMPLETED' | 'PARTIAL' }

export const enforcementOn = (env: NodeJS.ProcessEnv = process.env) => (env.RETENTION_ENFORCEMENT ?? '').trim().toLowerCase() === 'on'

/** Conta o que venceria. O banco recusa gravação nesta transação. */
export async function previewRetention(db: Db, input: { orgId: string; category: string; days?: number; now?: Date }) {
  const rule = retentionRule(input.category)
  const days = assertDays(input.category, input.days ?? rule.days)
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('transaction_read_only', 'on', true)`
    const [row] = await tx.$queryRaw<Array<{ total: number; eligible: number }>>(Prisma.sql`
      SELECT COUNT(*)::float8 AS total, COUNT(*) FILTER (WHERE ${rule.expired(input.now ?? new Date(), days)})::float8 AS eligible FROM ${rule.from(input.orgId)}`)
    return { ...row, days }
  }, { timeout: 60_000 })
}

export function assertDays(category: string, days: number) {
  const { minDays } = retentionRule(category)
  if (!Number.isInteger(days) || days < minDays || days > 3_650) throw new Error(`Prazo inválido para "${category}": use de ${minDays} a 3650 dias.`)
  return days
}

export async function setRetentionPolicy(db: Db, input: { orgId: string; category: string; days: number; enabled: boolean; approvedBy: string }) {
  assertDays(input.category, input.days)
  if (!input.approvedBy.trim()) throw new Error('Informe quem aprovou a política.')
  const data = { days: input.days, enabled: input.enabled, approvedBy: input.approvedBy.trim(), approvedAt: new Date() }
  const key = { orgId: input.orgId, category: input.category }
  return db.$transaction(async (tx) => {
    const policy = await tx.retentionPolicy.upsert({ where: { orgId_category: key }, create: { ...key, ...data }, update: data })
    await tx.maintenanceRun.create({ data: { ...key, kind: 'POLICY', status: 'COMPLETED', operator: data.approvedBy, finishedAt: new Date(), detail: `${input.enabled ? 'Ligada' : 'Desligada'}, ${input.days} dias` } })
    return policy
  })
}

/** Lida de novo a cada lote: desligar a política ou aumentar o prazo vale para o lote seguinte. */
export async function assertEnabled(tx: Prisma.TransactionClient, orgId: string, category: string, now: Date) {
  if (!enforcementOn()) throw new Error('Descarte desligado neste ambiente (RETENTION_ENFORCEMENT).')
  const [policy] = await tx.$queryRaw<Array<{ days: number; enabled: boolean }>>`
    SELECT "days", "enabled" FROM "RetentionPolicy" WHERE "orgId" = ${orgId} AND "category" = ${category} FOR SHARE`
  if (!policy?.enabled) throw new Error(`Sem política ligada para "${category}" nesta empresa.`)
  return retentionRule(category).expired(now, assertDays(category, policy.days))
}

/** Uma manutenção por empresa e categoria de cada vez; a trava some com a transação, mesmo se o processo cair. */
export async function lockMaintenance(tx: Prisma.TransactionClient, orgId: string, category: string) {
  const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`maintenance:${orgId}:${category}`}, 0)) AS locked`
  if (!locked) throw new Error('Já existe uma manutenção em andamento para esta empresa e categoria.')
}

/** Registra o começo, o andamento e o fim. O que ficou em RUNNING de um processo que caiu aparece como interrompido. */
export async function trackRun(
  db: Db,
  input: { orgId: string; category: string; kind: string; operator: string; cutoffAt?: Date },
  work: (runId: string) => Promise<{ affected: number; skipped: number; partial?: boolean; detail?: string }>,
): Promise<RunResult> {
  if (!input.operator.trim()) throw new Error('Informe o operador.')
  const { id } = await db.maintenanceRun.create({ data: { ...input, status: 'RUNNING' } })
  try {
    const { affected, skipped, partial, detail } = await work(id)
    const status = partial ? 'PARTIAL' as const : 'COMPLETED' as const
    await db.maintenanceRun.update({ where: { id }, data: { status, affected, skipped, detail, finishedAt: new Date() } })
    return { runId: id, affected, skipped, status }
  } catch (error) {
    // Só a mensagem criada aqui; erro de banco pode trazer dados da linha.
    const detail = error instanceof Error && error.constructor === Error ? error.message.slice(0, 300) : 'Falha inesperada'
    await db.maintenanceRun.update({ where: { id }, data: { status: 'FAILED', detail, finishedAt: new Date() } }).catch(() => undefined)
    throw error
  }
}

/** Apaga em lotes curtos. Interromper é seguro: cada lote é uma transação e a repetição continua do que restou. */
export async function applyRetention(
  db: Db,
  input: { orgId: string; category: string; operator: string; now?: Date; batch?: number; maxBatches?: number },
): Promise<RunResult> {
  const rule = retentionRule(input.category)
  if (rule.requiresArchive) throw new Error(`"${input.category}" só é descartada a partir de um arquivo histórico verificado (archive prune).`)
  const now = input.now ?? new Date()
  const batch = Math.min(Math.max(1, input.batch ?? RETENTION_BATCH), RETENTION_BATCH)
  await db.$transaction((tx) => assertEnabled(tx, input.orgId, input.category, now))
  return trackRun(db, { orgId: input.orgId, category: input.category, kind: 'RETENTION', operator: input.operator, cutoffAt: now }, async (runId) => {
    let affected = 0
    for (let i = 0; i < (input.maxBatches ?? Number.POSITIVE_INFINITY); i += 1) {
      const deleted = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '5s', true), set_config('statement_timeout', '60s', true)`
        await lockMaintenance(tx, input.orgId, input.category)
        const expired = await assertEnabled(tx, input.orgId, input.category, now)
        // O conjunto de ids é fixado uma vez por lote, antes de excluir.
        const n = await tx.$executeRaw(Prisma.sql`DELETE FROM ${rule.table} WHERE id = ANY(ARRAY(
          SELECT t.id FROM ${rule.from(input.orgId)} AND ${expired} LIMIT ${batch} FOR UPDATE OF t SKIP LOCKED))`)
        // O erro desfaz este lote inteiro; os anteriores já estão gravados e contados.
        if (n > batch) throw new Error(`O lote passou do limite (${n} de ${batch}) e foi desfeito.`)
        // Na mesma transação: o total registrado é sempre o que foi apagado de fato.
        await tx.maintenanceRun.update({ where: { id: runId }, data: { affected: { increment: n } } })
        return n
      }, { timeout: 90_000 })
      affected += deleted
      if (deleted < batch) return { affected, skipped: 0 }
    }
    return { affected, skipped: 0, partial: true }
  })
}
