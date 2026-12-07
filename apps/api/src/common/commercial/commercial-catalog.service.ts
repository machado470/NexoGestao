import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { CommercialCatalogVersion, Prisma } from '@prisma/client'
import { createHash } from 'crypto'
import { PrismaService } from '../../prisma/prisma.service'
import {
  CommercialCatalog,
  CommercialCatalogStatus,
  canonicalCatalogJson,
  getCommercialCatalog,
  validateCommercialCatalog,
} from './commercial-catalog'

export type CurrentCommercialCatalog = {
  catalog: CommercialCatalog
  status: CommercialCatalogStatus
  /** `database`: versão persistida e íntegra. `code`: semente, usada só se o banco não tiver versão válida. */
  source: 'database' | 'code'
  versionId: string | null
  effectiveFrom: Date | null
}

export function catalogContentHash(definition: unknown): string {
  return createHash('sha256').update(canonicalCatalogJson(definition), 'utf8').digest('hex')
}

const PUBLISH_LOCK = 'commercial-catalog:publish'

/**
 * Catálogo comercial persistente (Nexo Modular, MOD-02b).
 *
 * Leitura: versão PUBLISHED em vigor; sem ela, a PROPOSAL mais recente (exibida
 * como proposta, não vendável); sem nenhuma versão íntegra no banco, a semente
 * do código. Escrita: registrar proposta, publicar e retirar — sempre em
 * transação. O banco garante imutabilidade, transições e uma única publicação
 * em aberto (triggers e índice parcial da migração 20261221090000).
 *
 * Nada aqui altera assinaturas, preços de `Plan` ou a Stripe.
 */
@Injectable()
export class CommercialCatalogService {
  private readonly logger = new Logger(CommercialCatalogService.name)

  constructor(private readonly prisma: PrismaService) {}

  async getCurrent(now = new Date()): Promise<CurrentCommercialCatalog> {
    try {
      const published = await this.prisma.commercialCatalogVersion.findFirst({
        where: {
          status: 'PUBLISHED',
          effectiveFrom: { lte: now },
          OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
        },
        orderBy: { effectiveFrom: 'desc' },
      })
      const row =
        published ??
        (await this.prisma.commercialCatalogVersion.findFirst({
          where: { status: 'PROPOSAL' },
          orderBy: { createdAt: 'desc' },
        }))

      if (row) {
        return {
          catalog: this.verify(row),
          status: row.status.toLowerCase() as CommercialCatalogStatus,
          source: 'database',
          versionId: row.id,
          effectiveFrom: row.effectiveFrom,
        }
      }
      this.logger.warn('Nenhuma versão do catálogo comercial no banco; usando a definição semente.')
    } catch (error) {
      this.logger.error(
        `Catálogo comercial do banco indisponível ou inválido: ${error instanceof Error ? error.message : String(error)} — usando a definição semente.`,
      )
    }

    return { catalog: getCommercialCatalog(), status: 'proposal', source: 'code', versionId: null, effectiveFrom: null }
  }

  /** Confere hash, versão e estrutura de uma linha persistida. Lança se algo não bate. */
  verify(row: Pick<CommercialCatalogVersion, 'version' | 'definitionJson' | 'contentHash'>): CommercialCatalog {
    const hash = catalogContentHash(row.definitionJson)
    if (hash !== row.contentHash) {
      throw new Error(`Integridade da versão ${row.version}: hash divergente`)
    }
    const catalog = row.definitionJson as unknown as CommercialCatalog
    if (catalog?.version !== row.version) {
      throw new Error(`Integridade da versão ${row.version}: identificador divergente`)
    }
    const errors = validateCommercialCatalog(catalog)
    if (errors.length) {
      throw new Error(`Integridade da versão ${row.version}: ${errors.join('; ')}`)
    }
    return catalog
  }

  /**
   * Registra uma nova versão como PROPOSAL, com o histórico de preços dos itens
   * e a linha de base dos planos tradicionais (valores atuais de `Plan`).
   */
  async registerProposal(catalog: CommercialCatalog, notes?: string) {
    const errors = validateCommercialCatalog(catalog)
    if (errors.length) throw new ConflictException({ message: 'Catálogo inválido', errors })

    const definitionJson = JSON.parse(canonicalCatalogJson(catalog)) as Prisma.InputJsonValue
    const contentHash = catalogContentHash(catalog)

    return this.prisma.$transaction(async tx => {
      const version = await tx.commercialCatalogVersion.create({
        data: { version: catalog.version, status: 'DRAFT', definitionJson, contentHash, notes: notes ?? null },
      })
      const items: Prisma.CommercialPriceRevisionCreateManyInput[] = [
        { catalogVersionId: version.id, itemKind: 'CORE', itemKey: catalog.core.id, amountCents: catalog.core.priceCents, source: 'CATALOG_VERSION' },
        ...catalog.modules.map(module => ({
          catalogVersionId: version.id,
          itemKind: 'MODULE' as const,
          itemKey: module.id,
          amountCents: module.priceCents,
          source: 'CATALOG_VERSION' as const,
        })),
        ...catalog.addons.map(addon => ({
          catalogVersionId: version.id,
          itemKind: 'ADDON' as const,
          itemKey: addon.id,
          amountCents: addon.priceCents,
          source: 'CATALOG_VERSION' as const,
        })),
      ]
      const plans = await tx.plan.findMany({ select: { name: true, priceCents: true } })
      for (const plan of plans) {
        items.push({ catalogVersionId: version.id, itemKind: 'PLAN', itemKey: plan.name, amountCents: plan.priceCents, source: 'PLAN_BASELINE' })
      }
      await tx.commercialPriceRevision.createMany({ data: items })
      return tx.commercialCatalogVersion.update({ where: { id: version.id }, data: { status: 'PROPOSAL' } })
    })
  }

  /**
   * Publica uma PROPOSAL a partir de `effectiveFrom`, encerrando a vigência da
   * publicação em aberto. Serializado por advisory lock; o índice parcial do
   * banco garante, mesmo sem o lock, uma única publicação em aberto.
   */
  async publish(version: string, effectiveFrom: Date, now = new Date()) {
    if (!(effectiveFrom instanceof Date) || Number.isNaN(effectiveFrom.getTime())) {
      throw new ConflictException('Início de vigência inválido')
    }
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${PUBLISH_LOCK}, 0))`
      const target = await tx.commercialCatalogVersion.findUnique({ where: { version } })
      if (!target) throw new NotFoundException(`Versão ${version} do catálogo não encontrada`)
      if (target.status !== 'PROPOSAL') {
        throw new ConflictException(`Somente propostas podem ser publicadas (versão ${version} está em ${target.status})`)
      }
      this.verify(target)

      const open = await tx.commercialCatalogVersion.findFirst({ where: { status: 'PUBLISHED', effectiveUntil: null } })
      if (open) {
        if (!open.effectiveFrom || effectiveFrom <= open.effectiveFrom) {
          throw new ConflictException('A nova vigência precisa começar depois da versão publicada atual')
        }
        await tx.commercialCatalogVersion.update({ where: { id: open.id }, data: { effectiveUntil: effectiveFrom } })
      }
      return tx.commercialCatalogVersion.update({
        where: { id: target.id },
        data: { status: 'PUBLISHED', effectiveFrom, publishedAt: now },
      })
    })
  }

  /** Retira uma versão. Uma publicação em vigor tem a vigência encerrada em `now`. */
  async retire(version: string, now = new Date()) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${PUBLISH_LOCK}, 0))`
      const target = await tx.commercialCatalogVersion.findUnique({ where: { version } })
      if (!target) throw new NotFoundException(`Versão ${version} do catálogo não encontrada`)
      if (target.status === 'RETIRED') return target
      const closeAt =
        target.status === 'PUBLISHED' && !target.effectiveUntil
          ? new Date(Math.max(now.getTime(), (target.effectiveFrom?.getTime() ?? 0) + 1))
          : undefined
      return tx.commercialCatalogVersion.update({
        where: { id: target.id },
        data: { status: 'RETIRED', retiredAt: now, ...(closeAt ? { effectiveUntil: closeAt } : {}) },
      })
    })
  }

  /** Histórico de preços de um item, do mais antigo ao mais recente. */
  priceHistory(itemKind: 'PLAN' | 'CORE' | 'MODULE' | 'ADDON', itemKey: string) {
    return this.prisma.commercialPriceRevision.findMany({
      where: { itemKind, itemKey },
      orderBy: { recordedAt: 'asc' },
      include: { catalogVersion: { select: { version: true, status: true, effectiveFrom: true } } },
    })
  }
}
