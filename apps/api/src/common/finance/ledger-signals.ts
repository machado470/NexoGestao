import { Logger } from '@nestjs/common'

/**
 * §30 — monitoring signals of the receipts ledger (ADR 0005), kept in memory per API replica:
 *
 * - RECORDING_REJECTED: the database refused to record a ledger entry (trigger/guard or uniqueness) — the document
 *   transaction was rolled back, so nothing was half-recorded, but the operation failed and must be investigated.
 * - IMMUTABLE_VIOLATION: something tried to change a ledger entry or a field the ledger recorded (refused by the DB).
 * - PARALLEL_DIVERGENCE: a read of the selected KPI authority differed from the other source for the same scope.
 *
 * Durable state lives elsewhere: the reconciliation job writes audited alerts (AuditEvent) and data-level gaps are
 * always visible in the reconciliation itself. These counters only make failures visible between two job runs.
 */
export type LedgerSignalKind = 'RECORDING_REJECTED' | 'IMMUTABLE_VIOLATION' | 'PARALLEL_DIVERGENCE'
export type LedgerSignal = { kind: LedgerSignalKind; orgId: string | null; at: string }

const PATTERNS: Array<{ kind: LedgerSignalKind; re: RegExp }> = [
  { kind: 'IMMUTABLE_VIOLATION', re: /Entradas do razão de recebimentos não podem ser alteradas|pagamento registrado não podem ser alterados|Estorno registrado não pode ser alterado/ },
  { kind: 'RECORDING_REJECTED', re: /Entrada do razão sem documento de origem verificado|FinancialReceiptEntry/ },
]

/** Classifies an error raised by the ledger triggers/guards (Prisma or driver error text); null for anything else. */
export function classifyLedgerFailure(error: unknown): LedgerSignalKind | null {
  const text = error instanceof Error ? `${error.name} ${error.message}` : typeof error === 'string' ? error : ''
  if (!text) return null
  return PATTERNS.find((p) => p.re.test(text))?.kind ?? null
}

const MAX = 500

export class LedgerSignalRecorder {
  private readonly logger = new Logger('LedgerSignals')
  private readonly events: LedgerSignal[] = []
  private lastLogAt = new Map<string, number>()

  record(kind: LedgerSignalKind, orgId: string | null | undefined, now = new Date()) {
    this.events.push({ kind, orgId: orgId ?? null, at: now.toISOString() })
    if (this.events.length > MAX) this.events.splice(0, this.events.length - MAX)
    // One log line per kind and organization per minute (a divergent dashboard can be read many times).
    const logKey = `${kind}:${orgId ?? '-'}`
    if (now.getTime() - (this.lastLogAt.get(logKey) ?? 0) >= 60_000) {
      this.lastLogAt.set(logKey, now.getTime())
      const line = `ledger_signal kind=${kind} orgId=${orgId ?? '-'}`
      if (kind === 'PARALLEL_DIVERGENCE') this.logger.warn(line)
      else this.logger.error(line)
    }
  }

  /** Signals of one organization (or all, for the operator) since an instant. */
  snapshot(orgId?: string | null, since?: Date) {
    const items = this.events.filter((e) => (orgId === undefined || e.orgId === orgId) && (!since || e.at >= since.toISOString()))
    const byKind: Record<LedgerSignalKind, number> = { RECORDING_REJECTED: 0, IMMUTABLE_VIOLATION: 0, PARALLEL_DIVERGENCE: 0 }
    for (const e of items) byKind[e.kind]++
    return { total: items.length, byKind, lastAt: items.at(-1)?.at ?? null, scope: 'this API instance since its start' as const }
  }

  reset() {
    this.events.length = 0
    this.lastLogAt = new Map()
  }
}

export const ledgerSignals = new LedgerSignalRecorder()
