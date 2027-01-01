import { ForbiddenException } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { subscriptionAccess } from '../common/commercial/subscription-access'
import { PLAN_LIMITS } from './plan-limits'

type SeatReader = Pick<Prisma.TransactionClient, 'user'>

/** Vagas ocupadas: quem consegue entrar hoje e convites que ainda podem ser aceitos. */
export function occupiedSeats(db: SeatReader, orgId: string, now = new Date()): Promise<number> {
  return db.user.count({
    where: {
      orgId,
      OR: [
        { active: true, person: { is: { active: true } } },
        { active: false, inviteToken: { not: null }, inviteExpiresAt: { gt: now }, person: { is: null } },
      ],
    },
  })
}

/**
 * CFG-01: recusa uma vaga nova acima do plano. Quem chama já segura a trava da empresa (`lockOrganization`), então
 * dois pedidos simultâneos não passam juntos. Só avalia entradas novas: ninguém que já tem acesso é bloqueado.
 */
export async function assertSeatAvailable(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
  const subscription = await tx.subscription.findUnique({ where: { orgId }, include: { plan: true } })
  const access = subscriptionAccess(subscription)
  if (access.allowed === false) {
    throw new ForbiddenException({ code: 'SUBSCRIPTION_RESTRICTED', message: access.reasonMessage, reasonCode: access.reasonCode })
  }
  const name: string = subscription?.plan.name ?? 'FREE'
  const plan = name === 'SCALE' ? 'BUSINESS' : name
  const limit = (PLAN_LIMITS[plan] ?? PLAN_LIMITS.FREE).users
  if (limit >= 999999) return
  if ((await occupiedSeats(tx, orgId)) >= limit) {
    throw new ForbiddenException({
      code: 'USER_LIMIT_REACHED',
      message: `O plano ${plan} permite ${limit} usuários, contando os convites pendentes. Desative um acesso, revogue um convite ou mude de plano.`,
    })
  }
}
