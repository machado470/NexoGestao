import type { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'

type Tx = Prisma.TransactionClient

/** O nome vem do cadastro da própria empresa: um identificador de outra empresa nunca vira nome. */
export async function authorNames(db: Pick<PrismaService | Tx, 'person'>, orgId: string, userIds: Array<string | null | undefined>) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))]
  if (!ids.length) return new Map<string, string>()
  const people = await db.person.findMany({ where: { orgId, userId: { in: ids } }, select: { userId: true, name: true } })
  return new Map(people.map((person) => [person.userId!, person.name]))
}

/** Auditoria gravada junto com a operação. A tela mostra e filtra o autor pela pessoa da empresa, não pelo usuário. */
export async function writeAudit(
  tx: Pick<Tx, 'person' | 'auditEvent'>,
  event: { orgId: string; actorUserId: string | null; action: string; entityType: string; entityId: string; context: string; metadata: Prisma.InputJsonObject },
) {
  const person = event.actorUserId ? await tx.person.findFirst({ where: { orgId: event.orgId, userId: event.actorUserId }, select: { id: true } }) : null
  await tx.auditEvent.create({ data: { ...event, personId: person?.id ?? null, actorPersonId: person?.id ?? null } })
}
