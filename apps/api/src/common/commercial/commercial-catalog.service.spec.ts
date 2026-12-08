import { BadRequestException, ConflictException } from '@nestjs/common'
import { canonicalCatalogJson, getCommercialCatalog } from './commercial-catalog'
import { CommercialCatalogService, catalogContentHash, diffCatalogPrices } from './commercial-catalog.service'

const seed = getCommercialCatalog()
const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'version-1',
  version: seed.version,
  status: 'PROPOSAL',
  definitionJson: JSON.parse(canonicalCatalogJson(seed)),
  contentHash: catalogContentHash(seed),
  effectiveFrom: null,
  effectiveUntil: null,
  ...overrides,
})

function service(found: { published?: unknown; proposal?: unknown; error?: Error }) {
  const prisma = {
    commercialCatalogVersion: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (found.error) throw found.error
        return where.status === 'PUBLISHED' ? found.published ?? null : found.proposal ?? null
      }),
    },
  }
  return { prisma, catalog: new CommercialCatalogService(prisma as any) }
}

describe('CommercialCatalogService.getCurrent', () => {
  it('prefere a versão publicada em vigor', async () => {
    const published = row({ id: 'published', status: 'PUBLISHED', effectiveFrom: new Date('2026-12-01T00:00:00Z') })
    const { catalog } = service({ published, proposal: row() })
    await expect(catalog.getCurrent()).resolves.toMatchObject({ source: 'database', status: 'published', versionId: 'published' })
  })

  it('sem publicação, usa a proposta mais recente como proposta', async () => {
    const { catalog } = service({ proposal: row() })
    const current = await catalog.getCurrent()
    expect(current).toMatchObject({ source: 'database', status: 'proposal', versionId: 'version-1' })
    expect(current.catalog.core.priceCents).toBe(3990)
  })

  it('recusa linha adulterada (hash divergente) e cai na semente do código', async () => {
    const tampered = row({ definitionJson: { ...JSON.parse(canonicalCatalogJson(seed)), core: { ...seed.core, priceCents: 1 } } })
    const { catalog } = service({ proposal: tampered })
    const current = await catalog.getCurrent()
    expect(current).toMatchObject({ source: 'code', versionId: null })
    expect(current.catalog.core.priceCents).toBe(3990)
  })

  it('recusa versão com identificador divergente e catálogo estruturalmente inválido', () => {
    const { catalog } = service({})
    expect(() => catalog.verify(row({ version: 'outra' }))).toThrow(/identificador divergente/)
    const broken = { ...JSON.parse(canonicalCatalogJson(seed)), users: { min: 5, max: 1 } }
    expect(() => catalog.verify({ version: seed.version, definitionJson: broken, contentHash: catalogContentHash(broken) })).toThrow(/faixa/)
  })

  it('banco indisponível não derruba a página pública', async () => {
    const { catalog } = service({ error: new Error('connection refused') })
    await expect(catalog.getCurrent()).resolves.toMatchObject({ source: 'code', status: 'proposal' })
  })
})

describe('CommercialCatalogService.publish', () => {
  const tx = (target: unknown, open: unknown = null) => ({
    $queryRaw: jest.fn().mockResolvedValue([{ locked: 1 }]),
    commercialCatalogVersion: {
      findUnique: jest.fn().mockResolvedValue(target),
      findFirst: jest.fn().mockResolvedValue(open),
      update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
  })
  const withTx = (client: ReturnType<typeof tx>) =>
    new CommercialCatalogService({ $transaction: (fn: any) => fn(client) } as any)

  it('publica uma proposta e encerra a vigência da publicação em aberto, sob advisory lock', async () => {
    const client = tx(row(), row({ id: 'old', status: 'PUBLISHED', effectiveFrom: new Date('2026-12-01T00:00:00Z') }))
    const from = new Date('2027-01-01T03:00:00Z')
    await withTx(client).publish(seed.version, from, new Date('2026-12-07T15:00:00Z'))
    expect(client.$queryRaw).toHaveBeenCalledTimes(1)
    expect(client.commercialCatalogVersion.update).toHaveBeenNthCalledWith(1, { where: { id: 'old' }, data: { effectiveUntil: from } })
    expect(client.commercialCatalogVersion.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'version-1' },
      data: { status: 'PUBLISHED', effectiveFrom: from, publishedAt: new Date('2026-12-07T15:00:00Z') },
    })
  })

  it('recusa publicar o que não é proposta e vigência que não avança', async () => {
    await expect(withTx(tx(row({ status: 'PUBLISHED' }))).publish(seed.version, new Date())).rejects.toBeInstanceOf(ConflictException)
    const open = row({ id: 'old', status: 'PUBLISHED', effectiveFrom: new Date('2027-01-01T00:00:00Z') })
    await expect(withTx(tx(row(), open)).publish(seed.version, new Date('2026-12-31T00:00:00Z'))).rejects.toBeInstanceOf(ConflictException)
    await expect(withTx(tx(row())).publish(seed.version, new Date('invalid'))).rejects.toBeInstanceOf(ConflictException)
  })

  it('não publica versão adulterada', async () => {
    const client = tx(row({ contentHash: '0'.repeat(64) }))
    await expect(withTx(client).publish(seed.version, new Date())).rejects.toThrow(/hash divergente/)
    expect(client.commercialCatalogVersion.update).not.toHaveBeenCalled()
  })
})

describe('CommercialCatalogService — decisões auditadas (MOD-07a)', () => {
  const decision = { orgId: 'org-platform', actorUserId: 'user-platform', actorPersonId: 'person-platform', reason: 'Aprovado pelo proprietário em reunião' }
  const tx = (target: unknown, open: unknown = null) => ({
    $queryRaw: jest.fn().mockResolvedValue([{ locked: 1 }]),
    commercialCatalogVersion: {
      findUnique: jest.fn().mockResolvedValue(target),
      findFirst: jest.fn().mockResolvedValue(open),
      update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
    auditEvent: { create: jest.fn().mockResolvedValue({}) },
  })
  const withTx = (client: ReturnType<typeof tx>) =>
    new CommercialCatalogService({ $transaction: (fn: any) => fn(client) } as any)

  it('publica e grava a decisão na mesma transação, com versão substituída, hash e motivo', async () => {
    const client = tx(row(), row({ id: 'old', version: 'antiga', status: 'PUBLISHED', effectiveFrom: new Date('2026-12-01T00:00:00Z') }))
    const from = new Date('2027-01-01T03:00:00Z')
    await withTx(client).publish(seed.version, from, new Date('2026-12-08T12:00:00Z'), {
      expectedContentHash: catalogContentHash(seed),
      decision,
    })
    expect(client.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-platform',
        action: 'COMMERCIAL_CATALOG_PUBLISHED',
        actorUserId: 'user-platform',
        actorPersonId: 'person-platform',
        entityType: 'CommercialCatalogVersion',
        entityId: 'version-1',
        context: decision.reason,
        metadata: expect.objectContaining({
          version: seed.version,
          contentHash: catalogContentHash(seed),
          effectiveFrom: from.toISOString(),
          supersededVersion: 'antiga',
          scope: 'platform',
        }),
      }),
    })
  })

  it('recusa decidir sobre conteúdo diferente do revisado, sem gravar nada', async () => {
    const client = tx(row())
    await expect(
      withTx(client).publish(seed.version, new Date('2027-01-01T00:00:00Z'), new Date(), { expectedContentHash: 'f'.repeat(64), decision }),
    ).rejects.toThrow(/não é o revisado/)
    await expect(withTx(client).retire(seed.version, new Date(), { expectedContentHash: 'f'.repeat(64), decision })).rejects.toBeInstanceOf(ConflictException)
    expect(client.commercialCatalogVersion.update).not.toHaveBeenCalled()
    expect(client.auditEvent.create).not.toHaveBeenCalled()
  })

  it('retira e audita; retirar o que já foi retirado não gera novo registro', async () => {
    const published = row({ status: 'PUBLISHED', effectiveFrom: new Date('2026-12-01T00:00:00Z') })
    const client = tx(published)
    const now = new Date('2026-12-08T12:00:00Z')
    await withTx(client).retire(seed.version, now, { decision })
    expect(client.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'COMMERCIAL_CATALOG_RETIRED',
        metadata: expect.objectContaining({ previousStatus: 'PUBLISHED', effectiveUntil: now.toISOString() }),
      }),
    })

    const again = tx(row({ status: 'RETIRED' }))
    await withTx(again).retire(seed.version, now, { decision })
    expect(again.commercialCatalogVersion.update).not.toHaveBeenCalled()
    expect(again.auditEvent.create).not.toHaveBeenCalled()
  })

  it('regressão (Codex P2): chamador interno não grava decisão com justificativa vazia ou curta após normalizar', async () => {
    for (const reason of [' '.repeat(12), '\n\t  \n\t  ', '  curto     ']) {
      const client = tx(row())
      await expect(
        withTx(client).publish(seed.version, new Date('2027-01-01T00:00:00Z'), new Date(), { decision: { ...decision, reason } }),
      ).rejects.toBeInstanceOf(BadRequestException)
      await expect(withTx(client).retire(seed.version, new Date(), { decision: { ...decision, reason } })).rejects.toBeInstanceOf(BadRequestException)
      expect(client.$queryRaw).not.toHaveBeenCalled()
      expect(client.commercialCatalogVersion.update).not.toHaveBeenCalled()
      expect(client.auditEvent.create).not.toHaveBeenCalled()
    }
  })

  it('regressão (Codex P2): grava a justificativa normalizada', async () => {
    const client = tx(row())
    await withTx(client).publish(seed.version, new Date('2027-01-01T00:00:00Z'), new Date(), {
      decision: { ...decision, reason: '  Aprovado   pelo\n proprietário  ' },
    })
    expect(client.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ context: 'Aprovado pelo proprietário' }) })
  })

  it('sem decisão (uso interno existente), não grava auditoria', async () => {
    const client = tx(row())
    await withTx(client).publish(seed.version, new Date('2027-01-01T00:00:00Z'))
    expect(client.auditEvent.create).not.toHaveBeenCalled()
  })
})

describe('CommercialCatalogService — visão administrativa (MOD-07a)', () => {
  const stored = (overrides: Record<string, unknown> = {}) => ({
    ...row(),
    publishedAt: null,
    retiredAt: null,
    notes: null,
    createdAt: new Date('2026-12-07T15:00:00Z'),
    ...overrides,
  })

  it('lista versões com a integridade conferida, sem esconder linhas adulteradas', async () => {
    const tampered = stored({ version: 'adulterada', contentHash: '0'.repeat(64) })
    const prisma = { commercialCatalogVersion: { findMany: jest.fn().mockResolvedValue([stored(), tampered]) } }
    const versions = await new CommercialCatalogService(prisma as any).listVersions()
    expect(versions.map(v => [v.version, v.integrity.ok])).toEqual([[seed.version, true], ['adulterada', false]])
    expect(versions[0]).not.toHaveProperty('definitionJson')
  })

  it('detalha uma versão com histórico e diferenças de preço frente ao catálogo vigente', async () => {
    const changed = JSON.parse(canonicalCatalogJson(seed))
    changed.version = '2027-01-01.modular-v3'
    changed.core.priceCents = 4490
    const candidate = stored({
      version: changed.version,
      definitionJson: changed,
      contentHash: catalogContentHash(changed),
      priceRevisions: [{ itemKind: 'CORE', itemKey: 'core', amountCents: 4490, source: 'CATALOG_VERSION', recordedAt: new Date('2026-12-08T00:00:00Z') }],
    })
    const prisma = {
      commercialCatalogVersion: {
        findUnique: jest.fn().mockResolvedValue(candidate),
        findFirst: jest.fn(async ({ where }: any) => (where.status === 'PROPOSAL' ? row() : null)),
      },
    }
    const detail = await new CommercialCatalogService(prisma as any).getVersionDetail(changed.version)
    expect(detail.integrity).toEqual({ ok: true })
    expect(detail.comparedWith).toEqual({ version: seed.version, status: 'proposal', source: 'database' })
    expect(detail.priceChanges).toEqual([{ itemKind: 'CORE', itemKey: 'core', name: seed.core.name, currentCents: 3990, proposedCents: 4490 }])
    expect(detail.priceRevisions).toHaveLength(1)
  })

  it('versão inexistente responde 404', async () => {
    const prisma = { commercialCatalogVersion: { findUnique: jest.fn().mockResolvedValue(null) } }
    await expect(new CommercialCatalogService(prisma as any).getVersionDetail('nada')).rejects.toThrow(/não encontrada/)
  })
})

describe('diffCatalogPrices', () => {
  it('não aponta nada entre catálogos iguais e mostra itens que entram ou saem', () => {
    expect(diffCatalogPrices(seed, seed)).toEqual([])
    const without = { ...seed, addons: seed.addons.slice(1) }
    const removed = seed.addons[0]
    expect(diffCatalogPrices(seed, without)).toEqual([
      { itemKind: 'ADDON', itemKey: removed.id, name: removed.name, currentCents: removed.priceCents, proposedCents: null },
    ])
  })
})
