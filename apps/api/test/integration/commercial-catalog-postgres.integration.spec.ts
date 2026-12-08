import { ConflictException } from '@nestjs/common'
import { PlanName, PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { CommercialCatalog, getCommercialCatalog } from '../../src/common/commercial/commercial-catalog'
import { CommercialCatalogService } from '../../src/common/commercial/commercial-catalog.service'
import { describeRealIntegration } from './infra-guards'

/**
 * MOD-02b com PostgreSQL real (migração 20261221090000): versão semente,
 * imutabilidade e transições garantidas pelo banco, histórico de preços,
 * snapshots das assinaturas e publicação concorrente.
 */
describeRealIntegration('Catálogo comercial persistente / PostgreSQL real', () => {
  jest.setTimeout(60000)
  const prisma = new PrismaClient()
  const service = new CommercialCatalogService(prisma as any)
  const seed = getCommercialCatalog()
  const qa = randomUUID().slice(0, 8)
  const orgId = randomUUID()
  const versionOf = (suffix: string): CommercialCatalog => ({ ...(JSON.parse(JSON.stringify(seed)) as CommercialCatalog), version: `qa-${qa}-${suffix}` })
  const created: string[] = []
  let free: { id: string; priceCents: number }
  let pro: { id: string }

  beforeAll(async () => {
    free = await prisma.plan.upsert({ where: { name: PlanName.FREE }, update: {}, create: { name: PlanName.FREE, displayName: 'Free', priceCents: 0 } })
    pro = await prisma.plan.upsert({ where: { name: PlanName.PRO }, update: {}, create: { name: PlanName.PRO, displayName: 'Pro', priceCents: 13990 } })
    await prisma.organization.create({ data: { id: orgId, name: 'Catálogo QA', slug: `catalogo-qa-${qa}` } })
  })

  afterAll(async () => {
    try {
      await prisma.subscription.deleteMany({ where: { orgId } })
      await prisma.organization.deleteMany({ where: { id: orgId } })
      for (const version of created) await service.retire(version).catch(() => undefined)
    } finally {
      await prisma.$disconnect()
    }
  })

  it('a migração grava a versão semente como proposta íntegra, com o histórico dos itens', async () => {
    const row = await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { version: seed.version }, include: { priceRevisions: true } })
    expect(row.status).toBe('PROPOSAL')
    expect(service.verify(row).core.priceCents).toBe(seed.core.priceCents)
    const items = row.priceRevisions.filter(item => item.source === 'CATALOG_VERSION')
    expect(items).toHaveLength(1 + seed.modules.length + seed.addons.length)
    expect(items.find(item => item.itemKey === 'vendas_pdv')?.amountCents).toBeNull()

    const current = await service.getCurrent()
    expect(current.source).toBe('database')
  })

  it('o banco impede alterar conteúdo, voltar estado, excluir versão ou reescrever o histórico', async () => {
    const row = await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { version: seed.version } })
    // SQL direto: a proteção é do banco, não do serviço.
    await expect(prisma.$executeRaw`UPDATE "CommercialCatalogVersion" SET "definitionJson" = '{"forged":true}'::jsonb WHERE id = ${row.id}`).rejects.toThrow(/imutável/)
    await expect(prisma.$executeRaw`UPDATE "CommercialCatalogVersion" SET "status" = 'DRAFT' WHERE id = ${row.id}`).rejects.toThrow(/Transição inválida/)
    await expect(prisma.$executeRaw`DELETE FROM "CommercialCatalogVersion" WHERE id = ${row.id}`).rejects.toThrow(/não pode ser excluída/)

    const revision = await prisma.commercialPriceRevision.findFirstOrThrow({ where: { catalogVersionId: row.id } })
    await expect(prisma.$executeRaw`UPDATE "CommercialPriceRevision" SET "amountCents" = 1 WHERE id = ${revision.id}`).rejects.toThrow(/somente inserção/)
    await expect(prisma.$executeRaw`DELETE FROM "CommercialPriceRevision" WHERE id = ${revision.id}`).rejects.toThrow(/somente inserção/)
    await expect(
      prisma.$executeRaw`INSERT INTO "CommercialPriceRevision" ("catalogVersionId", "itemKind", "itemKey", "amountCents", "source") VALUES (${row.id}, 'MODULE', 'forjado', 1, 'CATALOG_VERSION')`,
    ).rejects.toThrow(/rascunho/)
    await expect(
      prisma.$executeRaw`INSERT INTO "CommercialDiscount" ("catalogVersionId", "code", "name", "percentOffBps", "appliesTo") VALUES (${row.id}, 'X', 'X', 1000, ARRAY['core'])`,
    ).rejects.toThrow(/rascunho/)
    expect((await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { id: row.id } })).contentHash).toBe(row.contentHash)
  })

  it('toda mudança no preço de um plano entra no histórico', async () => {
    const before = await prisma.commercialPriceRevision.count({ where: { itemKind: 'PLAN', itemKey: 'FREE', source: 'PLAN_UPDATE' } })
    try {
      await prisma.plan.update({ where: { id: free.id }, data: { priceCents: free.priceCents + 1 } })
      await prisma.plan.update({ where: { id: free.id }, data: { displayName: 'Free' } })
    } finally {
      await prisma.plan.update({ where: { id: free.id }, data: { priceCents: free.priceCents } })
    }
    const history = await prisma.commercialPriceRevision.findMany({
      where: { itemKind: 'PLAN', itemKey: 'FREE', source: 'PLAN_UPDATE' },
      orderBy: { recordedAt: 'asc' },
    })
    expect(history).toHaveLength(before + 2)
    expect(history.slice(-2).map(item => [item.previousAmountCents, item.amountCents])).toEqual([
      [free.priceCents, free.priceCents + 1],
      [free.priceCents + 1, free.priceCents],
    ])
  })

  it('snapshot imutável ao criar assinatura e ao trocar de plano; mudança de status não gera snapshot', async () => {
    const subscription = await prisma.subscription.create({
      data: { orgId, planId: free.id, status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 86400000) },
    })
    await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'PAST_DUE' } })
    await prisma.subscription.update({ where: { id: subscription.id }, data: { planId: pro.id } })

    const snapshots = await prisma.subscriptionCommercialSnapshot.findMany({ where: { subscriptionId: subscription.id }, orderBy: { capturedAt: 'asc' } })
    expect(snapshots.map(item => [item.reason, item.planName, item.entitlementPolicy])).toEqual([
      ['SUBSCRIPTION_CREATED', 'FREE', 'LEGACY_FULL_ACCESS'],
      ['PLAN_CHANGED', 'PRO', 'LEGACY_FULL_ACCESS'],
    ])
    expect(snapshots[0].priceCents).toBe(free.priceCents)
    expect(snapshots[0].orgId).toBe(orgId)

    await expect(prisma.$executeRaw`UPDATE "SubscriptionCommercialSnapshot" SET "priceCents" = 1 WHERE id = ${snapshots[0].id}`).rejects.toThrow(/imutáveis/)
    await expect(prisma.$executeRaw`DELETE FROM "SubscriptionCommercialSnapshot" WHERE id = ${snapshots[0].id}`).rejects.toThrow(/imutáveis/)

    await prisma.subscription.delete({ where: { id: subscription.id } })
    expect(await prisma.subscriptionCommercialSnapshot.count({ where: { subscriptionId: subscription.id } })).toBe(0)
  })

  it('publicações concorrentes: no máximo uma versão publicada em aberto', async () => {
    const [a, b] = [versionOf('a'), versionOf('b')]
    await service.registerProposal(a)
    await service.registerProposal(b)
    created.push(a.version, b.version)

    const from = new Date(Date.now() - 60_000)
    const results = await Promise.allSettled([service.publish(a.version, from), service.publish(b.version, from)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(ConflictException)
    expect(await prisma.commercialCatalogVersion.count({ where: { status: 'PUBLISHED', effectiveUntil: null } })).toBe(1)

    const winner = (results.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<{ version: string }>).value.version
    const loser = winner === a.version ? b.version : a.version
    const current = await service.getCurrent()
    expect(current).toMatchObject({ source: 'database', status: 'published' })
    expect(current.catalog.version).toBe(winner)

    // Sem o serviço (e sem o lock), o índice parcial ainda recusa uma segunda publicação em aberto.
    await expect(
      prisma.commercialCatalogVersion.update({ where: { version: loser }, data: { status: 'PUBLISHED', effectiveFrom: from, publishedAt: new Date() } }),
    ).rejects.toThrow()

    // Publicação repetida da mesma versão é recusada.
    await expect(service.publish(winner, new Date())).rejects.toBeInstanceOf(ConflictException)

    await service.retire(winner)
    await service.retire(loser)
    const retired = await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { version: winner } })
    expect(retired.status).toBe('RETIRED')
    expect(retired.effectiveUntil).not.toBeNull()
    expect((await service.getCurrent()).catalog.version).not.toBe(winner)
  })

  it('MOD-07a: publicação e retirada decididas gravam a auditoria na mesma transação', async () => {
    const proposal = versionOf('audit')
    const registered = await service.registerProposal(proposal)
    created.push(proposal.version)
    const decision = { orgId, actorUserId: `user-${qa}`, reason: 'Publicação de teste auditada (QA)' }

    // Hash diferente do revisado: nada muda e nada é auditado.
    await expect(service.publish(proposal.version, new Date(), new Date(), { expectedContentHash: 'f'.repeat(64), decision })).rejects.toBeInstanceOf(ConflictException)
    expect((await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { version: proposal.version } })).status).toBe('PROPOSAL')

    // Falha ao auditar (organização inexistente): a publicação é desfeita junto.
    await expect(
      service.publish(proposal.version, new Date(), new Date(), { expectedContentHash: registered.contentHash, decision: { ...decision, orgId: randomUUID() } }),
    ).rejects.toThrow()
    expect((await prisma.commercialCatalogVersion.findUniqueOrThrow({ where: { version: proposal.version } })).status).toBe('PROPOSAL')

    const published = await service.publish(proposal.version, new Date(Date.now() - 1000), new Date(), { expectedContentHash: registered.contentHash, decision })
    await service.retire(proposal.version, new Date(), { expectedContentHash: registered.contentHash, decision })

    const events = await prisma.auditEvent.findMany({ where: { orgId, entityId: published.id }, orderBy: { createdAt: 'asc' } })
    expect(events.map(event => event.action)).toEqual(['COMMERCIAL_CATALOG_PUBLISHED', 'COMMERCIAL_CATALOG_RETIRED'])
    expect(events[0]).toMatchObject({ actorUserId: decision.actorUserId, entityType: 'CommercialCatalogVersion', context: decision.reason })
    expect(events[0].metadata).toMatchObject({ version: proposal.version, contentHash: registered.contentHash, scope: 'platform' })
    await prisma.auditEvent.deleteMany({ where: { orgId } })
  })

  it('rascunho pode ser excluído com seus itens (cascata permitida)', async () => {
    const draft = await prisma.commercialCatalogVersion.create({
      data: { version: `qa-${qa}-draft`, status: 'DRAFT', definitionJson: {}, contentHash: 'a'.repeat(64) },
    })
    await prisma.commercialPriceRevision.create({ data: { catalogVersionId: draft.id, itemKind: 'CORE', itemKey: 'core', amountCents: 1, source: 'CATALOG_VERSION' } })
    await prisma.commercialDiscount.create({ data: { catalogVersionId: draft.id, code: 'QA', name: 'QA', percentOffBps: 500, appliesTo: ['core'] } })
    await prisma.commercialCatalogVersion.delete({ where: { id: draft.id } })
    expect(await prisma.commercialPriceRevision.count({ where: { catalogVersionId: draft.id } })).toBe(0)
  })
})
