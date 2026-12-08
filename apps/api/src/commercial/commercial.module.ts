import { Module } from '@nestjs/common'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'
import { AdminCommercialCatalogController } from './admin-commercial-catalog.controller'
import { CommercialController, AdminCommercialController } from './commercial.controller'

@Module({
  controllers: [CommercialController, AdminCommercialController, AdminCommercialCatalogController],
  providers: [CommercialCatalogService, ActiveUserGuard],
})
export class CommercialModule {}
