import type { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'
import { holdOrganization, lockOrganization } from '../auth/identity-gate'

/**
 * Trava as empresas envolvidas antes de mexer no convite: a que convida (`orgId`, exclusiva) e a que tinha convidado
 * (só leitura, para a Auditoria dela). Sempre na ordem do identificador: duas empresas liberando convites uma da outra
 * ao mesmo tempo não se travam. Devolve a empresa de origem, ou `null` se não há convite revogado com este e-mail.
 */
export async function lockInviteOrganizations(tx: Prisma.TransactionClient, email: string, orgId?: string): Promise<string | null> {
  const [found] = await tx.$queryRaw<Array<{ orgId: string }>>`
    SELECT u."orgId" FROM "User" u
    WHERE u.email = ${email} AND u.active = false AND u."inviteToken" IS NULL AND u."inviteExpiresAt" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "Person" p WHERE p."userId" = u.id)`
  const origin = found?.orgId ?? null
  const ids = [...new Set([orgId, origin].filter((id): id is string => Boolean(id)))].sort()
  for (const id of ids) await (id === orgId ? lockOrganization(tx, id) : holdOrganization(tx, id))
  return origin
}

/**
 * CFG-01: convites revogados antes desta versão ficaram gravados e prendem o e-mail, que é único entre empresas.
 * Apaga só o convite revogado e nunca aceito (sem pessoa, inativo, sem link) e registra a liberação na Auditoria da
 * empresa que tinha convidado. SQL direto porque o convite pode ser de outra empresa e o filtro por empresa do Prisma
 * o esconderia; por isso a resposta a quem chama não informa de qual empresa era.
 */
export async function releaseRevokedInvite(tx: Prisma.TransactionClient, email: string, originOrgId: string | null): Promise<void> {
  // Só a empresa já travada: se o convite mudou de dono no meio, o e-mail continua em uso e quem pede tenta de novo.
  if (!originOrgId) return
  const released = await tx.$queryRaw<Array<{ id: string; orgId: string; role: string }>>`
    DELETE FROM "User" u
    WHERE u.email = ${email} AND u."orgId" = ${originOrgId} AND u.active = false AND u."inviteToken" IS NULL AND u."inviteExpiresAt" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "Person" p WHERE p."userId" = u.id)
    RETURNING u.id, u."orgId", u.role::text AS role`
  for (const invite of released) {
    const metadata = JSON.stringify({ invitedEmail: email, role: invite.role, releasedBy: 'SYSTEM' })
    await tx.$executeRaw`
      INSERT INTO "AuditEvent" (id, "orgId", action, "entityType", "entityId", context, metadata)
      VALUES (${randomUUID()}, ${invite.orgId}, 'INVITE_EMAIL_RELEASED', 'USER', ${invite.id},
        'E-mail de convite revogado liberado', ${metadata}::jsonb)`
  }
}

/** Conta em qualquer empresa (o e-mail é único globalmente). */
export async function emailInUse(tx: Prisma.TransactionClient, email: string): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "User" WHERE email = ${email} LIMIT 1`
  return rows.length > 0
}
