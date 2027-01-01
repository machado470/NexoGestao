import { UnauthorizedException } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'

type SessionRow = {
  id: string; orgId: string; role: string; active: boolean; sessionVersion: number
  personId: string | null; personActive: boolean | null
  sessionFound: boolean; sessionRevoked: boolean; sessionExpired: boolean
}

function revoked(): never {
  throw new UnauthorizedException('Sessão revogada. Entre novamente.')
}

/**
 * Shared persisted identity check after JWT signature/expiry verification.
 *
 * F2 · Lote 12.1: conta, pessoa e sessão (`sid`, por aparelho) conferidas numa única consulta — antes eram duas
 * (conta e pessoa) e não havia como encerrar uma sessão só. A mesma consulta atualiza o "último acesso" no máximo a
 * cada 5 minutos. Tokens antigos, sem `sid`, continuam válidos até expirar e são encerrados por "Encerrar todas".
 */
export async function validatePersistedSession(prisma: Pick<PrismaService, 'user'> & Partial<Pick<PrismaService, '$queryRaw'>>, payload: any) {
  if (typeof payload?.sub !== 'string' || typeof payload?.orgId !== 'string' ||
      !Number.isInteger(payload?.sessionVersion) || payload.sessionVersion < 0) {
    throw new UnauthorizedException('Sessão inválida. Entre novamente.')
  }
  // F2 · Lote 12.1: uma consulta só (conta + pessoa + sessão) sempre que houver acesso ao banco real; dublês de teste
  // sem `$queryRaw` seguem pelo caminho anterior. Tokens sem `sid` (emitidos antes desta versão) não conferem sessão.
  if (typeof prisma.$queryRaw === 'function') {
    const sid: string | null = typeof payload.sid === 'string' && payload.sid ? payload.sid : null
    const rows = await prisma.$queryRaw<SessionRow[]>`
      WITH touched AS (
        UPDATE "UserSession" SET "lastSeenAt" = now() AT TIME ZONE 'UTC'
        WHERE ${sid}::text IS NOT NULL AND id = ${sid} AND "userId" = ${payload.sub} AND "revokedAt" IS NULL
          AND "lastSeenAt" < now() AT TIME ZONE 'UTC' - interval '5 minutes'
        RETURNING id
      )
      SELECT u.id, u."orgId", u.role::text AS role, u.active, u."sessionVersion",
             p.id AS "personId", p.active AS "personActive",
             (s.id IS NOT NULL) AS "sessionFound",
             (s."revokedAt" IS NOT NULL) AS "sessionRevoked",
             (s."expiresAt" IS NOT NULL AND s."expiresAt" <= now() AT TIME ZONE 'UTC') AS "sessionExpired"
      FROM "User" u
      LEFT JOIN "Person" p ON p."userId" = u.id
      LEFT JOIN "UserSession" s ON s.id = ${sid} AND s."userId" = u.id
      WHERE u.id = ${payload.sub}
      LIMIT 1`
    const row = rows[0]
    if (!row || !row.active || !row.personActive || row.orgId !== payload.orgId || row.role !== payload.role ||
        row.personId !== payload.personId || row.sessionVersion !== payload.sessionVersion ||
        (sid !== null && (!row.sessionFound || row.sessionRevoked || row.sessionExpired))) revoked()
    // `activeVerified`: conta ativa já conferida nesta requisição (o ActiveUserGuard não precisa consultar de novo).
    return { sub: row.id, userId: row.id, role: row.role, orgId: row.orgId,
      personId: row.personId, sessionVersion: row.sessionVersion, exp: payload.exp, ...(sid ? { sid } : {}), activeVerified: true as const }
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, orgId: true, role: true, active: true, sessionVersion: true,
      person: { select: { id: true, active: true } } },
  })
  if (!user || !user.active || !user.person?.active ||
      user.orgId !== payload.orgId || user.role !== payload.role ||
      user.person.id !== payload.personId || user.sessionVersion !== payload.sessionVersion) {
    revoked()
  }
  return { sub: user.id, userId: user.id, role: user.role, orgId: user.orgId,
    personId: user.person.id, sessionVersion: user.sessionVersion, exp: payload.exp, activeVerified: true as const }
}
