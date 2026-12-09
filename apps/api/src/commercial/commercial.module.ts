import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { CommercialEntitlementsService } from '../common/commercial/commercial-entitlements.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'
import { AdminCommercialCatalogController } from './admin-commercial-catalog.controller'
import { CommercialController, AdminCommercialController } from './commercial.controller'

@Module({
  imports: [DiscoveryModule],
  controllers: [CommercialController, AdminCommercialController, AdminCommercialCatalogController],
  providers: [CommercialCatalogService, CommercialEntitlementsService, ActiveUserGuard],
  // Lote J (I-1): a guarda comercial global (`AppModule`) resolve direitos por este serviço.
  exports: [CommercialEntitlementsService],
})
export class CommercialModule {}
