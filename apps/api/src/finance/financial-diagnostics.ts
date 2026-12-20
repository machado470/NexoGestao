import { Injectable, Logger } from '@nestjs/common'
import { FinancialLedgerMonitorService } from './financial-ledger-monitor'
import { FinancialReportsService } from './financial-reports'

export type FinancialFindingCode =
  | 'LEDGER_RECORDING_DISABLED'
  | 'LEDGER_RECONCILIATION_DIVERGED'
  | 'LEDGER_RUNTIME_FAILURES'
  | 'SETTLEMENTS_OVERDUE'
  | 'POS_REFUNDS_PENDING'
  | 'FINANCIAL_DIAGNOSTICS_UNAVAILABLE'

export type FinancialFinding = {
  code: FinancialFindingCode
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  title: string
  description: string
  entityType: 'FinancialLedgerSetting' | 'FinancialReceiptEntry' | 'PosRefund'
  entityId: string
  count: number
  suggestedAction: string
  metadata: Record<string, unknown>
}

export type FinancialDiagnostics = {
  orgId: string
  generatedAt: string
  kpiSource: 'LEGACY' | 'LEDGER' | null
  ledgerState: 'OK' | 'DIVERGED' | 'RECORDING_DISABLED' | null
  findings: FinancialFinding[]
}

const SEVERITY_ORDER = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const

/**
 * §32 (AUD-33) — financial diagnostics read from the canonical receipts authority (ADR 0005): ledger recording,
 * reconciliation of documents × ledger (totals, method, currency, document checks), runtime recording failures,
 * receipts awaiting settlement and POS refunds awaiting confirmation (the organization's own alert limits).
 *
 * Read-only: nothing is corrected, switched or written. Amounts are grouped per currency and never summed across
 * currencies. A short per-organization cache bounds the cost of the reconciliation when the operational signals
 * are polled; `fresh` bypasses it (scheduled reports).
 */
@Injectable()
export class FinancialDiagnosticsService {
  private readonly logger = new Logger('FinancialDiagnostics')
  private readonly cache = new Map<string, { at: number; value: FinancialDiagnostics }>()
  ttlMs = 60_000

  constructor(
    private readonly monitor: FinancialLedgerMonitorService,
    private readonly reports: FinancialReportsService,
  ) {}

  async run(orgId: string, options: { now?: Date; fresh?: boolean } = {}): Promise<FinancialDiagnostics> {
    const now = options.now ?? new Date()
    const hit = this.cache.get(orgId)
    if (!options.fresh && !options.now && hit && Date.now() - hit.at < this.ttlMs) return hit.value
    let value: FinancialDiagnostics
    try {
      value = await this.compute(orgId, now)
    } catch (error) {
      this.logger.error(`financial_diagnostics_failed orgId=${orgId} error=${error instanceof Error ? error.name : 'unknown'}`)
      value = {
        orgId, generatedAt: now.toISOString(), kpiSource: null, ledgerState: null,
        findings: [{
          code: 'FINANCIAL_DIAGNOSTICS_UNAVAILABLE', severity: 'WARNING', title: 'Diagnóstico financeiro indisponível',
          description: 'Não foi possível verificar o razão e a conciliação agora.', entityType: 'FinancialLedgerSetting', entityId: orgId, count: 1,
          suggestedAction: 'Abra Razão e conciliação e verifique o monitoramento; tente novamente em alguns minutos.', metadata: {},
        }],
      }
    }
    if (!options.now) {
      if (this.cache.size > 5000) this.cache.clear()
      this.cache.set(orgId, { at: Date.now(), value })
    }
    return value
  }

  private async compute(orgId: string, now: Date): Promise<FinancialDiagnostics> {
    const [status, alerts] = await Promise.all([this.monitor.status(orgId), this.reports.alerts(orgId, now)])
    const findings: FinancialFinding[] = []
    const onLedger = status.kpiSource === 'LEDGER'
    if (status.state === 'RECORDING_DISABLED') {
      findings.push({
        code: 'LEDGER_RECORDING_DISABLED', severity: 'CRITICAL', title: 'Gravação do razão desativada',
        description: 'Gatilhos de gravação ou guarda do razão de recebimentos estão ausentes ou desativados: novos documentos não entram no razão.',
        entityType: 'FinancialLedgerSetting', entityId: orgId, count: status.recording.missing.length + status.recording.disabled.length,
        suggestedAction: onLedger
          ? 'Volte a fonte dos KPIs para os documentos e rode o script de reativação do razão; nada é apagado.'
          : 'Rode o script de reativação do razão (backfill idempotente) antes de usar o razão como fonte.',
        metadata: { kpiSource: status.kpiSource, missing: status.recording.missing, disabled: status.recording.disabled },
      })
    }
    if (status.reconciliation.status === 'DIVERGED') {
      findings.push({
        code: 'LEDGER_RECONCILIATION_DIVERGED', severity: onLedger ? 'CRITICAL' : 'WARNING', title: 'Documentos e razão divergem',
        description: onLedger
          ? 'Os indicadores leem o razão, mas ele não confere com os documentos.'
          : 'O razão não confere com os documentos; a troca da fonte dos indicadores fica bloqueada.',
        entityType: 'FinancialLedgerSetting', entityId: orgId, count: status.reconciliation.issues.length,
        suggestedAction: onLedger
          ? 'Revise as diferenças em Razão e conciliação; se não forem explicadas, volte a fonte dos KPIs para os documentos.'
          : 'Revise as diferenças em Razão e conciliação antes de trocar a fonte dos KPIs.',
        metadata: { kpiSource: status.kpiSource, issues: status.reconciliation.issues },
      })
    }
    const failures = status.signals.byKind.RECORDING_REJECTED + status.signals.byKind.IMMUTABLE_VIOLATION
    if (failures > 0) {
      findings.push({
        code: 'LEDGER_RUNTIME_FAILURES', severity: 'WARNING', title: 'Falhas de gravação no razão',
        description: 'Operações recusadas pelo banco ao gravar o razão ou tentativas de alterar registros imutáveis (desde o último início desta instância da API).',
        entityType: 'FinancialLedgerSetting', entityId: orgId, count: failures,
        suggestedAction: 'Verifique as operações recusadas nos logs (ledger_signal) e a origem das tentativas de alteração.',
        metadata: { byKind: status.signals.byKind, lastAt: status.signals.lastAt, scope: status.signals.scope },
      })
    }
    const ageDays = (iso: string | null) => (iso ? Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000)) : 0)
    const single = (rows: Array<{ amountCents: number }>) => (rows.length === 1 ? rows[0].amountCents : undefined)
    const s = alerts.overdueSettlements
    if (s.count > 0) {
      findings.push({
        code: 'SETTLEMENTS_OVERDUE', severity: 'WARNING', title: 'Recebimentos sem liquidação',
        description: `Pix, cartão ou transferência sem liquidação registrada há mais de ${alerts.settings.settlementOverdueDays} dia(s).`,
        entityType: 'FinancialReceiptEntry', entityId: s.items[0]?.entryId ?? orgId, count: s.count,
        suggestedAction: 'Confira o extrato do banco ou da operadora e registre a liquidação (data e taxa) em Razão e conciliação.',
        metadata: { byCurrency: s.byCurrency, oldestAt: s.oldestAt, thresholdDays: alerts.settings.settlementOverdueDays, daysOverdue: ageDays(s.oldestAt), amountCents: single(s.byCurrency) },
      })
    }
    const r = alerts.pendingRefunds
    if (r.count > 0) {
      findings.push({
        code: 'POS_REFUNDS_PENDING', severity: 'WARNING', title: 'Reembolsos do PDV pendentes',
        description: `Reembolsos por Pix, cartão ou transferência aguardando confirmação há mais de ${alerts.settings.pendingRefundDays} dia(s); só entram nos recebimentos quando confirmados.`,
        entityType: 'PosRefund', entityId: r.items[0]?.refundId ?? orgId, count: r.count,
        suggestedAction: 'Confirme ou cancele os reembolsos pendentes no PDV depois de conferir o extrato.',
        metadata: { byCurrency: r.byCurrency, oldestAt: r.oldestAt, thresholdDays: alerts.settings.pendingRefundDays, daysOverdue: ageDays(r.oldestAt), amountCents: single(r.byCurrency) },
      })
    }
    findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    return { orgId, generatedAt: now.toISOString(), kpiSource: status.kpiSource, ledgerState: status.state, findings }
  }
}
