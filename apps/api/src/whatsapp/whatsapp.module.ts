import { CommercialModule } from '../commercial/commercial.module'
import { Module } from '@nestjs/common'
import { PrismaModule } from '../prisma/prisma.module'
import { WhatsAppService } from './whatsapp.service'
import { WhatsAppConversationReadService } from './whatsapp-conversation-read.service'
import { WhatsAppWebhookService } from './whatsapp-webhook.service'
import { WhatsAppDispatcherJob } from './whatsapp.dispatcher.job'
import { WhatsAppTestController } from './whatsapp.test.controller'
import { WhatsAppController } from './whatsapp.controller'
import { QueueModule } from '../queue/queue.module'
import { WhatsAppProcessor } from '../queue/processors/whatsapp.processor'
import { WhatsAppDlqProcessor } from '../queue/processors/whatsapp-dlq.processor'
import { TimelineModule } from '../timeline/timeline.module'
import { QuotasModule } from '../quotas/quotas.module'
import { WhatsAppTemplateService } from './whatsapp-template.service'
import { WhatsAppContextService } from './whatsapp-context.service'
import { WhatsAppAutomationService } from './whatsapp-automation.service'
import { WhatsAppIntelligenceService } from './whatsapp-intelligence.service'
import { WhatsAppExecutionService } from './whatsapp-execution.service'
import { IdempotencyCacheService } from '../common/idempotency/idempotency-cache.service'
import { IdempotencyInterceptor } from '../common/idempotency/idempotency.interceptor'
import { WhatsAppMetricsModule } from '../common/metrics/whatsapp-metrics.module'
import { areTestEndpointsEnabled } from '../common/config/test-endpoints'

/** Test controllers are opt-in (ENABLE_TEST_ENDPOINTS) and never registered in production. */
export function whatsAppTestControllers(env: NodeJS.ProcessEnv = process.env) {
  return areTestEndpointsEnabled(env) ? [WhatsAppTestController] : []
}

const testControllers = whatsAppTestControllers()

@Module({
  // CommercialModule: porta comercial do envio (Lote K, I-2).
  imports: [PrismaModule, QueueModule, TimelineModule, QuotasModule, WhatsAppMetricsModule, CommercialModule],
  controllers: [...testControllers, WhatsAppController],
  providers: [
    WhatsAppService,
    WhatsAppConversationReadService,
    WhatsAppWebhookService,
    WhatsAppTemplateService,
    WhatsAppContextService,
    WhatsAppAutomationService,
    WhatsAppIntelligenceService,
    WhatsAppExecutionService,
    WhatsAppDispatcherJob,
    WhatsAppProcessor,
    WhatsAppDlqProcessor,
    IdempotencyCacheService,
    IdempotencyInterceptor,
  ],
  exports: [WhatsAppService, WhatsAppTemplateService, WhatsAppContextService, WhatsAppAutomationService, WhatsAppIntelligenceService, WhatsAppExecutionService],
})
export class WhatsAppModule {}
