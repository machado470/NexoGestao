import { Module } from '@nestjs/common'
import { PrismaModule } from '../prisma/prisma.module'
import { TimelineModule } from '../timeline/timeline.module'
import { AuditModule } from '../audit/audit.module'
import { OperationalStateModule } from '../people/operational-state.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { WhatsAppModule } from '../whatsapp/whatsapp.module'
import { RiskModule } from '../risk/risk.module'
import { OnboardingModule } from '../onboarding/onboarding.module'
import { AutomationModule } from '../automation/automation.module'
import { QueueModule } from '../queue/queue.module'
import { FinanceProcessor } from '../queue/processors/finance.processor'
import { AnalyticsModule } from '../analytics/analytics.module'
import { OutboxModule } from '../outbox/outbox.module'

import { FinanceController } from './finance.controller'
import { PaymentRefundsService } from './payment-refunds.service'
import { FinanceService } from './finance.service'
import { ManualPaymentsService } from './manual-payments.service'
import { FinancialLedgerController, FinancialLedgerService } from './financial-ledger'
import { FinancialReportsController, FinancialReportsService } from './financial-reports'
import { FinancialLedgerMonitorController, FinancialLedgerMonitorScheduler, FinancialLedgerMonitorService } from './financial-ledger-monitor'

@Module({
  imports: [PrismaModule, TimelineModule, AuditModule, OperationalStateModule, NotificationsModule, WhatsAppModule, RiskModule, OnboardingModule, AutomationModule, QueueModule, AnalyticsModule, OutboxModule],
  controllers: [FinancialLedgerMonitorController, FinancialReportsController, FinancialLedgerController, FinanceController],
  providers: [PaymentRefundsService, FinanceService, FinanceProcessor, ManualPaymentsService, FinancialLedgerService, FinancialLedgerMonitorService, FinancialLedgerMonitorScheduler, FinancialReportsService],
  exports: [PaymentRefundsService, FinanceService, ManualPaymentsService],
})
export class FinanceModule {}
