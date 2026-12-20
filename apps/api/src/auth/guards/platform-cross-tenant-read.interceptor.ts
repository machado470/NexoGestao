import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { Observable } from 'rxjs'
import { PLATFORM_CROSS_TENANT_READ } from '../../prisma/tenant-scope'
import { isPlatformAdminUser } from './platform-admin.guard'

/**
 * Libera leituras entre organizações nesta requisição, só para operadores da plataforma.
 *
 * Roda depois dos guardas (`JwtAuthGuard`, `PlatformAdminGuard`), mas confere a allowlist outra
 * vez: um uso indevido do decorador sem o guarda falha fechado (403), sem desligar o escopo.
 * Escritas continuam presas à organização da sessão (ver `tenant-scope.ts`).
 */
@Injectable()
export class PlatformCrossTenantReadInterceptor implements NestInterceptor {
  constructor(private readonly cls: ClsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!isPlatformAdminUser(context.switchToHttp().getRequest()?.user)) {
      throw new ForbiddenException('Acesso restrito à administração da plataforma.')
    }
    if (!this.cls.isActive()) {
      // Sem contexto CLS não há como marcar a leitura: falha fechada (o escopo segue aplicado).
      throw new Error('Contexto CLS inativo: leitura entre organizações indisponível.')
    }
    this.cls.set(PLATFORM_CROSS_TENANT_READ, true)
    return next.handle()
  }
}

/** Rota de leitura entre organizações da plataforma. Use junto com `PlatformAdminGuard`. */
export const PlatformCrossTenantRead = () => applyDecorators(UseInterceptors(PlatformCrossTenantReadInterceptor))
