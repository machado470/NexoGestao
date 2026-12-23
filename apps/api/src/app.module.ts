import { CommerceModule } from './commerce/commerce.module'
import { OrganizationMembersModule } from './organization-members/organization-members.module'
import { Module, MiddlewareConsumer, NestModule, CanActivate } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { ScheduleModule } from '@nestjs/schedule'
import { ClsModule } from 'nestjs-cls'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { CustomerMergeShapeInterceptor } from './common/http/customer-merge-shape.interceptor'
import { ThrottlerModule } from '@nestjs/throttler'
import { NexoThrottlerGuard, THROTTLERS } from './common/throttling/throttling'
import { NexoThrottlerStorage } from './common/throttling/redis-throttler.storage'
import { NexoThrottlerStorageModule } from './common/throttling/throttler-storage.module'
import { TENANT_ACCESS_INTERCEPTOR_PROVIDER } from './common/guards/tenant-access.guard'

import { CoreModule } from './core/core.module'
import { OrgContextInterceptor } from './auth/org-context.interceptor'
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware'
import { InternalAuthModule } from './common/internal-auth/internal-auth.module'
import { InternalAuthMiddleware } from './common/internal-auth/internal-auth.middleware'
import { PrismaModule } from './prisma/prisma.module'
import { HealthModule } from './health/health.module'
import { MetricsService } from './common/metrics/metrics.service'

import { BootstrapModule } from './bootstrap/bootstrap.module'
import { AuthModule } from './auth/auth.module'
import { MeModule } from './me/me.module'
import { OnboardingModule } from './onboarding/onboarding.module'

import { PeopleModule } from './people/people.module'
import { TracksModule } from './tracks/tracks.module'
import { TrackItemsModule } from './track-items/track-items.module'
import { AssignmentsModule } from './assignments/assignments.module'
import { AssessmentsModule } from './assessments/assessments.module'
import { RiskModule } from './risk/risk.module'
import { AuditModule } from './audit/audit.module'

import { CustomersModule } from './customers/customers.module'
import { AppointmentsModule } from './appointments/appointments.module'
import { ServiceOrdersModule } from './service-orders/service-orders.module'
import { ExecutionModule } from './execution/execution.module'
import { FinanceModule } from './finance/finance.module'
import { WhatsAppModule } from './whatsapp/whatsapp.module'
import { InvitesModule } from './invites/invites.module'
import { AutomationModule } from './automation/automation.module'
import { NotificationsModule } from './notifications/notifications.module'
import { SubscriptionsModule } from './subscriptions/subscriptions.module'
import { QueueModule } from './queue/queue.module'
import { QueueBoardModule } from './queue/queue-board.module'
// Módulos adicionados — estavam implementados mas não registrados no AppModule
import { TimelineModule } from './timeline/timeline.module'
import { GovernanceModule } from './governance/governance.module'
import { ExpensesModule } from './expenses/expenses.module'
import { InvoicesModule } from './invoices/invoices.module'
import { DashboardModule } from './dashboard/dashboard.module'
import { LumaModule } from './luma/luma.module'
import { ReportsModule } from './reports/reports.module'
import { PlansModule } from './plans/plans.module'
import { EmailModule } from './email/email.module'
import { PaymentsModule } from './payments/payments.module'
import { BillingModule } from './billing/billing.module'
import { DemoModule } from './demo/demo.module'
import { OperationalActionsModule } from './operational-actions/operational-actions.module'
import { AnalyticsModule } from './analytics/analytics.module'
import { CorrectiveActionsModule } from './corrective-actions/corrective-actions.module'
import { AdminModule } from './admin/admin.module'
import { PendingModule } from './pending/pending.module'
import { ExceptionsModule } from './exceptions/exceptions.module'
import { LaunchesModule } from './launches/launches.module'
import { ReferralsModule } from './referrals/referrals.module'
import { OrganizationSettingsModule } from './organization-settings/organization-settings.module'
import { WebhookModule } from './webhooks/webhook.module'
import { SentryModule } from './common/sentry/sentry.module'
import { CommercialModule } from './commercial/commercial.module'
import {
  COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER,
  CommercialModuleInterceptor,
} from './common/commercial/commercial-module.interceptor'
import { OutboxModule } from './outbox/outbox.module'

const IS_DEVELOPMENT = (process.env.NODE_ENV ?? '').toLowerCase() === 'development'
const IS_TEST = (process.env.NODE_ENV ?? '').toLowerCase() === 'test'
const ENABLE_BULL_BOARD = process.env.ENABLE_BULL_BOARD === 'true'

function getEnvFilePath(): string[] {
  if (IS_TEST) {
    return ['../../.env.test', '.env.test', '../../.env', '../../.env.docker', '.env', '.env.docker']
  }

  return ['../../.env', '../../.env.local', '../../.env.docker', '.env', '.env.local', '.env.docker']
}

class AllowAllThrottlerGuard implements CanActivate {
  canActivate() {
    return true
  }
}

@Module({
  imports: [
    CoreModule,
    OrganizationMembersModule,

    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: getEnvFilePath(),
    }),

    // THROTTLE_STORAGE=redis shares counters across replicas; default keeps per-process counters.
    ThrottlerModule.forRootAsync({
      imports: [NexoThrottlerStorageModule],
      inject: [NexoThrottlerStorage],
      useFactory: (storage: NexoThrottlerStorage) => ({ throttlers: THROTTLERS, storage }),
    }),

    ScheduleModule.forRoot(),

    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        // F2 · Lote 12.1: navegador de quem entra, para identificar o aparelho na lista de sessões. O BFF repassa o
        // do navegador em `x-client-user-agent`; chamadas diretas usam o próprio `user-agent`.
        setup: (cls, req: any) => {
          const ua = req?.headers?.['x-client-user-agent'] ?? req?.headers?.['user-agent']
          if (typeof ua === 'string') cls.set('clientUserAgent', ua.slice(0, 300))
        },
      },
    }),

    PrismaModule,
    HealthModule,
    QueueModule,
    // C7.2d: BFF → API HMAC, observe-only (off by default).
    InternalAuthModule,
    ...(ENABLE_BULL_BOARD ? [QueueBoardModule] : []),
    SentryModule,
    AnalyticsModule,
    EmailModule,
    WebhookModule,
    CommercialModule,
    OutboxModule,

    BootstrapModule,
    AuthModule,
    MeModule,
    OnboardingModule,

    PeopleModule,
    TracksModule,
    TrackItemsModule,
    AssignmentsModule,
    AssessmentsModule,
    RiskModule,
    AuditModule,
    TimelineModule,
    CorrectiveActionsModule,
    ExceptionsModule,
    PendingModule,

    CustomersModule,
    AppointmentsModule,
    ServiceOrdersModule,
    ExecutionModule,
    FinanceModule,
    PaymentsModule,
    CommerceModule,
    ExpensesModule,
    InvoicesModule,
    BillingModule,
    DemoModule,
    OperationalActionsModule,
    WhatsAppModule,
    InvitesModule,
    AutomationModule,
    NotificationsModule,
    SubscriptionsModule,
    PlansModule,
    GovernanceModule,
    DashboardModule,
    LumaModule,
    ReportsModule,
    AdminModule,
    OrganizationSettingsModule,
    LaunchesModule,
    ReferralsModule,
  ],
  providers: [
    MetricsService,
    {
      provide: APP_INTERCEPTOR,
      useClass: OrgContextInterceptor,
    },
    // F2 · Lote 13: campos de unificação nulos fora da resposta (Web publicada valida o cliente com esquema estrito).
    { provide: APP_INTERCEPTOR, useClass: CustomerMergeShapeInterceptor },
    {
      provide: APP_GUARD,
      useClass: IS_DEVELOPMENT ? AllowAllThrottlerGuard : NexoThrottlerGuard,
    },
    // Runs after every guard (incl. controller-level JwtAuthGuard), so request.user is set.
    TENANT_ACCESS_INTERCEPTOR_PROVIDER,
    // Lote J (I-1): guarda comercial registrada DEPOIS do acesso do tenant e de todo o RBAC, com o
    // estágio `off` (constante `COMMERCIAL_ENFORCEMENT_STAGE`): segue direto, sem consulta nem recusa.
    // Rollback: remover estas duas linhas. O registrador vem do `CommercialModule` (Lote K: um só,
    // compartilhado com os pontos assíncronos).
    CommercialModuleInterceptor,
    COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware, InternalAuthMiddleware).forRoutes('*')
  }
}
