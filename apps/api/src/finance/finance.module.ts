import { CommercialModule } from '../commercial/commercial.module'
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

import { TreasuryController } from './treasury.controller'
import { TreasuryService } from './treasury.service'
import { FinanceController } from './finance.controller'
import { PaymentRefundsService } from './payment-refunds.service'
import { PaymentDisputesService } from './payment-disputes.service'
import { FinanceService } from './finance.service'
import { ManualPaymentsService } from './manual-payments.service'
import { FinancialLedgerController } from './financial-ledger'
import { FinancialReportsController } from './financial-reports'
import { FinancialLedgerMonitorController, FinancialLedgerMonitorScheduler } from './financial-ledger-monitor'
import { FinancialAuthorityModule } from './financial-authority.module'
import {
  DisabledFinancialReportMailer, FINANCIAL_REPORT_MAILER, FinancialReportScheduleController, FinancialReportScheduler, FinancialReportScheduleService,
} from './financial-report-schedule'

@Module({
  imports: [PrismaModule, TimelineModule, AuditModule, OperationalStateModule, NotificationsModule, WhatsAppModule, RiskModule, OnboardingModule, AutomationModule, QueueModule, AnalyticsModule, OutboxModule, FinancialAuthorityModule, CommercialModule],
  controllers: [TreasuryController, FinancialReportScheduleController, FinancialLedgerMonitorController, FinancialReportsController, FinancialLedgerController, FinanceController],
  providers: [TreasuryService, PaymentRefundsService, PaymentDisputesService, FinanceService, FinanceProcessor, ManualPaymentsService, FinancialLedgerMonitorScheduler, FinancialReportScheduleService, FinancialReportScheduler,
    // §32: e-mail externo desligado neste lote — o único adaptador não envia nada nem lê endereços.
    { provide: FINANCIAL_REPORT_MAILER, useClass: DisabledFinancialReportMailer }],
  exports: [PaymentRefundsService, PaymentDisputesService, FinanceService, ManualPaymentsService],
})
export class FinanceModule {}
