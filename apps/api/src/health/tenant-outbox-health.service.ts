import { BadRequestException, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { sanitizeOutboxError } from '../outbox/outbox-sanitize'

export const OUTBOX_STATUSES = ['PENDING', 'RETRY', 'PROCESSING', 'PROCESSED', 'FAILED'] as const
export const OUTBOX_FILTERS = [...OUTBOX_STATUSES, 'STALLED', 'DELAYED'] as const
export type OutboxFilter = (typeof OUTBOX_FILTERS)[number]

const PAGE_SIZE = 30
const DAY = 24 * 60 * 60 * 1000

function positiveInteger(value: unknown, fallback: number) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export interface OutboxHealthQuery {
  from?: string
  to?: string
  eventType?: string
  status?: string
  page?: string
}

/**
 * ECOM-21 — saúde da Outbox operacional da EMPRESA (somente leitura).
 * Reutiliza OperationalOutboxEvent e os mesmos limites do worker (OUTBOX_LOCK_TIMEOUT_MS, OUTBOX_MAX_ATTEMPTS).
 * Nunca devolve payload, chave de idempotência, autor ou correlação; mensagens de erro são sanitizadas na leitura.
 * Não reprocessa: novas tentativas continuam exclusivamente com o worker existente.
 */
@Injectable()
export class TenantOutboxHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private thresholds() {
    return {
      lockTimeoutMs: positiveInteger(this.config.get('OUTBOX_LOCK_TIMEOUT_MS'), 60_000),
      delayAlertMs: positiveInteger(this.config.get('OUTBOX_DELAY_ALERT_MS'), 5 * 60_000),
      maxAttempts: positiveInteger(this.config.get('OUTBOX_MAX_ATTEMPTS'), 8),
    }
  }

  async health(orgId: string, query: OutboxHealthQuery, now = new Date()) {
    const to = query.to ? new Date(query.to) : now
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 7 * DAY)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      throw new BadRequestException('Período inválido.')
    }
    if (to.getTime() - from.getTime() > 31 * DAY) throw new BadRequestException('Período máximo de 31 dias.')
    const eventType = query.eventType?.trim() || null
    if (eventType && !/^[A-Z][A-Z0-9_]{0,79}$/.test(eventType)) throw new BadRequestException('Tipo de evento inválido.')
    const status = (query.status?.trim() || null) as OutboxFilter | null
    if (status && !OUTBOX_FILTERS.includes(status)) throw new BadRequestException('Situação inválida.')
    const page = query.page === undefined ? 1 : Number(query.page)
    if (!Number.isSafeInteger(page) || page < 1 || page > 10_000) throw new BadRequestException('Página inválida.')

    const t = this.thresholds()
    const stalledBefore = new Date(now.getTime() - t.lockTimeoutMs)
    const delayedBefore = new Date(now.getTime() - t.delayAlertMs)
    const base: Prisma.OperationalOutboxEventWhereInput = {
      orgId,
      createdAt: { gte: from, lt: to },
      ...(eventType ? { eventType } : {}),
    }
    const stalledWhere: Prisma.OperationalOutboxEventWhereInput = { status: 'PROCESSING', lockedAt: { lt: stalledBefore } }
    const delayedWhere: Prisma.OperationalOutboxEventWhereInput = { status: { in: ['PENDING', 'RETRY'] }, availableAt: { lt: delayedBefore } }
    const listWhere: Prisma.OperationalOutboxEventWhereInput = {
      ...base,
      ...(status === 'STALLED' ? stalledWhere : status === 'DELAYED' ? delayedWhere : status ? { status } : {}),
    }
    const [byStatus, byType, stalled, delayed, retried, oldestPending, lastProcessed, total, items] = await Promise.all([
      this.prisma.operationalOutboxEvent.groupBy({ by: ['status'], where: base, _count: { _all: true }, _max: { attempts: true } }),
      this.prisma.operationalOutboxEvent.groupBy({
        by: ['eventType', 'status'], where: { orgId, createdAt: { gte: from, lt: to } }, _count: { _all: true },
      }),
      this.prisma.operationalOutboxEvent.count({ where: { ...base, ...stalledWhere } }),
      this.prisma.operationalOutboxEvent.count({ where: { ...base, ...delayedWhere } }),
      this.prisma.operationalOutboxEvent.count({ where: { ...base, attempts: { gt: 0 } } }),
      this.prisma.operationalOutboxEvent.findFirst({
        where: { ...base, status: { in: ['PENDING', 'RETRY'] } }, orderBy: { availableAt: 'asc' }, select: { availableAt: true },
      }),
      // Last successful processing of the organization (not limited by filters).
      this.prisma.operationalOutboxEvent.findFirst({
        where: { orgId, status: 'PROCESSED', processedAt: { not: null } }, orderBy: { processedAt: 'desc' },
        select: { processedAt: true, eventType: true },
      }),
      this.prisma.operationalOutboxEvent.count({ where: listWhere }),
      this.prisma.operationalOutboxEvent.findMany({
        where: listWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        // Explicit allow-list: payload, idempotencyKey, actorId, correlation and lock owner are never read.
        select: {
          id: true, eventType: true, aggregateType: true, status: true, attempts: true,
          createdAt: true, availableAt: true, lockedAt: true, processedAt: true, lastError: true,
        },
      }),
    ])
    const totals = Object.fromEntries(OUTBOX_STATUSES.map((s) => [s, 0])) as Record<(typeof OUTBOX_STATUSES)[number], number>
    let maxAttempts = 0
    for (const row of byStatus) {
      if ((OUTBOX_STATUSES as readonly string[]).includes(row.status)) totals[row.status as keyof typeof totals] = row._count._all
      maxAttempts = Math.max(maxAttempts, row._max.attempts ?? 0)
    }
    const types = new Map<string, { eventType: string; total: number; failed: number; pending: number; processed: number }>()
    for (const row of byType) {
      const entry = types.get(row.eventType) ?? { eventType: row.eventType, total: 0, failed: 0, pending: 0, processed: 0 }
      entry.total += row._count._all
      if (row.status === 'FAILED') entry.failed += row._count._all
      if (row.status === 'PENDING' || row.status === 'RETRY' || row.status === 'PROCESSING') entry.pending += row._count._all
      if (row.status === 'PROCESSED') entry.processed += row._count._all
      types.set(row.eventType, entry)
    }
    return {
      generatedAt: now.toISOString(),
      period: { from: from.toISOString(), to: to.toISOString() },
      filters: { eventType, status },
      thresholds: t,
      totals,
      stalled,
      delayed,
      retried,
      maxAttempts,
      oldestPendingAvailableAt: oldestPending?.availableAt.toISOString() ?? null,
      maxDelayMs: oldestPending ? Math.max(0, now.getTime() - oldestPending.availableAt.getTime()) : null,
      lastProcessed: lastProcessed?.processedAt
        ? { at: lastProcessed.processedAt.toISOString(), eventType: lastProcessed.eventType }
        : null,
      byType: [...types.values()].sort((a, b) => b.total - a.total || a.eventType.localeCompare(b.eventType)),
      events: {
        page,
        pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
        total,
        items: items.map(({ lastError, ...item }) => ({
          ...item,
          condition:
            item.status === 'PROCESSING' && item.lockedAt && item.lockedAt < stalledBefore
              ? ('STALLED' as const)
              : (item.status === 'PENDING' || item.status === 'RETRY') && item.availableAt < delayedBefore
                ? ('DELAYED' as const)
                : null,
          error: lastError ? sanitizeOutboxError(lastError) : null,
        })),
      },
      readOnly: true as const,
      reprocessing: 'Novas tentativas são feitas automaticamente pelo processador existente; este painel não reenvia eventos.',
    }
  }
}
