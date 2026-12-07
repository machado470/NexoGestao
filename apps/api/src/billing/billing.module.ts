import { Module } from '@nestjs/common'
import { PrismaModule } from '../prisma/prisma.module'
import { BillingService } from './billing.service'
import { BillingController } from './billing.controller'
import { ConfigModule } from '@nestjs/config'
import { QuotasModule } from '../quotas/quotas.module'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'

@Module({
  imports: [
    PrismaModule,
    ConfigModule,
    QuotasModule
  ],
  providers: [BillingService, CommercialCatalogService, ActiveUserGuard],
  controllers: [BillingController],
  exports: [BillingService, CommercialCatalogService]
})
export class BillingModule {}
