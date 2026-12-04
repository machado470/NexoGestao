import { Controller, Get, Injectable, Logger, Post, UseGuards } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { ledgerMonitorOutboxEvent } from './financial-report-events'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { kpiSource } from '../common/finance/receipt-ledger'
import { ledgerSignals } from '../common/finance/ledger-signals'
import { FinancialLedgerService } from './financial-ledger'

/**
 * §30 — monitoring of the receipts ledger (ADR 0005):
 *
 * 1. Recording health: the triggers that record entries and protect documents/entries must exist and be enabled. A
 *    rollback (docs/audits/2026/evidencias-auditoria-financeira/rollback-razao.sql) removes them on purpose; the monitor
 *    then reports RECORDING_DISABLED until the re-activation script runs.
 * 2. Reconciliation: documents × ledger for the whole history (totals, method, currency and per-document checks).
 * 3. Runtime failures: errors raised by the ledger triggers and parallel-read divergences (ledger-signals, per replica).
 *
 * A scheduled job checks every organization and writes an audited alert only when the state CHANGES
 * (LEDGER_MONITOR_ALERT / LEDGER_MONITOR_RESOLVED). Nothing is switched automatically: the KPI source stays where the
 * ADMIN put it, and historical entries are never modified or deleted.
 */
export const LEDGER_TRIGGERS = [
  { name: 'Payment_ledger_record', table: 'Payment', role: 'RECORD' },
  { name: 'PaymentRefund_ledger_record', table: 'PaymentRefund', role: 'RECORD' },
  { name: 'PosPayment_ledger_record', table: 'PosPayment', role: 'RECORD' },
  { name: 'PosRefund_ledger_record', table: 'PosRefund', role: 'RECORD' },
  { name: 'Payment_ledger_fields_guard', table: 'Payment', role: 'GUARD' },
  { name: 'PaymentRefund_ledger_fields_guard', table: 'PaymentRefund', role: 'GUARD' },
  { name: 'FinancialReceiptEntry_guard', table: 'FinancialReceiptEntry', role: 'GUARD' },
  { name: 'ReceiptSettlement_guard', table: 'ReceiptSettlement', role: 'GUARD' },
] as const

export type LedgerMonitorState = 'OK' | 'DIVERGED' | 'RECORDING_DISABLED'
const ALERT = 'LEDGER_MONITOR_ALERT'
const RESOLVED = 'LEDGER_MONITOR_RESOLVED'

@Injectable()
export class FinancialLedgerMonitorService {
  private readonly logger = new Logger('LedgerMonitor')

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: FinancialLedgerService,
  ) {}

  /** Database-wide: every ledger trigger present and enabled (tgenabled 'D' = disabled). */
  async recording() {
    const names = LEDGER_TRIGGERS.map((t) => t.name)
    const rows = await this.prisma.$queryRaw<Array<{ name: string; enabled: boolean }>>(Prisma.sql`
      SELECT t.tgname AS name, t.tgenabled <> 'D' AS enabled
      FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname = ANY(${names}::text[])`)
    const found = new Map(rows.map((r) => [r.name, r.enabled]))
    const missing = names.filter((n) => !found.has(n))
    const disabled = names.filter((n) => found.get(n) === false)
    return { active: missing.length === 0 && disabled.length === 0, missing, disabled, checked: names.length }
  }

  async status(orgId: string) {
    const [recording, report, source, last] = await Promise.all([
      this.recording(),
      this.ledger.reconcile(orgId),
      kpiSource(this.prisma, orgId),
      this.lastAlert(orgId),
    ])
    const issues = [
      ...report.checks.filter((c) => c.count > 0).map((c) => ({ check: c.check, count: c.count })),
      ...report.byMethod.filter((m) => !m.matches).map((m) => ({ check: `METHOD_${m.origin}_${m.method}`, count: 1 })),
      ...report.byCurrencyCompare.filter((c) => !c.matches).map((c) => ({ check: `CURRENCY_${c.currency}`, count: 1 })),
      ...(['CHARGES', 'POS'] as const).filter((o) => !report.totals[o].matches).map((o) => ({ check: `TOTALS_${o}`, count: 1 })),
    ]
    const state: LedgerMonitorState = !recording.active ? 'RECORDING_DISABLED' : report.status === 'DIVERGED' ? 'DIVERGED' : 'OK'
    return {
      state,
      checkedAt: new Date().toISOString(),
      kpiSource: source,
      recording,
      reconciliation: { status: report.status, issues },
      signals: ledgerSignals.snapshot(orgId),
      lastAlert: last ? { action: last.action, state: (last.metadata as any)?.state ?? null, at: last.createdAt.toISOString() } : null,
      policy:
        'Divergência ou gravação desativada não trocam a fonte dos KPIs sozinhas: o ADMIN decide (voltar para os documentos é imediato). Entradas históricas nunca são alteradas ou apagadas.',
    }
  }

  private lastAlert(orgId: string) {
    return this.prisma.auditEvent.findFirst({
      where: { orgId, action: { in: [ALERT, RESOLVED] } },
      orderBy: { createdAt: 'desc' },
      select: { action: true, metadata: true, createdAt: true },
    })
  }

  /** Checks one organization and audits a state change (alert raised or resolved). Returns the status. */
  async check(orgId: string, actorUserId: string | null = null) {
    const status = await this.status(orgId)
    const previous = status.lastAlert?.action === ALERT ? (status.lastAlert.state as LedgerMonitorState | null) ?? 'DIVERGED' : 'OK'
    if (status.state !== previous) {
      const action = status.state === 'OK' ? RESOLVED : ALERT
      await this.prisma.$transaction(async (tx) => {
        const audit = await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action, entityType: 'FinancialLedgerSetting', entityId: orgId,
            context: `${previous} → ${status.state}`,
            metadata: JSON.parse(JSON.stringify({ state: status.state, previous, kpiSource: status.kpiSource, recording: status.recording, issues: status.reconciliation.issues })),
          },
          select: { id: true },
        })
        // §32: immediate in-app alert through the Outbox, only when someone opted in (same transaction as the audit).
        const optedIn = await tx.financialReportRecipient.count({ where: { orgId, immediateAlerts: true } })
        if (optedIn) {
          await tx.operationalOutboxEvent.createMany({
            data: [ledgerMonitorOutboxEvent(orgId, audit.id, status.state, previous, status.reconciliation.issues.length)],
            skipDuplicates: true,
          })
        }
      })
      const line = `ledger_monitor orgId=${orgId} state=${status.state} previous=${previous} kpiSource=${status.kpiSource} issues=${status.reconciliation.issues.length}`
      if (status.state === 'OK') this.logger.log(line)
      else this.logger.error(line)
      const fresh = await this.lastAlert(orgId)
      return { ...status, changed: true, lastAlert: fresh ? { action: fresh.action, state: (fresh.metadata as any)?.state ?? null, at: fresh.createdAt.toISOString() } : null }
    }
    return { ...status, changed: false }
  }

  /** Every organization, a few at a time; one failure never stops the others. */
  async checkAll() {
    const orgs = await this.prisma.organization.findMany({ select: { id: true }, orderBy: { id: 'asc' } })
    const result = { checked: 0, alerts: 0, failures: 0 }
    for (let i = 0; i < orgs.length; i += 5) {
      await Promise.all(orgs.slice(i, i + 5).map(async ({ id }) => {
        try {
          const s = await this.check(id)
          result.checked++
          if (s.state !== 'OK') result.alerts++
        } catch (error) {
          result.failures++
          this.logger.error(`ledger_monitor_failed orgId=${id} error=${error instanceof Error ? error.name : 'unknown'}`)
        }
      }))
    }
    return result
  }
}

function envBool(name: string, fallback = false): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase()
  if (!raw) return fallback
  if (['1', 'true', 'yes', 'y', 'on'].includes(raw)) return true
  if (['0', 'false', 'no', 'n', 'off'].includes(raw)) return false
  return fallback
}

@Injectable()
export class FinancialLedgerMonitorScheduler {
  private running = false
  constructor(private readonly monitor: FinancialLedgerMonitorService) {}

  @Cron('*/30 * * * *')
  async tick() {
    if (envBool('DISABLE_LEDGER_MONITOR_SCHEDULE', false) || this.running) return
    this.running = true
    try {
      await this.monitor.checkAll()
    } finally {
      this.running = false
    }
  }
}

@Controller('finance/ledger/monitor')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
export class FinancialLedgerMonitorController {
  constructor(private readonly monitor: FinancialLedgerMonitorService) {}
  @Get() status(@Org() org: string) {
    return this.monitor.status(org)
  }
  /** Runs the check now for the authenticated company (audits only a state change). */
  @Post('check') @Roles('ADMIN') check(@Org() org: string, @User() user: any) {
    const actor = user?.userId ?? user?.sub
    return this.monitor.check(org, actor ? String(actor) : null)
  }
}
