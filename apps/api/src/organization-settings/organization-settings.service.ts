import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import type { ActorSession } from '../auth/actor-session'
import { assertActiveAdmin } from '../auth/identity-gate'
import { PrismaService } from '../prisma/prisma.service'
import { resolveDefaultExecutionMode } from '../execution/execution.config'
import { UpdateOrganizationSettingsDto } from './dto/update-organization-settings.dto'
import { getWhatsAppProviderReadiness } from '../whatsapp/providers/provider.factory'

@Injectable()
export class OrganizationSettingsService {
  private readonly logger = new Logger(OrganizationSettingsService.name)

  constructor(private readonly prisma: PrismaService) {}

  /** Plano e pessoas com acesso, nos mesmos critérios do resumo administrativo. */
  private async planAndMembers(orgId: string, db: Pick<Prisma.TransactionClient, 'subscription' | 'user'> = this.prisma) {
    const [subscription, membersCount] = await Promise.all([
      db.subscription.findUnique({ where: { orgId }, select: { plan: { select: { name: true } } } }),
      db.user.count({ where: { orgId, active: true, person: { is: { active: true } } } }),
    ])
    return { currentPlan: String(subscription?.plan?.name ?? 'FREE'), membersCount }
  }

  async getDisplayPreferences(orgId: string) {
    const preferences = await this.prisma.organization.findUnique({
      where: { id: orgId }, select: { timezone: true, currency: true },
    })
    if (!preferences) throw new NotFoundException('Organização não encontrada.')
    return preferences
  }

  async getOrganizationSettings(orgId: string) {
    try {
      const organization = await this.prisma.organization.findUnique({
        where: { id: orgId },
        select: {
          id: true,
          name: true,
          slug: true,
          timezone: true,
          currency: true,
        },
      })

      if (!organization) {
        throw new NotFoundException('Organização não encontrada.')
      }

      return { ...organization, ...(await this.planAndMembers(orgId)) }
    } catch (error) {
      this.logger.error(
        `Erro ao buscar configurações da organização ${orgId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      )
      throw error
    }
  }

  async getAdministrativeSummary(orgId: string) {
    const now = new Date()
    const [organization, records, lastChange] = await this.prisma.$transaction([
      this.prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true, name: true, timezone: true, currency: true, createdAt: true, executionConfig: { select: { mode: true, policy: true, updatedAt: true } } },
      }),
      this.prisma.user.findMany({
        where: { orgId },
        select: { id: true, email: true, role: true, active: true, inviteExpiresAt: true, inviteToken: true, createdAt: true, person: { select: { name: true, active: true } } },
      }),
      this.prisma.auditEvent.findFirst({
        where: { orgId, action: AUDIT_ACTIONS.ORGANIZATION_SETTINGS_UPDATED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
      }),
    ])
    if (!organization) throw new NotFoundException('Organização não encontrada.')

    // F2 · Lote 12: situação real das integrações (antes: "não avaliado"); só contagens e configuração presente/ausente.
    const integrations = await this.integrationStatus(orgId, now)
    const whatsapp = integrations.items.find(item => item.key === 'whatsapp')!
    // O hash do convite só serve para saber se ele ainda vale; nunca sai na resposta.
    const users = records.map(({ inviteToken, ...user }) => ({ ...user, invitePending: Boolean(inviteToken) }))
    const publicUser = ({ invitePending: _pending, ...user }: (typeof users)[number]) => user
    // Mesma regra do acesso: conta ativa e pessoa ativa.
    const members = users.filter((user) => user.active && user.person?.active === true)
    // Mesmo critério do limite do plano (`occupiedSeats`): quem já tem pessoa não é convite.
    const invites = users.filter((user) => !user.active && !user.person && user.invitePending && user.inviteExpiresAt && user.inviteExpiresAt > now)
    const executionMode = organization.executionConfig?.mode ?? resolveDefaultExecutionMode()
    const admins = members.filter((user) => user.role === 'ADMIN')
    const identityReady = organization.name.trim().length > 0
    const timezoneReady = organization.timezone.trim().length > 0
    const policyReady = Boolean(organization.executionConfig?.policy && typeof organization.executionConfig.policy === 'object' && Object.keys(organization.executionConfig.policy as object).length)
    type State = 'CONFIGURED' | 'INCOMPLETE' | 'NOT_CONFIGURED' | 'NOT_EVALUATED'
    const section = (key: string, label: string, state: State, reason: string, target: string | null, evidence: Array<{ key: string; value: string | number | boolean | null }>) => ({ key, label, state, available: true, reason, target, evidence })
    const sections = [
      section('company', 'Empresa', identityReady && timezoneReady ? 'CONFIGURED' : 'INCOMPLETE', identityReady && timezoneReady ? 'Identidade e fuso persistidos.' : 'Identidade ou fuso persistido está ausente.', '/settings#settings-company-form', [{ key: 'namePersisted', value: identityReady }, { key: 'timezonePersisted', value: timezoneReady }]),
      section('permissions', 'Usuários e permissões', admins.length ? 'CONFIGURED' : 'INCOMPLETE', admins.length ? 'Há administrador ativo no tenant.' : 'Nenhum administrador ativo foi confirmado.', '/people', [{ key: 'activeMembers', value: members.length }, { key: 'activeAdministrators', value: admins.length }, { key: 'pendingInvites', value: invites.length }]),
      section('operation', 'Operação', organization.executionConfig ? 'CONFIGURED' : 'NOT_CONFIGURED', organization.executionConfig ? 'Modo oficial de execução persistido.' : `Sem configuração própria: vale o padrão do sistema (${executionMode === 'automatic' ? 'automático' : executionMode === 'manual' ? 'manual' : 'semiautomático'}).`, '/service-orders', [{ key: 'executionMode', value: executionMode }, { key: 'executionModeConfigured', value: Boolean(organization.executionConfig) }]),
      section('finance', 'Financeiro', organization.currency ? 'CONFIGURED' : 'NOT_CONFIGURED', organization.currency ? 'Moeda operacional persistida.' : 'Moeda operacional ausente.', '/finances', [{ key: 'currency', value: organization.currency || null }]),
      section('communication', 'Comunicação', whatsapp.state === 'CONNECTED' ? 'CONFIGURED' : whatsapp.state === 'ATTENTION' ? 'INCOMPLETE' : 'NOT_CONFIGURED', whatsapp.reason, whatsapp.action?.target ?? '/whatsapp', [{ key: 'whatsappState', value: whatsapp.state }]),
      section('governance', 'Governança/Risco', policyReady ? 'CONFIGURED' : 'NOT_CONFIGURED', policyReady ? 'Política oficial de execução persistida.' : 'Política oficial de execução ausente.', '/governance', [{ key: 'executionPolicyPersisted', value: policyReady }]),
      section('integrations', 'Integrações', integrations.items.some(item => item.state === 'ATTENTION') ? 'INCOMPLETE' : integrations.items.some(item => item.state === 'CONNECTED') ? 'CONFIGURED' : 'NOT_CONFIGURED', integrations.reason, '/settings#nexo-connections', integrations.items.map(item => ({ key: item.key, value: item.state }))),
      section('system', 'Sistema', timezoneReady ? 'CONFIGURED' : 'NOT_CONFIGURED', timezoneReady ? 'Fuso horário persistido.' : 'Fuso horário persistido ausente.', '/settings#settings-company-form', [{ key: 'timezone', value: organization.timezone || null }]),
    ]
    const pending = sections.filter((item) => item.state !== 'CONFIGURED').map((item) => ({ key: item.key, label: item.label, state: item.state, reason: item.reason, target: item.target, recommendedAction: item.state === 'NOT_EVALUATED' ? 'Revisar disponibilidade' : `Configurar ${item.label.toLowerCase()}` }))
    return {
      version: '2026-08-30', evaluatedAt: now.toISOString(),
      organization: { id: organization.id, name: organization.name, timezone: organization.timezone, currency: organization.currency, updatedAt: lastChange?.createdAt ?? organization.createdAt },
      sections, pending,
      integrations,
      access: { available: true, activeMembers: members.map(publicUser).map(({ inviteExpiresAt: _ignored, ...user }) => user), pendingInvites: invites.map(publicUser), activeMemberCount: members.length, pendingInviteCount: invites.length, activeAdministratorCount: admins.length },
    }
  }

  /**
   * F2 · Lote 12 — estado das conexões da empresa, para a tela "Conexões e integrações". Leitura barata (contagens
   * indexadas dos últimos 7 dias) e sem segredos: das credenciais, só se estão presentes. Cada item traz o motivo e,
   * quando há algo a fazer, onde resolver (reprocessar eventos, revisar webhooks, configurar o provedor).
   */
  async integrationStatus(orgId: string, now = new Date()) {
    type IntegrationState = 'CONNECTED' | 'ATTENTION' | 'NOT_CONFIGURED' | 'DISABLED'
    const since = new Date(now.getTime() - 7 * 86_400_000)
    const db = this.prisma as any
    const readiness = getWhatsAppProviderReadiness(process.env)
    const [waFailedMessages, waFailedEvents, activeEndpoints, failedDeliveries, okDeliveries, subscription, waDelivered] = await Promise.all([
      db.whatsAppMessage.count({ where: { orgId, status: 'FAILED', createdAt: { gte: since } } }),
      db.whatsAppWebhookEvent.count({ where: { orgId, status: 'FAILED', createdAt: { gte: since } } }),
      db.webhookEndpoint.findMany({
        where: { orgId, active: true },
        select: { updatedAt: true, deliveries: { where: { status: 'SUCCESS', lastAttemptAt: { gte: since } }, orderBy: { lastAttemptAt: 'desc' }, take: 1, select: { lastAttemptAt: true } } },
      }),
      db.webhookDelivery.count({ where: { endpoint: { orgId, active: true }, status: 'FAILED', createdAt: { gte: since } } }),
      db.webhookDelivery.count({ where: { endpoint: { orgId, active: true }, status: 'SUCCESS', lastAttemptAt: { gte: since } } }),
      db.subscription.findUnique({ where: { orgId }, select: { status: true, billingProvider: true, billingExternalRef: true, billingProviderEventAt: true, currentPeriodEnd: true, plan: { select: { name: true } } } }),
      // Só o provedor atual: entrega antiga de simulação ou de outro provedor não prova nada sobre este.
      db.whatsAppMessage.count({ where: { orgId, direction: 'OUTBOUND', provider: readiness.providerResolved, status: { in: ['DELIVERED', 'READ'] }, createdAt: { gte: since } } }),
    ])
    const has = (...keys: string[]) => keys.every(key => Boolean(process.env[key]?.trim()))
    const stripeOff = !(has('STRIPE_SECRET_KEY') || has('STRIPE_KEY')) || process.env.STRIPE_ENABLED === 'false'
    const item = (key: string, label: string, state: IntegrationState, reason: string, action: { label: string; target: string } | null, evidence: Record<string, number | string | boolean | null>, verified: boolean) =>
      ({ key, label, state, reason, action, evidence, verified: state === 'CONNECTED' && verified })
    const waState: IntegrationState = readiness.mode === 'disabled' ? 'DISABLED' : !readiness.isReady ? 'NOT_CONFIGURED' : waFailedMessages || waFailedEvents ? 'ATTENTION' : 'CONNECTED'
    const waVerified = readiness.mode === 'real' && waDelivered > 0
    // Prova por endereço, posterior à última alteração dele: sucesso no endereço antigo não vale para o novo.
    // `lastAttemptAt` é a hora em que o envio foi admitido. No empate não dá para saber a ordem, então não conta como prova.
    const endpoints = activeEndpoints.length
    const provenEndpoints = activeEndpoints.filter((endpoint: any) => endpoint.deliveries[0]?.lastAttemptAt > endpoint.updatedAt).length
    // Referência gravada prova vínculo, não funcionamento. O horário só é gravado por evento assinado do Stripe.
    const stripeRef = subscription?.billingProvider === 'STRIPE' && Boolean(subscription.billingExternalRef)
    const periodEnded = Boolean(subscription?.currentPeriodEnd && subscription.currentPeriodEnd <= now)
    const stripeProblem = subscription?.status === 'PAST_DUE' ? 'Pagamento da assinatura em atraso.'
      : subscription?.status === 'SUSPENDED' ? 'Assinatura suspensa.' : subscription?.status === 'CANCELED' ? 'Assinatura cancelada.' : null
    const stripeVerified = stripeRef && ['ACTIVE', 'TRIALING'].includes(subscription.status) && !periodEnded && subscription.billingProviderEventAt >= since
    const planLabel = `Plano ${subscription?.plan?.name ?? 'FREE'}`
    // `CONNECTED` é o valor antigo do contrato e quer dizer "configurado, sem falha conhecida". `verified` diz se há prova
    // de funcionamento para esta empresa. Nada na plataforma decide envio ou permissão por este resumo (diagnóstico: CFG-09).
    const items = [
      item('whatsapp', 'WhatsApp', waState,
        waState === 'DISABLED' ? 'Envio de WhatsApp desligado neste ambiente.'
          : waState === 'NOT_CONFIGURED' ? `Provedor sem configuração completa (${readiness.missingEnv.length} item(ns) faltando).`
          : waState === 'ATTENTION' ? `${waFailedMessages} mensagem(ns) e ${waFailedEvents} evento(s) recebido(s) com falha nos últimos 7 dias.`
          : waVerified ? `${waDelivered} mensagem(ns) entregue(s) nos últimos 7 dias, sem falhas.`
          : readiness.mode === 'mock' ? 'Provedor de simulação: nenhuma mensagem sai de verdade.'
          : 'Provedor configurado. Nenhuma entrega confirmada nos últimos 7 dias.',
        waState === 'ATTENTION' ? { label: 'Revisar e reprocessar', target: '/whatsapp/webhooks' } : waState === 'CONNECTED' ? { label: 'Abrir WhatsApp', target: '/whatsapp' } : null,
        { provider: readiness.providerResolved, failedMessages7d: waFailedMessages, failedEvents7d: waFailedEvents, deliveredMessages7d: waDelivered }, waVerified),
      item('webhooks', 'Webhooks', endpoints === 0 ? 'NOT_CONFIGURED' : failedDeliveries ? 'ATTENTION' : 'CONNECTED',
        endpoints === 0 ? 'Nenhum endereço de webhook cadastrado.' : failedDeliveries ? `${failedDeliveries} entrega(s) com falha nos últimos 7 dias (${okDeliveries} com sucesso).` : provenEndpoints ? `${provenEndpoints} de ${endpoints} endereço(s) ativo(s) com entrega confirmada nos últimos 7 dias.` : `${endpoints} endereço(s) ativo(s). Nenhuma entrega confirmada nos últimos 7 dias.`,
        failedDeliveries ? { label: 'Ver entregas com falha', target: '/cockpit/operations' } : null,
        { activeEndpoints: endpoints, failedDeliveries7d: failedDeliveries, successfulDeliveries7d: okDeliveries, provenEndpoints7d: provenEndpoints }, provenEndpoints === endpoints),
      item('billing', 'Assinatura (Stripe)', stripeOff ? 'DISABLED' : stripeProblem ? 'ATTENTION' : 'CONNECTED',
        stripeOff ? `Cobrança da assinatura pelo provedor desligada neste ambiente. Plano atual: ${subscription?.plan?.name ?? 'FREE'}.`
          : stripeProblem ?? (!stripeRef ? `${planLabel}. Sem assinatura registrada no Stripe.`
          : periodEnded ? `${planLabel}, com assinatura registrada no Stripe. O período registrado já terminou.`
          : stripeVerified ? `${planLabel}. O Stripe confirmou a assinatura nos últimos 7 dias.`
          : `${planLabel}, com assinatura registrada no Stripe. Nenhuma confirmação nos últimos 7 dias.`),
        { label: 'Abrir assinatura', target: '/billing' },
        { plan: subscription?.plan?.name ?? null, subscriptionStatus: subscription?.status ?? null }, stripeVerified),
      item('email', 'E-mail transacional', has('RESEND_API_KEY') ? 'CONNECTED' : 'NOT_CONFIGURED',
        has('RESEND_API_KEY') ? 'Chave do provedor presente. O envio não é conferido aqui.' : 'Sem chave do provedor de e-mail: convites e redefinição de senha não são enviados por e-mail.', null,
        { configured: has('RESEND_API_KEY') }, false),
      item('google', 'Entrar com Google', has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET') ? 'CONNECTED' : 'DISABLED',
        has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET') ? 'Entrada com Google configurada. O funcionamento não é conferido aqui.' : 'Entrada com Google não configurada neste ambiente.', null,
        { configured: has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET') }, false),
    ]
    const attention = items.filter(entry => entry.state === 'ATTENTION').length
    return {
      available: true, evaluatedAt: now.toISOString(), windowDays: 7,
      state: attention ? 'ATTENTION' as const : 'EVALUATED' as const,
      reason: attention ? `${attention} integração(ões) pedem atenção.` : 'Nenhuma integração com falha recente.',
      items,
    }
  }

  async updateOrganizationSettings(
    orgId: string,
    data: UpdateOrganizationSettingsDto,
    actor: ActorSession,
  ) {
    try {
      const organization = await this.prisma.$transaction(async tx => {
        const [before] = await tx.$queryRaw<Array<{
          id: string; name: string; slug: string; timezone: string; currency: string
        }>>`
          SELECT id, name, slug, timezone, currency
          FROM "Organization" WHERE id = ${orgId} FOR NO KEY UPDATE
        `
        if (!before) throw new NotFoundException('Organização não encontrada.')
        await assertActiveAdmin(tx, orgId, actor)
        // Dentro da transação: se esta leitura falhar, nada foi salvo e o erro diz a verdade.
        const summary = await this.planAndMembers(orgId, tx)

        const changes: UpdateOrganizationSettingsDto = {}
        const metadata: Record<string, string> = {}
        for (const field of ['name', 'timezone', 'currency'] as const) {
          const next = data[field]
          if (next === undefined || next === before[field]) continue
          Object.assign(changes, { [field]: next })
          metadata[`${field}Before`] = before[field]
          metadata[`${field}After`] = next
        }
        if (!Object.keys(changes).length) return { ...before, ...summary }
        // Aba aberta antes desta versão não informa o que tinha lido: recusa em vez de sobrescrever às cegas.
        if ((Object.keys(changes) as Array<'name' | 'timezone' | 'currency'>).some(field => data.expected?.[field] === undefined)) {
          throw new ConflictException({
            code: 'SETTINGS_PRECONDITION_REQUIRED',
            message: 'Esta página está desatualizada. Atualize a página e confira os valores antes de salvar.',
          })
        }
        const conflicts = (['name', 'timezone', 'currency'] as const).filter(field =>
          changes[field] !== undefined && data.expected![field] !== before[field])
        if (conflicts.length) {
          throw new ConflictException({
            code: 'SETTINGS_CONCURRENT_MODIFICATION',
            message: 'Outra pessoa alterou estas configurações. Confira o valor atual antes de salvar.',
            details: { fields: conflicts, current: { name: before.name, timezone: before.timezone, currency: before.currency } },
          })
        }

        const updated = await tx.organization.update({
          where: { id: orgId },
          data: changes,
          select: { id: true, name: true, slug: true, timezone: true, currency: true },
        })
        await tx.auditEvent.create({
          data: {
            orgId, personId: actor.personId, actorPersonId: actor.personId, actorUserId: actor.userId,
            action: AUDIT_ACTIONS.ORGANIZATION_SETTINGS_UPDATED,
            entityType: 'ORGANIZATION', entityId: orgId,
            context: 'Configurações da empresa atualizadas', metadata,
          },
        })
        return { ...updated, ...summary }
      })

      return organization
    } catch (error) {
      this.logger.error(
        `Erro ao atualizar configurações da organização ${orgId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      )
      throw error
    }
  }
}
