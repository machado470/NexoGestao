import { Module } from '@nestjs/common'
import type IORedis from 'ioredis'
import { PrismaModule } from '../prisma/prisma.module'
import { AuditModule } from '../audit/audit.module'
import { CommercialModule } from '../commercial/commercial.module'
import { LumaLabController } from './luma-lab.controller'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { QUEUE_CONNECTION } from '../queue/queue.constants'
import { LumaUsageController } from './luma-usage.controller'
import { LumaUsageStore } from './luma-usage.store'
import { LumaInternalCallGuard } from './luma-internal-call.guard'

/**
 * Luma (Plano Mestre §15). Na L1-B a API guarda só o livro de uso; as respostas continuam no BFF.
 * Em modo redis, o livro duplica a conexão global das filas (QueueModule é @Global).
 */
@Module({
  imports: [PrismaModule, AuditModule, CommercialModule],
  controllers: [LumaUsageController, LumaLabController],
  providers: [
    ActiveUserGuard,
    LumaInternalCallGuard,
    {
      provide: LumaUsageStore,
      useFactory: (queueConnection?: IORedis) => LumaUsageStore.fromEnvironment(queueConnection),
      inject: [{ token: QUEUE_CONNECTION, optional: true }],
    },
  ],
})
export class LumaModule {}
