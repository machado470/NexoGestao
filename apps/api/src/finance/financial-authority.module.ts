import { Module } from '@nestjs/common'
import { PrismaModule } from '../prisma/prisma.module'
import { FinancialLedgerService } from './financial-ledger'
import { FinancialLedgerMonitorService } from './financial-ledger-monitor'
import { FinancialReportsService } from './financial-reports'
import { FinancialDiagnosticsService } from './financial-diagnostics'

/**
 * §32 — read side of the canonical receipts authority (ADR 0005): ledger, monitor, alerts and financial diagnostics.
 * Depends only on Prisma, so operational diagnostics (HealthModule) can use it without importing the whole Finance
 * module (and its integrations).
 */
@Module({
  imports: [PrismaModule],
  providers: [FinancialLedgerService, FinancialLedgerMonitorService, FinancialReportsService, FinancialDiagnosticsService],
  exports: [FinancialLedgerService, FinancialLedgerMonitorService, FinancialReportsService, FinancialDiagnosticsService],
})
export class FinancialAuthorityModule {}
