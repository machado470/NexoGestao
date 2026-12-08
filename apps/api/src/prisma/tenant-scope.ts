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
