import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor, Optional } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { Observable, from, switchMap } from 'rxjs'
import { RouteMetadata, handlerRoutes } from '../../auth/permissions-inventory'
import {
  CommercialAccessDecision,
  commercialAccessDecision,
  commercialAccessNeedsEntitlements,
  commercialDenialFromDecision,
} from './commercial-access-decision'
import { COMMERCIAL_ENFORCEMENT_STAGE, COMMERCIAL_ENFORCEMENT_STAGE_TOKEN, CommercialEnforcementStage, ResolvedEntitlements } from './commercial-entitlements'
import { CommercialEntitlementsService } from './commercial-entitlements.service'
import { CommercialShadowRecorder } from './commercial-shadow-recorder'

/**
 * MOD-03b — guarda comercial por módulo. **Registrada no `AppModule` desde o Lote J (etapa I-1), com o
 * estágio `off`**: em `off` o primeiro passo de `intercept` devolve `next.handle()` sem ler rota, sem
 * consultar direitos e sem registrar nada (custo zero, nenhuma recusa). Mudar o estágio para `shadow`
 * (I-4) ou `enforce` exige O1 validado na homologação e autorização específica do proprietário
 * (ver `NEXO_MODULAR_ATIVACAO_GRADUAL.md`). Rollback da I-1: remover as três linhas do `AppModule`.
 *
 * É um interceptor, não uma guarda global, pelo mesmo motivo do `TenantAccessInterceptor`: o Nest
 * executa guardas globais antes das guardas do controlador, então `request.user` ainda não existiria e
 * o RBAC (`JwtAuthGuard` + `RolesGuard`) ainda não teria decidido. Como interceptor, roda depois de
 * todas as guardas: **só pode recusar o que o RBAC já permitiu, nunca conceder**.
 *
 * Falha segura: erro ao resolver direitos não bloqueia (é contado e registrado).
 */
/** Só para testes (definido em `commercial-entitlements.ts`, Lote L, para o `forTenant` lê-lo sem ciclo). */
export { COMMERCIAL_ENFORCEMENT_STAGE_TOKEN }

@Injectable()
export class CommercialModuleInterceptor implements NestInterceptor {
  private readonly routeCache = new WeakMap<object, Map<string, RouteMetadata[]>>()

  constructor(
    private readonly entitlements: CommercialEntitlementsService,
    private readonly recorder: CommercialShadowRecorder,
    @Optional() @Inject(COMMERCIAL_ENFORCEMENT_STAGE_TOKEN) private readonly stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // I-1: estágio `off` → nada além de seguir. Nenhuma leitura de metadados, consulta ou registro.
    if (this.stage === 'off') return next.handle()
    if (context.getType() !== 'http') return next.handle()
    const request = context.switchToHttp().getRequest()
    const user = request?.user
    const orgId: string | undefined = typeof user?.orgId === 'string' && user.orgId ? user.orgId : undefined
    if (!orgId) return next.handle()
    const routes = this.routesFor(context).filter((route) => commercialAccessNeedsEntitlements(this.toRoute(route), this.stage))
    if (!routes.length) return next.handle()
    return from(this.evaluate(orgId, user?.role, routes)).pipe(switchMap(() => next.handle()))
  }

  /** Decide todas as rotas do método (normalmente uma) e lança a recusa se alguma for `deny`. */
  async evaluate(orgId: string, role: string | null | undefined, routes: RouteMetadata[]): Promise<CommercialAccessDecision[]> {
    let resolved: ResolvedEntitlements | null = null
    try {
      resolved = await this.entitlements.resolve(orgId)
    } catch (error) {
      for (const route of routes) this.recorder.recordResolutionFailure({ orgId, method: this.method(route), path: route.path, error, stage: this.stage })
      return []
    }
    const decisions = routes.map((route) => {
      const decision = commercialAccessDecision(this.toRoute(route), () => resolved, this.stage)
      this.recorder.record({ orgId, role, method: this.method(route), path: route.path, decision, stage: this.stage })
      return decision
    })
    for (const decision of decisions) {
      const denial = commercialDenialFromDecision(decision)
      if (denial) throw denial
    }
    return decisions
  }

  private routesFor(context: ExecutionContext): RouteMetadata[] {
    const ctrl = context.getClass() as unknown as { name: string; prototype: Record<string, unknown> }
    const handler = context.getHandler()?.name
    if (!ctrl?.prototype || !handler) return []
    let byHandler = this.routeCache.get(ctrl)
    if (!byHandler) this.routeCache.set(ctrl, (byHandler = new Map()))
    if (!byHandler.has(handler)) byHandler.set(handler, handlerRoutes(ctrl, handler))
    return byHandler.get(handler)!
  }

  private method(route: RouteMetadata) {
    return route.route.split(' ')[0]
  }

  private toRoute(route: RouteMetadata) {
    return { method: this.method(route), path: route.path, authenticated: route.authenticated }
  }
}

/**
 * Registro global (Lote J, I-1). `useExisting` sobre a classe, que também é provider do `AppModule`: os
 * testes podem substituí-la (`overrideProvider(CommercialModuleInterceptor)`) para ensaiar estágios e o
 * rollback na aplicação completa. O estágio de produção vem só da constante versionada.
 */
export const COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER = { provide: APP_INTERCEPTOR, useExisting: CommercialModuleInterceptor }
