import { Prisma } from '@prisma/client'
import type { PrismaService } from '../prisma/prisma.service'

/**
 * TL-06 — vínculos guardados só no JSON do evento (registros antigos, executor e WhatsApp).
 * Uma única lista indexada (GIN) atende todas as chaves; sem ela, cada consulta lia a Timeline inteira da empresa.
 * O texto precisa ser idêntico ao do índice `TimelineEvent_metadata_references_idx`, senão o PostgreSQL não o usa.
 */
export const TIMELINE_REFERENCES = Prisma.sql`array_remove(ARRAY["metadata"->>'customerId', "metadata"->>'serviceOrderId', "metadata"->>'entityId', "metadata"->>'executionId', "metadata"->>'dedupeKey', "metadata"->>'messageId'], NULL)`

export type TimelineReferenceKey = 'customerId' | 'serviceOrderId' | 'entityId' | 'executionId' | 'dedupeKey' | 'messageId'

function referenceIs(value: string, keys: readonly TimelineReferenceKey[]) {
  return Prisma.sql`${TIMELINE_REFERENCES} @> ARRAY[${value}]::text[]
    AND (${Prisma.join(keys.map((key) => Prisma.sql`"metadata"->>${Prisma.raw(`'${key}'`)} = ${value}`), ' OR ')})`
}

/** Os eventos mais recentes ligados ao registro, pela coluna ou pelo JSON. Devolve só os ids, do mais novo ao mais antigo. */
export async function recentTimelineIds(
  prisma: Pick<PrismaService, '$queryRaw'>,
  input: { orgId: string; column: 'customerId' | 'serviceOrderId'; value: string; keys: readonly TimelineReferenceKey[]; limit: number },
): Promise<string[]> {
  const column = Prisma.raw(`"${input.column}"`)
  // MATERIALIZED: sem isso o planejador pode preferir percorrer a Timeline por data até achar o limite.
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH by_reference AS MATERIALIZED (
      SELECT "id", "createdAt" FROM "TimelineEvent"
      WHERE "orgId" = ${input.orgId} AND ${column} IS DISTINCT FROM ${input.value} AND ${referenceIs(input.value, input.keys)}
    ), by_column AS (
      SELECT "id", "createdAt" FROM "TimelineEvent"
      WHERE "orgId" = ${input.orgId} AND ${column} = ${input.value}
      ORDER BY "createdAt" DESC LIMIT ${input.limit}
    )
    SELECT "id" FROM (SELECT * FROM by_column UNION ALL SELECT * FROM by_reference) event
    ORDER BY "createdAt" DESC, "id" DESC LIMIT ${input.limit}`)
  return rows.map((row) => row.id)
}

/** "Este evento já foi registrado?", para não gravar duas vezes o mesmo aviso do WhatsApp. */
export async function timelineReferenceExists(
  prisma: Pick<PrismaService, '$queryRaw'>,
  input: { orgId: string; action: string; key: TimelineReferenceKey; value: string },
): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH found AS MATERIALIZED (
      SELECT "id" FROM "TimelineEvent"
      WHERE "orgId" = ${input.orgId} AND "action" = ${input.action} AND ${referenceIs(input.value, [input.key])}
    )
    SELECT "id" FROM found LIMIT 1`)
  return rows.length > 0
}
