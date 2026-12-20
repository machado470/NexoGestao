import { Logger, Module, OnModuleInit } from '@nestjs/common'
import { COMMERCIAL_STAGE_RESOLUTION, type EffectiveCommercialStage } from '../common/commercial/commercial-entitlements'
import { DiscoveryModule } from '@nestjs/core'
import { CommercialEntitlementsService } from '../common/commercial/commercial-entitlements.service'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'
import { CommercialAsyncGate } from '../common/commercial/commercial-async-gate'
import { CommercialShadowRecorder } from '../common/commercial/commercial-shadow-recorder'
import { AdminCommercialCatalogController } from './admin-commercial-catalog.controller'
import { CommercialController, AdminCommercialController } from './commercial.controller'

@Module({
  imports: [DiscoveryModule],
  controllers: [CommercialController, AdminCommercialController, AdminCommercialCatalogController],
  providers: [CommercialCatalogService, CommercialEntitlementsService, ActiveUserGuard, CommercialShadowRecorder, CommercialAsyncGate],
  // Lote J (I-1): a guarda comercial global (`AppModule`) resolve direitos por este serviço.
  // Lote K (I-2): a porta dos fluxos assíncronos e um único registrador, compartilhado com a guarda HTTP.
  exports: [CommercialEntitlementsService, CommercialShadowRecorder, CommercialAsyncGate],
})
export class CommercialModule implements OnModuleInit {
  /** Lote O: uma linha no boot com o estágio pedido e o efetivo; erro quando o ambiente bloqueia o pedido. */
  static describeStage(resolution: EffectiveCommercialStage = COMMERCIAL_STAGE_RESOLUTION): { level: 'log' | 'error'; line: string } {
    const line = JSON.stringify({ event: 'commercial.stage', requested: resolution.requested, effective: resolution.stage, environment: resolution.environment, blocked: resolution.blocked })
    return { level: resolution.blocked ? 'error' : 'log', line }
  }

  onModuleInit() {
    const { level, line } = CommercialModule.describeStage()
    new Logger('CommercialStage')[level](line)
  }
}
