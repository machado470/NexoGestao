import type { Prisma } from '@prisma/client'

/** Marca as sessões da conta como encerradas. Quem chama também incrementa `sessionVersion`, na mesma transação. */
export async function markSessionsRevoked(db: Pick<Prisma.TransactionClient, '$executeRaw'>, userId: string, orgId: string, reason: string) {
  await db.$executeRaw`
    UPDATE "UserSession" SET "revokedAt" = now() AT TIME ZONE 'UTC', "revokedReason" = ${reason}
    WHERE "userId" = ${userId} AND "orgId" = ${orgId} AND "revokedAt" IS NULL`
}
