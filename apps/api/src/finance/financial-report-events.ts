import { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'

/** §32 — Outbox event types consumed internally by the financial reports (never forwarded to tenant webhooks). */
export const FINANCIAL_REPORT_EVENT = 'FINANCIAL_REPORT_DUE'
export const LEDGER_MONITOR_EVENT = 'FINANCIAL_LEDGER_MONITOR_CHANGED'

/** Outbox row for a ledger monitor transition (idempotent per audited transition); aggregated data only. */
export function ledgerMonitorOutboxEvent(orgId: string, auditEventId: string, state: string, previous: string, issues: number): Prisma.OperationalOutboxEventCreateManyInput {
  return {
    orgId, eventType: LEDGER_MONITOR_EVENT, aggregateType: 'FinancialLedgerSetting', aggregateId: orgId, correlationId: randomUUID(),
    idempotencyKey: `ledger-monitor:${auditEventId}`, payload: { kind: 'LEDGER_MONITOR', periodKey: `LEDGER_MONITOR:${auditEventId}`, state, previous, issues },
  }
}
