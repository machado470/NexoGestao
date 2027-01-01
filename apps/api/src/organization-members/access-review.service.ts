import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { createHash } from 'crypto'
import type { ActorSession } from '../auth/actor-session'
import { assertActiveAdmin, lockOrganization } from '../auth/identity-gate'
import { PrismaService } from '../prisma/prisma.service'

type Db = Pick<Prisma.TransactionClient, 'user' | 'webhookEndpoint' | 'auditEvent'>

const REVIEW_COMPLETED = 'ACCESS_REVIEW_COMPLETED'
const GRANTS = ['INVITE_CREATED', 'WEBHOOK_CREATED']
const CHANGES = ['ORGANIZATION_MEMBER_ACCESS_UPDATED', 'WEBHOOK_UPDATED']

/** Caminho, parâmetros e usuário do endereço podem carregar credenciais: a revisão mostra só a origem. */
const originOf = (url: string) => { try { return new URL(url).origin } catch { return 'Endereço inválido' } }

/**
 * CFG-01 — acessos e webhooks criados antes de o e-mail de quem consulta ser comprovado. Só mostra: nada é removido nem
 * desativado automaticamente, porque a maioria é legítima. Quem decide é a pessoa, com as ações que já existem.
 * A revisão ajuda a encontrar o que não foi reconhecido; não prova que nenhum acesso indevido existiu.
 */
@Injectable()
export class AccessReviewService {
  constructor(private readonly prisma: PrismaService) {}

  async get(orgId: string, actorUserId: string) {
    return this.load(this.prisma, orgId, actorUserId)
  }

  private async load(db: Db, orgId: string, actorUserId: string) {
    const nothing = { verifiedAt: null as Date | null, verifiedBy: null as string | null, reviewedAt: null as Date | null, required: false, snapshot: null as string | null, accesses: [], webhooks: [] }
    const actor = await db.user.findFirst({ where: { id: actorUserId, orgId }, select: { emailVerifiedAt: true } })
    const verifiedAt = actor?.emailVerifiedAt ?? null
    if (!verifiedAt) return nothing

    const [proof, accepted] = await Promise.all([
      db.auditEvent.findFirst({
        where: { orgId, entityType: 'USER', entityId: actorUserId, OR: [
          { action: 'IDENTITY_VERIFIED' }, { action: 'PASSWORD_RESET', metadata: { path: ['emailVerified'], equals: true } },
        ] },
        orderBy: { createdAt: 'desc' }, select: { action: true, metadata: true },
      }),
      db.auditEvent.findFirst({ where: { orgId, entityType: 'USER', entityId: actorUserId, action: 'INVITE_ACCEPTED' }, select: { id: true } }),
    ])
    // Quem entrou por convite não criou a empresa: o que existia antes foi concedido por outras pessoas, não pela conta dela.
    if (accepted) return { ...nothing, verifiedAt, verifiedBy: 'INVITE' }
    // `UNKNOWN`: conta confirmada antes de existir este registro. A confirmação antiga não exigia prova de quem a criou.
    const verifiedBy = !proof ? 'UNKNOWN' : proof.action === 'PASSWORD_RESET' ? 'PASSWORD_RESET'
      : String((proof.metadata as { method?: unknown } | null)?.method ?? 'UNKNOWN')

    const [users, endpoints, reviews] = await Promise.all([
      db.user.findMany({
        where: {
          orgId, id: { not: actorUserId }, createdAt: { lt: verifiedAt },
          OR: [{ active: true, person: { is: { active: true } } }, { active: false, inviteToken: { not: null }, inviteExpiresAt: { gt: new Date() }, person: { is: null } }],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, email: true, role: true, active: true, createdAt: true, updatedAt: true, person: { select: { name: true } } },
      }),
      db.webhookEndpoint.findMany({
        where: { orgId, active: true, createdAt: { lt: verifiedAt } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, url: true, events: true, createdAt: true, updatedAt: true },
      }),
      db.auditEvent.findMany({
        where: { orgId, action: REVIEW_COMPLETED, actorUserId }, orderBy: { createdAt: 'desc' }, take: 20, select: { createdAt: true, metadata: true },
      }),
    ])
    const ids = [...users.map(user => user.id), ...endpoints.map(endpoint => endpoint.id)]
    const history = ids.length ? await db.auditEvent.findMany({
      where: { orgId, entityId: { in: ids }, action: { in: [...GRANTS, ...CHANGES] } },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, actorUserId: true, action: true, createdAt: true },
    }) : []
    // `null` quer dizer "não registrado" (anterior ao CFG-01), não "ninguém".
    const author = (id: string) => history.find(event => event.entityId === id && GRANTS.includes(event.action))?.actorUserId ?? null
    const lastChange = (id: string) => {
      const event = history.filter(item => item.entityId === id && CHANGES.includes(item.action)).pop()
      return event ? { at: event.createdAt, byUserId: event.actorUserId, beforeVerification: event.createdAt < verifiedAt } : null
    }
    // A conclusão vale para esta comprovação: se o e-mail for comprovado de novo, a lista volta.
    const review = reviews.find(event => (event.metadata as { verifiedAt?: unknown } | null)?.verifiedAt === verifiedAt.toISOString())
    // Muda quando qualquer item exibido muda: concluir exige ter visto exatamente esta lista.
    const snapshot = createHash('sha256').update(JSON.stringify([
      verifiedAt.toISOString(),
      users.map(user => [user.id, user.email, user.role, user.active, user.person?.name ?? null, user.updatedAt.toISOString()]),
      endpoints.map(endpoint => [endpoint.id, endpoint.url, endpoint.events, endpoint.updatedAt.toISOString()]),
    ])).digest('hex')
    return {
      verifiedAt,
      verifiedBy,
      reviewedAt: review?.createdAt ?? null,
      required: !review && (ids.length > 0 || verifiedBy === 'UNKNOWN'),
      snapshot,
      accesses: users.map(({ person, updatedAt: _updatedAt, ...user }) => ({ ...user, name: person?.name ?? null, grantedByUserId: author(user.id), lastChange: lastChange(user.id) })),
      webhooks: endpoints.map(({ url, updatedAt: _updatedAt, ...endpoint }) => ({ ...endpoint, origin: originOf(url), createdByUserId: author(endpoint.id), lastChange: lastChange(endpoint.id) })),
    }
  }

  /** Registra que a pessoa conferiu a lista exibida e o que ficou mantido. */
  async complete(orgId: string, actor: ActorSession, snapshot: string) {
    const actorUserId = actor.userId
    return this.prisma.$transaction(async tx => {
      // Mudanças de acesso, convites (inclusive o aceite) e webhooks esperam esta trava.
      await lockOrganization(tx, orgId)
      await assertActiveAdmin(tx, orgId, actor)
      const review = await this.load(tx, orgId, actorUserId)
      if (!review.verifiedAt) {
        throw new ForbiddenException({ code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Confirme o e-mail da sua conta antes de concluir a revisão.' })
      }
      if (!review.required) return { reviewed: true }
      if (review.snapshot !== snapshot) {
        throw new ConflictException({ code: 'ACCESS_REVIEW_OUTDATED', message: 'A lista mudou enquanto você conferia. Confira os itens atuais e confirme de novo.' })
      }
      await tx.auditEvent.create({ data: {
        orgId, actorUserId, action: REVIEW_COMPLETED, entityType: 'ORGANIZATION', entityId: orgId,
        context: 'Acessos e webhooks anteriores à verificação conferidos',
        metadata: {
          verifiedAt: review.verifiedAt.toISOString(), snapshot,
          keptUserIds: review.accesses.map(access => access.id), keptWebhookIds: review.webhooks.map(webhook => webhook.id),
        },
      } })
      return { reviewed: true }
    })
  }
}
