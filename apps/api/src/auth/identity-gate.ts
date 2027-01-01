import { ForbiddenException, UnauthorizedException } from '@nestjs/common'
import { Prisma, type UserRole } from '@prisma/client'
import type { ActorSession } from './actor-session'

/** Trava única das mudanças administrativas da empresa: convites, acessos, limite de usuários e automações. */
export async function lockOrganization(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`)
}

/**
 * Operações da própria conta (senha, sessões, e-mail) seguram a empresa antes da conta, na mesma ordem das mudanças
 * administrativas. Sem isto há deadlock: uma segura a conta e espera a empresa para gravar a Auditoria, a outra o
 * contrário. `KEY SHARE` não faz uma conta esperar pela outra.
 */
export async function holdOrganization(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, orgId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Organization" WHERE id = ${orgId} FOR KEY SHARE`)
}

/**
 * O link do convite só chega ao e-mail convidado: quem aceitou já provou que é dono dele. Cobre também os aceites
 * anteriores ao CFG-01, que não marcavam `emailVerifiedAt`.
 */
export async function acceptedInvite(tx: Pick<Prisma.TransactionClient, 'auditEvent'>, orgId: string, userId: string): Promise<boolean> {
  const accepted = await tx.auditEvent.findFirst({
    where: { orgId, entityType: 'USER', entityId: userId, action: 'INVITE_ACCEPTED' },
    select: { id: true },
  })
  return Boolean(accepted)
}

/** CFG-01: conta sem e-mail comprovado não concede acesso nem configura integração que envia dados para fora. */
export async function assertIdentityVerified(tx: Prisma.TransactionClient, orgId: string, userId: string): Promise<void> {
  const user = await tx.user.findFirst({ where: { id: userId, orgId, active: true }, select: { emailVerifiedAt: true } })
  if (user?.emailVerifiedAt) return
  if (user && (await acceptedInvite(tx, orgId, userId))) return
  throw new ForbiddenException({
    code: 'EMAIL_VERIFICATION_REQUIRED',
    message: 'Confirme o e-mail da sua conta antes de conceder acessos ou configurar integrações.',
  })
}

/**
 * Reconfere quem pede depois da trava da empresa (`lockOrganization`): papel, conta, pessoa e a própria sessão podem ter
 * mudado enquanto a requisição esperava. A conta e a sessão ficam travadas para leitura até o fim da transação, o que
 * define a ordem com "Sair", "Encerrar sessão" e troca de senha: encerramento confirmado antes recusa a gravação;
 * gravação já autorizada termina e o encerramento espera por ela.
 * Ordem das travas em toda a frente: empresa, conta, sessão.
 */
export async function assertActiveRole(
  tx: Pick<Prisma.TransactionClient, 'user' | '$queryRaw'>, orgId: string, actor: ActorSession | null | undefined, roles: UserRole[],
): Promise<void> {
  const allowed = actor?.userId && actor.personId && actor.orgId === orgId ? await tx.user.findFirst({
    where: { id: actor.userId, orgId, active: true, role: { in: roles }, person: { is: { id: actor.personId, active: true } } },
    select: { id: true },
  }) : null
  if (!actor || !allowed) throw new ForbiddenException('Seu acesso mudou e não permite mais esta ação. Atualize a página.')

  await assertLiveSession(tx, actor, Prisma.sql`FOR SHARE`)
}

/**
 * As colunas guardam UTC sem fuso: `AT TIME ZONE 'UTC'` faz o prazo não depender do fuso configurado no banco.
 * Token emitido pela API sempre tem prazo. Sem `sid` (emitido antes das sessões por aparelho), vale pela versão e pelo prazo.
 */
async function assertLiveSession(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, actor: ActorSession, lock: Prisma.Sql): Promise<void> {
  const accounts = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "User" WHERE id = ${actor.userId} AND "orgId" = ${actor.orgId} AND active AND "sessionVersion" = ${actor.sessionVersion} ${lock}`)
  const sessions = accounts.length && actor.sid ? await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "UserSession" WHERE id = ${actor.sid} AND "userId" = ${actor.userId} AND "orgId" = ${actor.orgId}
      AND "sessionVersion" = ${actor.sessionVersion} AND "revokedAt" IS NULL AND "expiresAt" > clock_timestamp() AT TIME ZONE 'UTC' ${lock}`) : accounts
  const expired = actor.exp === null || actor.exp * 1000 <= Date.now()
  if (!accounts.length || !sessions.length || expired) throw new UnauthorizedException('Sessão revogada. Entre novamente.')
}

/**
 * Encerrar sessões da própria conta: vale para qualquer papel, mas só enquanto a sessão que pede ainda vale. Um pedido
 * que ficou esperando enquanto a própria sessão era encerrada não derruba os outros aparelhos.
 * A conta já é travada para escrita aqui, porque a operação vai alterá-la ou alterar as sessões dela: dois pedidos da
 * mesma conta entram em fila em vez de trocar uma trava de leitura por uma de escrita e travar um ao outro.
 */
export async function assertOwnSession(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, actor: ActorSession): Promise<void> {
  await holdOrganization(tx, actor.orgId)
  await assertLiveSession(tx, actor, Prisma.sql`FOR NO KEY UPDATE`)
}

export function assertActiveAdmin(
  tx: Pick<Prisma.TransactionClient, 'user' | '$queryRaw'>, orgId: string, actor: ActorSession | null | undefined,
): Promise<void> {
  return assertActiveRole(tx, orgId, actor, ['ADMIN'])
}
