import { ForbiddenException } from '@nestjs/common'

/**
 * Escopo multi-tenant do Prisma (ver `PrismaService`).
 *
 * Em requisições HTTP, o `OrgContextInterceptor` grava a organização da sessão no CLS e o
 * middleware do `PrismaService` força `orgId` em toda consulta de modelo com `orgId`.
 *
 * `PLATFORM_CROSS_TENANT_READ` é a única exceção: libera **somente leituras** entre
 * organizações, e só é gravado pelo `PlatformCrossTenantReadInterceptor`, que confere de novo
 * a allowlist da plataforma. Escritas continuam presas à organização da sessão.
 */
export const PLATFORM_CROSS_TENANT_READ = 'platformCrossTenantRead'

export const TENANT_SCOPED_READ_ACTIONS: ReadonlySet<string> = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
])

/** Leitura entre organizações autorizada para a plataforma nesta requisição. */
export function isPlatformCrossTenantRead(store: { get(key: string): unknown }, action: string): boolean {
  return store.get(PLATFORM_CROSS_TENANT_READ) === true && TENANT_SCOPED_READ_ACTIONS.has(action)
}

type ClsLike = { isActive(): boolean; get(key: string): unknown }

export type RequestTenantScope =
  | { http: false }
  | { http: true; orgId: string | undefined; crossTenantRead: boolean }

/**
 * Escopo da requisição HTTP atual. Fora de HTTP (scripts, jobs, testes com `PrismaClient`)
 * não há escopo de organização no Prisma.
 */
export function requestTenantScope(cls?: ClsLike): RequestTenantScope {
  if (!cls?.isActive() || cls.get('isHttpRequest') !== true) return { http: false }
  return { http: true, orgId: cls.get('orgId') as string | undefined, crossTenantRead: cls.get(PLATFORM_CROSS_TENANT_READ) === true }
}

/**
 * Leituras entre organizações exigem o contexto autorizado da plataforma
 * (`@PlatformCrossTenantRead()`). Sem ele, o Prisma prenderia as consultas à organização da
 * sessão e o resultado sairia errado em silêncio: falha fechada.
 */
export function assertPlatformCrossTenantRead(cls?: ClsLike) {
  const scope = requestTenantScope(cls)
  if (scope.http && !scope.crossTenantRead) {
    throw new ForbiddenException('Leitura entre organizações restrita à administração da plataforma.')
  }
}
