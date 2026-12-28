import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Prisma, type PrismaClient } from '@prisma/client'
import { archiveKey, readArchive, sha256File, writeArchive, type ArchiveMeta } from './archive-file'
import { assertEnabled, lockMaintenance, trackRun } from './retention'
import { retentionRule } from './retention-rules'

/**
 * TL-08 — arquiva, confere, recupera e descarta o histórico operacional de uma empresa, um arquivo por mês (UTC).
 * Arquivar e recuperar nunca apagam. O descarte parte do arquivo: apaga só a linha que está nele, idêntica, e que a
 * política aprovada também considera vencida.
 */
const CATEGORY = 'timeline'
const BATCH = 1_000
type Db = PrismaClient
type Common = { orgId: string; dir: string; operator: string; key?: Buffer }
type Month = { month: string }

export function monthRange(month: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!match) throw new Error(`Mês inválido: "${month}". Use AAAA-MM.`)
  return { from: new Date(Date.UTC(+match[1], +match[2] - 1, 1)), to: new Date(Date.UTC(+match[1], +match[2], 1)) }
}
export function monthsBetween(from: string, to: string) {
  const months: string[] = []
  for (let at = monthRange(from).from; at <= monthRange(to).from; at = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1))) months.push(at.toISOString().slice(0, 7))
  if (!months.length) throw new Error('O mês inicial é depois do final.')
  return months
}
const metaOf = (orgId: string, month: string): ArchiveMeta => { const { from, to } = monthRange(month); return { orgId, category: CATEGORY, from: from.toISOString(), to: to.toISOString() } }
const nameOf = (orgId: string, month: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(orgId)) throw new Error('Identificador de empresa inválido.')
  return `timeline-${orgId}-${month}.nexoarq`
}

/** Texto canônico da linha, feito pelo banco: o mesmo na gravação e na comparação. */
const LINE = Prisma.sql`jsonb_build_object('id', t.id, 'action', t."action", 'personId', t."personId", 'description', t."description",
  'customerId', t."customerId", 'serviceOrderId', t."serviceOrderId", 'appointmentId', t."appointmentId", 'metadata', t."metadata",
  'createdAt', to_char(t."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS'), 'orgId', t."orgId")::text`

export async function archiveMonth(db: Db, input: Common & Month & { now?: Date }) {
  const key = input.key ?? archiveKey()
  const { from, to } = monthRange(input.month)
  const now = input.now ?? new Date()
  if (to > now) throw new Error('Só se arquiva mês já encerrado.')
  const where = { orgId_category_fromAt: { orgId: input.orgId, category: CATEGORY, fromAt: from } }
  const done = await db.dataArchive.findUnique({ where })
  if (done) {
    // Retomada: o mês que já tem manifesto é só conferido. Nunca é sobrescrito, porque as linhas podem já ter saído.
    await verifyMonth(db, { ...input, key })
    return { month: input.month, records: done.records, skipped: true }
  }
  await mkdir(input.dir, { recursive: true, mode: 0o700 })
  const fileName = nameOf(input.orgId, input.month)
  let records = 0
  await trackRun(db, { orgId: input.orgId, category: CATEGORY, kind: 'ARCHIVE', operator: input.operator }, async () => {
    async function* rows() {
      let after = ''
      for (;;) {
        // Tudo o que é operacional no mês, sem depender de prazo.
        const page = await db.$queryRaw<Array<{ id: string; line: string }>>(Prisma.sql`SELECT t.id, ${LINE} AS line FROM ${retentionRule(CATEGORY).from(input.orgId)}
          AND ${retentionRule(CATEGORY).expired(to, 0)} AND t."createdAt" >= ${from.toISOString()}::timestamp AND t.id > ${after} ORDER BY t.id LIMIT ${BATCH}`)
        if (page.length) yield page.map((row) => row.line)
        if (page.length < BATCH) return
        after = page[page.length - 1].id
      }
    }
    const written = await writeArchive(join(input.dir, fileName), key, metaOf(input.orgId, input.month), rows())
    records = written.records
    try {
      // Lido de volta do disco antes de existir para o sistema.
      for await (const _ of readArchive(written.partial, key, metaOf(input.orgId, input.month))) { /* autentica cada bloco */ }
      // Manifesto e nome final na mesma trava: quem chega depois não troca um arquivo já registrado.
      await db.$transaction(async (tx) => {
        await lockMaintenance(tx, input.orgId, CATEGORY)
        if (await tx.dataArchive.findUnique({ where })) throw new Error('Este mês já foi arquivado por outra execução.')
        await tx.dataArchive.create({ data: { orgId: input.orgId, category: CATEGORY, fromAt: from, toAt: to, records, bytes: BigInt(written.bytes), sha256: written.sha256, keyId: written.keyId, fileName, verifiedAt: new Date() } })
        await written.publish()
      })
    } catch (error) {
      await written.discard()
      throw error
    }
    return { affected: records, skipped: 0, detail: input.month }
  })
  return { month: input.month, records, skipped: false }
}

/** Confere o arquivo contra o manifesto e lê todos os blocos. */
export async function verifyMonth(db: Db, input: Omit<Common, 'operator'> & Month) {
  const key = input.key ?? archiveKey()
  const { from } = monthRange(input.month)
  const manifest = await db.dataArchive.findUnique({ where: { orgId_category_fromAt: { orgId: input.orgId, category: CATEGORY, fromAt: from } } })
  if (!manifest) throw new Error(`Não há arquivo de ${input.month} para esta empresa.`)
  const path = join(input.dir, nameOf(input.orgId, input.month))
  await access(path).catch(() => { throw new Error(`Arquivo não encontrado: ${manifest.fileName}`) })
  if (await sha256File(path) !== manifest.sha256) throw new Error('O arquivo não é o mesmo que foi registrado (sha256).')
  let records = 0
  for await (const lines of readArchive(path, key, metaOf(input.orgId, input.month))) records += lines.length
  if (records !== manifest.records) throw new Error('A quantidade de registros não confere com o manifesto.')
  await db.dataArchive.update({ where: { id: manifest.id }, data: { verifiedAt: new Date() } })
  return { manifest, path, key, records }
}

/**
 * Devolve ao banco os eventos do mês que não estiverem lá. Repetir não duplica. O vínculo com cadastro que não existe
 * mais, ou que não é desta empresa, volta vazio.
 */
export async function restoreMonth(db: Db, input: Common & Month & { fromAt?: Date; toAt?: Date }) {
  const { path, key } = await verifyMonth(db, input)
  const owned = (table: string, column: string) => Prisma.sql`(SELECT x.id FROM ${Prisma.raw(`"${table}"`)} x WHERE x.id = r."${Prisma.raw(column)}" AND x."orgId" = ${input.orgId})`
  return trackRun(db, { orgId: input.orgId, category: CATEGORY, kind: 'RESTORE', operator: input.operator }, async (runId) => {
    let affected = 0, skipped = 0
    for await (const lines of readArchive(path, key, metaOf(input.orgId, input.month))) {
      const chosen = lines.filter((line) => {
        const row = JSON.parse(line) as { orgId: string; createdAt: string }
        if (row.orgId !== input.orgId) throw new Error('O arquivo contém registro de outra empresa.')
        const at = new Date(`${row.createdAt}Z`)
        return (!input.fromAt || at >= input.fromAt) && (!input.toAt || at < input.toAt)
      })
      if (!chosen.length) continue
      await db.$transaction(async (tx) => {
        await lockMaintenance(tx, input.orgId, CATEGORY)
        const n = await tx.$executeRaw(Prisma.sql`
          INSERT INTO "TimelineEvent" (id, "action", "personId", "description", "customerId", "serviceOrderId", "appointmentId", "metadata", "createdAt", "orgId")
          SELECT r.id, r."action", ${owned('Person', 'personId')}, r."description", ${owned('Customer', 'customerId')}, ${owned('ServiceOrder', 'serviceOrderId')},
            ${owned('Appointment', 'appointmentId')}, NULLIF(r."metadata", 'null'::jsonb), r."createdAt", ${input.orgId}
          FROM jsonb_to_recordset(${`[${chosen.join(',')}]`}::jsonb) AS r(id text, "action" text, "personId" text, "description" text, "customerId" text,
            "serviceOrderId" text, "appointmentId" text, "metadata" jsonb, "createdAt" timestamp)
          ON CONFLICT (id) DO NOTHING`)
        await tx.maintenanceRun.update({ where: { id: runId }, data: { affected: { increment: n } } })
        affected += n; skipped += chosen.length - n
      }, { timeout: 90_000 })
    }
    return { affected, skipped, detail: input.month }
  })
}

/** Descarta do banco o que está no arquivo. Linha que mudou depois de arquivada fica e é contada em `skipped`. */
export async function pruneMonth(db: Db, input: Common & Month & { now?: Date; maxBatches?: number }) {
  const now = input.now ?? new Date()
  await db.$transaction((tx) => assertEnabled(tx, input.orgId, CATEGORY, now))
  const { path, key, manifest } = await verifyMonth(db, input)
  return trackRun(db, { orgId: input.orgId, category: CATEGORY, kind: 'RETENTION', operator: input.operator, cutoffAt: now }, async (runId) => {
    let affected = 0, skipped = 0, batches = 0
    for await (const lines of readArchive(path, key, metaOf(input.orgId, input.month))) {
      if (batches >= (input.maxBatches ?? Number.POSITIVE_INFINITY)) return { affected, skipped, partial: true, detail: input.month }
      batches += 1
      const ids = lines.map((line) => (JSON.parse(line) as { id: string }).id)
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '5s', true), set_config('statement_timeout', '60s', true)`
        await lockMaintenance(tx, input.orgId, CATEGORY)
        const expired = await assertEnabled(tx, input.orgId, CATEGORY, now)
        const n = await tx.$executeRaw(Prisma.sql`DELETE FROM "TimelineEvent" WHERE id IN (
          SELECT t.id FROM ${retentionRule(CATEGORY).from(input.orgId)} AND ${expired} AND t.id = ANY(${ids}) AND ${LINE} = ANY(${lines}) FOR UPDATE OF t SKIP LOCKED)`)
        const [{ left }] = await tx.$queryRaw<Array<{ left: number }>>`SELECT COUNT(*)::float8 AS left FROM "TimelineEvent" WHERE "orgId" = ${input.orgId} AND id = ANY(${ids})`
        await tx.maintenanceRun.update({ where: { id: runId }, data: { affected: { increment: n } } })
        affected += n; skipped += left
      }, { timeout: 90_000 })
    }
    // Só fica marcado como descartado quando nada do arquivo restou no banco.
    if (!skipped) await db.dataArchive.update({ where: { id: manifest.id }, data: { prunedAt: new Date() } })
    return { affected, skipped, detail: input.month }
  })
}
