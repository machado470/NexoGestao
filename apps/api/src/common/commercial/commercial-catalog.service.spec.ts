import { ConflictException } from '@nestjs/common'
import { canonicalCatalogJson, getCommercialCatalog } from './commercial-catalog'
import { CommercialCatalogService, catalogContentHash } from './commercial-catalog.service'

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
