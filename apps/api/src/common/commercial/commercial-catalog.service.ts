import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { CommercialCatalogVersion, Prisma } from '@prisma/client'
import { createHash } from 'crypto'
import { AUDIT_ACTIONS } from '../../audit/audit.actions'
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

export const COMMERCIAL_CATALOG_AUDIT_ACTIONS = {
  PUBLISHED: AUDIT_ACTIONS.COMMERCIAL_CATALOG_PUBLISHED,
  RETIRED: AUDIT_ACTIONS.COMMERCIAL_CATALOG_RETIRED,
} as const

/** Quem decidiu e por quê. Gravado em `AuditEvent` na mesma transação da mudança de estado. */
export const COMMERCIAL_DECISION_REASON_MIN_LENGTH = 10
export const COMMERCIAL_DECISION_REASON_MAX_LENGTH = 500

/** Colapsa espaços internos e remove os das pontas. É o valor validado e o valor auditado. */
export function normalizeDecisionReason(value: unknown): unknown {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value
}

export type CommercialCatalogDecision = {
  orgId: string
  actorUserId: string
  actorPersonId?: string | null
  reason: string
}

export type CommercialCatalogWriteOptions = {
  /** Hash do conteúdo revisado. Se divergir do persistido, nada é gravado. */
  expectedContentHash?: string
  decision?: CommercialCatalogDecision
}

export type CommercialCatalogPriceChange = {
  itemKind: 'CORE' | 'MODULE' | 'ADDON'
  itemKey: string
  name: string
  currentCents: number | null
  proposedCents: number | null
}

type VersionRow = Pick<
  CommercialCatalogVersion,
  'version' | 'status' | 'contentHash' | 'definitionJson' | 'effectiveFrom' | 'effectiveUntil' | 'publishedAt' | 'retiredAt' | 'notes' | 'createdAt'
>

function priceItems(catalog: CommercialCatalog): Map<string, Omit<CommercialCatalogPriceChange, 'currentCents' | 'proposedCents'> & { cents: number | null }> {
  const items = new Map<string, Omit<CommercialCatalogPriceChange, 'currentCents' | 'proposedCents'> & { cents: number | null }>()
  items.set(`CORE:${catalog.core.id}`, { itemKind: 'CORE', itemKey: catalog.core.id, name: catalog.core.name, cents: catalog.core.priceCents })
  for (const module of catalog.modules) {
    items.set(`MODULE:${module.id}`, { itemKind: 'MODULE', itemKey: module.id, name: module.name, cents: module.priceCents })
  }
  for (const addon of catalog.addons) {
    items.set(`ADDON:${addon.id}`, { itemKind: 'ADDON', itemKey: addon.id, name: addon.name, cents: addon.priceCents })
  }
  return items
}

/** Itens cujo preço muda (ou que entram/saem) entre o catálogo vigente e o proposto. */
export function diffCatalogPrices(current: CommercialCatalog, proposed: CommercialCatalog): CommercialCatalogPriceChange[] {
  const before = priceItems(current)
  const after = priceItems(proposed)
  const changes: CommercialCatalogPriceChange[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key)
    const b = after.get(key)
    const currentCents = a ? a.cents : null
    const proposedCents = b ? b.cents : null
    if (a && b && currentCents === proposedCents) continue
    const ref = (b ?? a)!
    changes.push({ itemKind: ref.itemKind, itemKey: ref.itemKey, name: ref.name, currentCents, proposedCents })
  }
  return changes
}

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
  async publish(version: string, effectiveFrom: Date, now = new Date(), options: CommercialCatalogWriteOptions = {}) {
    if (!(effectiveFrom instanceof Date) || Number.isNaN(effectiveFrom.getTime())) {
      throw new ConflictException('Início de vigência inválido')
    }
    const decision = this.normalizeDecision(options.decision)
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${PUBLISH_LOCK}, 0))`
      const target = await tx.commercialCatalogVersion.findUnique({ where: { version } })
      if (!target) throw new NotFoundException(`Versão ${version} do catálogo não encontrada`)
      if (target.status !== 'PROPOSAL') {
        throw new ConflictException(`Somente propostas podem ser publicadas (versão ${version} está em ${target.status})`)
      }
      this.assertExpectedHash(target, options.expectedContentHash)
      this.verify(target)

      const open = await tx.commercialCatalogVersion.findFirst({ where: { status: 'PUBLISHED', effectiveUntil: null } })
      if (open) {
        if (!open.effectiveFrom || effectiveFrom <= open.effectiveFrom) {
          throw new ConflictException('A nova vigência precisa começar depois da versão publicada atual')
        }
        await tx.commercialCatalogVersion.update({ where: { id: open.id }, data: { effectiveUntil: effectiveFrom } })
      }
      const published = await tx.commercialCatalogVersion.update({
        where: { id: target.id },
        data: { status: 'PUBLISHED', effectiveFrom, publishedAt: now },
      })
      if (decision) {
        await this.recordDecision(tx, COMMERCIAL_CATALOG_AUDIT_ACTIONS.PUBLISHED, published.id, decision, {
          version,
          contentHash: target.contentHash,
          effectiveFrom: effectiveFrom.toISOString(),
          supersededVersion: open?.version ?? null,
        })
      }
      return published
    })
  }

  /** Retira uma versão. Uma publicação em vigor tem a vigência encerrada em `now`. */
  async retire(version: string, now = new Date(), options: CommercialCatalogWriteOptions = {}) {
    const decision = this.normalizeDecision(options.decision)
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${PUBLISH_LOCK}, 0))`
      const target = await tx.commercialCatalogVersion.findUnique({ where: { version } })
      if (!target) throw new NotFoundException(`Versão ${version} do catálogo não encontrada`)
      this.assertExpectedHash(target, options.expectedContentHash)
      if (target.status === 'RETIRED') return target
      const closeAt =
        target.status === 'PUBLISHED' && !target.effectiveUntil
          ? new Date(Math.max(now.getTime(), (target.effectiveFrom?.getTime() ?? 0) + 1))
          : undefined
      const retired = await tx.commercialCatalogVersion.update({
        where: { id: target.id },
        data: { status: 'RETIRED', retiredAt: now, ...(closeAt ? { effectiveUntil: closeAt } : {}) },
      })
      if (decision) {
        await this.recordDecision(tx, COMMERCIAL_CATALOG_AUDIT_ACTIONS.RETIRED, retired.id, decision, {
          version,
          contentHash: target.contentHash,
          previousStatus: target.status,
          effectiveUntil: closeAt?.toISOString() ?? target.effectiveUntil?.toISOString() ?? null,
        })
      }
      return retired
    })
  }

  /**
   * Visão administrativa (MOD-07a): todas as versões, do mais recente ao mais
   * antigo, com a integridade de cada uma conferida. Somente leitura.
   */
  async listVersions() {
    const rows = await this.prisma.commercialCatalogVersion.findMany({ orderBy: { createdAt: 'desc' } })
    return rows.map(row => this.describe(row))
  }

  /** Uma versão com definição, integridade, histórico de preços e diferenças frente ao catálogo vigente. */
  async getVersionDetail(version: string, now = new Date()) {
    const row = await this.prisma.commercialCatalogVersion.findUnique({
      where: { version },
      include: { priceRevisions: { orderBy: { recordedAt: 'asc' } } },
    })
    if (!row) throw new NotFoundException(`Versão ${version} do catálogo não encontrada`)
    const current = await this.getCurrent(now)
    const summary = this.describe(row)
    let priceChanges: CommercialCatalogPriceChange[] | null = null
    if (summary.integrity.ok) {
      priceChanges = diffCatalogPrices(current.catalog, row.definitionJson as unknown as CommercialCatalog)
    }
    return {
      ...summary,
      definition: row.definitionJson,
      priceRevisions: row.priceRevisions.map(revision => ({
        itemKind: revision.itemKind,
        itemKey: revision.itemKey,
        amountCents: revision.amountCents,
        source: revision.source,
        recordedAt: revision.recordedAt,
      })),
      comparedWith: { version: current.catalog.version, status: current.status, source: current.source },
      priceChanges,
    }
  }

  private describe(row: VersionRow) {
    let integrity: { ok: true } | { ok: false; error: string } = { ok: true }
    try {
      this.verify(row)
    } catch (error) {
      integrity = { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    return {
      version: row.version,
      status: row.status,
      contentHash: row.contentHash,
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil,
      publishedAt: row.publishedAt,
      retiredAt: row.retiredAt,
      notes: row.notes,
      createdAt: row.createdAt,
      integrity,
    }
  }

  /**
   * A justificativa auditada precisa ter conteúdo real. Conferido antes de qualquer escrita,
   * para que nenhum chamador (HTTP ou interno) grave uma decisão vazia ou só com espaços.
   */
  private normalizeDecision(decision?: CommercialCatalogDecision): CommercialCatalogDecision | undefined {
    if (!decision) return undefined
    const normalized = normalizeDecisionReason(decision.reason)
    const reason = typeof normalized === 'string' ? normalized : ''
    if (reason.length < COMMERCIAL_DECISION_REASON_MIN_LENGTH) {
      throw new BadRequestException(`Explique o motivo em pelo menos ${COMMERCIAL_DECISION_REASON_MIN_LENGTH} caracteres.`)
    }
    return { ...decision, reason }
  }

  private assertExpectedHash(target: Pick<CommercialCatalogVersion, 'version' | 'contentHash'>, expected?: string) {
    if (expected !== undefined && expected !== target.contentHash) {
      throw new ConflictException(
        `O conteúdo da versão ${target.version} não é o revisado (hash divergente). Recarregue e revise antes de decidir.`,
      )
    }
  }

  private async recordDecision(
    tx: Prisma.TransactionClient,
    action: string,
    entityId: string,
    decision: CommercialCatalogDecision,
    metadata: Record<string, unknown>,
  ) {
    await tx.auditEvent.create({
      data: {
        orgId: decision.orgId,
        action,
        actorUserId: decision.actorUserId,
        actorPersonId: decision.actorPersonId ?? null,
        entityType: 'CommercialCatalogVersion',
        entityId,
        context: decision.reason,
        metadata: { ...metadata, scope: 'platform' } as Prisma.InputJsonValue,
      },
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
