import { actorSession } from '../auth/actor-session'
import { OrganizationSettingsService } from './organization-settings.service'
import { PrismaService } from '../prisma/prisma.service'

const organization = {
  id: 'org-1',
  name: 'Oficina Antiga',
  slug: 'oficina-antiga',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
}

const read = { name: organization.name, timezone: organization.timezone, currency: organization.currency }
const actor = actorSession({ sub: 'admin-user', personId: 'admin-person', orgId: 'org-1', sessionVersion: 0, exp: 4_102_444_800 })

const mockPrisma = {
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  auditEvent: { create: jest.fn() },
  subscription: { findUnique: jest.fn() },
  user: { count: jest.fn(), findFirst: jest.fn() },
  organization: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
}

describe('OrganizationSettingsService', () => {
  const service = new OrganizationSettingsService(mockPrisma as unknown as PrismaService)

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrisma.$transaction.mockImplementation(callback => callback(mockPrisma))
    mockPrisma.$queryRaw.mockResolvedValue([organization])
    mockPrisma.subscription.findUnique.mockResolvedValue({ plan: { name: 'PRO' } })
    mockPrisma.user.count.mockResolvedValue(4)
    mockPrisma.user.findFirst.mockResolvedValue({ id: actor.userId })
  })

  it('carrega as configurações persistidas pelo id da organização autenticada', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(organization)

    await expect(service.getOrganizationSettings('org-1')).resolves.toEqual({
      ...organization,
      currentPlan: 'PRO',
      membersCount: 4,
    })
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'org-1' } }),
    )
  })

  it('salva name e timezone usando o contrato canônico', async () => {
    mockPrisma.organization.update.mockResolvedValue({ ...organization, name: 'Oficina Nova', timezone: 'UTC' })

    await service.updateOrganizationSettings('org-1', { name: 'Oficina Nova', timezone: 'UTC', expected: read }, actor)

    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'org-1' },
        data: { name: 'Oficina Nova', timezone: 'UTC' },
      }),
    )
  })

  it('registra apenas os campos alterados e identifica o administrador', async () => {
    mockPrisma.organization.update.mockResolvedValue({ ...organization, currency: 'USD' })
    await service.updateOrganizationSettings('org-1', { currency: 'USD', name: organization.name, expected: read }, actor)
    expect(mockPrisma.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-1', entityId: 'org-1', action: 'ORGANIZATION_SETTINGS_UPDATED',
        actorUserId: actor.userId, actorPersonId: actor.personId,
        metadata: { currencyBefore: 'BRL', currencyAfter: 'USD' },
      }),
    })
  })

  it('recusa desfazer a alteração de outra pessoa no mesmo campo e devolve o valor atual', async () => {
    await expect(service.updateOrganizationSettings('org-1', { timezone: 'UTC', expected: { timezone: 'America/Manaus' } }, actor))
      .rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SETTINGS_CONCURRENT_MODIFICATION', details: expect.objectContaining({ fields: ['timezone'] }) }) })
    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
    expect(mockPrisma.auditEvent.create).not.toHaveBeenCalled()
  })

  it('aceita quando outra pessoa mudou um campo diferente', async () => {
    mockPrisma.organization.update.mockResolvedValue({ ...organization, name: 'Nova' })
    await service.updateOrganizationSettings('org-1', { name: 'Nova', expected: { name: organization.name, timezone: 'America/Manaus' } }, actor)
    expect(mockPrisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ data: { name: 'Nova' } }))
  })

  it('recusa a aba antiga, que não informa o que tinha lido, sem gravar nada', async () => {
    await expect(service.updateOrganizationSettings('org-1', { name: 'Nova' }, actor))
      .rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SETTINGS_PRECONDITION_REQUIRED' }) })
    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
  })

  it.each(['', 'admin-user'])('recusa quem não é mais administrador ativo na hora de gravar (%s)', async userId => {
    mockPrisma.user.findFirst.mockResolvedValue(null)
    await expect(service.updateOrganizationSettings('org-1', { name: 'Nova', expected: read }, { ...actor, userId })).rejects.toMatchObject({ status: 403 })
    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
  })

  it('não grava quando a leitura do plano falha: a resposta de erro diz a verdade', async () => {
    mockPrisma.subscription.findUnique.mockRejectedValue(new Error('plano indisponível'))
    await expect(service.updateOrganizationSettings('org-1', { name: 'Nova', expected: read }, actor)).rejects.toThrow('plano indisponível')
    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
  })

  it('evita registro e escrita quando os valores são idênticos', async () => {
    await service.updateOrganizationSettings('org-1', { currency: 'BRL' }, actor)
    expect(mockPrisma.organization.update).not.toHaveBeenCalled()
    expect(mockPrisma.auditEvent.create).not.toHaveBeenCalled()
  })

  it('isola tenants usando exclusivamente o orgId autenticado recebido pelo service', async () => {
    mockPrisma.organization.update.mockResolvedValue({ ...organization, id: 'org-authenticated', name: 'Tenant Correto' })

    await service.updateOrganizationSettings('org-authenticated', { name: 'Tenant Correto', expected: read }, { ...actor, orgId: 'org-authenticated' })

    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'org-authenticated' }, data: { name: 'Tenant Correto' } }),
    )
  })
})


describe('OrganizationSettingsService administrative summary', () => {
  it('produz decisões oficiais com evidência isolada pelo tenant', async () => {
    const count = (n: number) => jest.fn().mockResolvedValue(n)
    const prisma = { $transaction: jest.fn().mockResolvedValue([{ ...organization, createdAt: new Date(), executionConfig: null }, [{ id: 'admin-1', email: 'a@nexo.test', role: 'ADMIN', active: true, inviteExpiresAt: null, createdAt: new Date(), inviteToken: null, person: { name: 'Admin', active: true } }, { id: 'left', email: 'b@nexo.test', role: 'ADMIN', active: true, inviteExpiresAt: null, createdAt: new Date(), inviteToken: null, person: { name: 'Saiu', active: false } }, { id: 'inv', email: 'c@nexo.test', role: 'STAFF', active: false, inviteExpiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), inviteToken: 'hash-secreto', person: null }], { createdAt: new Date('2026-12-30T12:00:00Z') }]), organization: { findUnique: jest.fn() }, user: { findMany: jest.fn() }, auditEvent: { findFirst: jest.fn() },
      whatsAppMessage: { count: count(0) }, whatsAppWebhookEvent: { count: count(0) }, webhookEndpoint: { findMany: jest.fn().mockResolvedValue([{ updatedAt: new Date(), deliveries: [] }]) }, webhookDelivery: { count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(5) },
      subscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', plan: { name: 'FREE' } }) } } as any
    const result = await new OrganizationSettingsService(prisma).getAdministrativeSummary('org-1')
    expect(prisma.organization.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-1' } }))
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org-1' } }))
    expect(result.sections.find((item) => item.key === 'permissions')?.state).toBe('CONFIGURED')
    // CFG-01: administrador com pessoa inativa não conta; convite pendente aparece sem o hash; modo efetivo informado.
    expect(result.access).toMatchObject({ activeAdministratorCount: 1, activeMemberCount: 1, pendingInviteCount: 1 })
    expect(JSON.stringify(result)).not.toContain('hash-secreto')
    expect(result.organization.updatedAt).toEqual(new Date('2026-12-30T12:00:00Z'))
    expect(result.sections.find((item) => item.key === 'operation')?.evidence).toContainEqual({ key: 'executionModeConfigured', value: false })
    // F2 · Lote 12: situação real das integrações, sempre filtrada pela empresa.
    expect(result.integrations).toMatchObject({ available: true, state: 'ATTENTION' })
    expect(result.integrations.items.find((item: any) => item.key === 'webhooks')).toMatchObject({ state: 'ATTENTION', action: { target: '/cockpit/operations' } })
    for (const model of ['whatsAppMessage', 'whatsAppWebhookEvent']) expect(prisma[model].count).toHaveBeenCalledWith({ where: expect.objectContaining({ orgId: 'org-1' }) })
    expect(prisma.webhookEndpoint.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org-1', active: true } }))
    expect(prisma.webhookDelivery.count).toHaveBeenCalledWith({ where: expect.objectContaining({ endpoint: { orgId: 'org-1', active: true } }) })
    expect(JSON.stringify(result.integrations)).not.toMatch(/sk_|secret/i)
  })
})

describe('integration status only claims what was proven (CFG-01)', () => {
  const now = new Date('2026-12-31T12:00:00Z'), day = 86_400_000
  const ago = (days: number) => new Date(now.getTime() - days * day)
  const saved = { ...process.env }
  beforeEach(() => { Object.assign(process.env, { STRIPE_SECRET_KEY: 'valor-ficticio', WHATSAPP_PROVIDER: 'mock' }); delete process.env.STRIPE_ENABLED })
  afterAll(() => { process.env = saved })
  const status = async (data: { subscription?: any; endpoints?: any[]; delivered?: jest.Mock }) => {
    const none = { count: jest.fn().mockResolvedValue(0) }
    const db = {
      whatsAppMessage: { count: data.delivered ?? none.count }, whatsAppWebhookEvent: none, webhookDelivery: none,
      webhookEndpoint: { findMany: jest.fn().mockResolvedValue(data.endpoints ?? []) },
      subscription: { findUnique: jest.fn().mockResolvedValue(data.subscription ?? null) },
    }
    const { items } = await new OrganizationSettingsService(db as any).integrationStatus('org-1', now)
    return (key: string) => items.find((item: any) => item.key === key)!
  }
  const stripe = { status: 'ACTIVE', billingProvider: 'STRIPE', billingExternalRef: 'sub_ficticia', billingProviderEventAt: ago(1), currentPeriodEnd: ago(-20), plan: { name: 'PRO' } }

  it.each([
    ['confirmada há um dia pelo Stripe', {}, 'CONNECTED', true],
    ['só com a referência gravada', { billingProviderEventAt: null }, 'CONNECTED', false],
    ['com a última confirmação antiga', { billingProviderEventAt: ago(8) }, 'CONNECTED', false],
    ['com o período terminado', { currentPeriodEnd: ago(1) }, 'CONNECTED', false],
    ['de outro provedor', { billingProvider: 'MANUAL' }, 'CONNECTED', false],
    ['cancelada', { status: 'CANCELED' }, 'ATTENTION', false],
    ['suspensa', { status: 'SUSPENDED' }, 'ATTENTION', false],
    ['em atraso', { status: 'PAST_DUE' }, 'ATTENTION', false],
  ])('assinatura %s', async (_label, change, state, verified) => {
    expect((await status({ subscription: { ...stripe, ...change } }))('billing')).toMatchObject({ state, verified })
  })

  it.each([
    ['entrega depois da última alteração do endereço', [[3, 1]], true],
    ['entrega só no endereço anterior à alteração', [[1, 3]], false],
    ['entrega admitida no mesmo instante da alteração', [[2, 2]], false],
    ['um endereço provado e outro não', [[3, 1], [3, null]], false],
    ['nenhuma entrega', [[3, null]], false],
  ] as Array<[string, Array<[number, number | null]>, boolean]>)('webhooks: %s', async (_label, endpoints, verified) => {
    const item = (await status({ endpoints: endpoints.map(([changed, sent]) => ({ updatedAt: ago(changed), deliveries: sent === null ? [] : [{ lastAttemptAt: ago(sent) }] })) }))('webhooks')
    expect(item).toMatchObject({ state: 'CONNECTED', verified })
  })

  it('WhatsApp conta só entregas do provedor atual, e simulação nunca é prova', async () => {
    const delivered = jest.fn().mockResolvedValue(3)
    delivered.mockResolvedValueOnce(0)
    expect((await status({ delivered }))('whatsapp')).toMatchObject({ verified: false })
    expect(delivered).toHaveBeenCalledWith({ where: expect.objectContaining({ orgId: 'org-1', provider: 'mock', direction: 'OUTBOUND' }) })
  })
})
