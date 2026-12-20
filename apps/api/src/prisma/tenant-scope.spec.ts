import { PLATFORM_CROSS_TENANT_READ, isPlatformCrossTenantRead } from './tenant-scope'

const store = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] })

describe('tenant-scope: leitura entre organizações da plataforma', () => {
  it('só libera leituras e só com a marca da plataforma', () => {
    const marked = store({ [PLATFORM_CROSS_TENANT_READ]: true })
    for (const action of ['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']) {
      expect(isPlatformCrossTenantRead(marked, action)).toBe(true)
    }
    for (const action of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany', 'executeRaw', 'queryRaw']) {
      expect(isPlatformCrossTenantRead(marked, action)).toBe(false)
    }
  })

  it('sem a marca (ou com valor não booleano) o escopo do tenant continua', () => {
    expect(isPlatformCrossTenantRead(store({}), 'findMany')).toBe(false)
    expect(isPlatformCrossTenantRead(store({ [PLATFORM_CROSS_TENANT_READ]: 'true' }), 'findMany')).toBe(false)
    expect(isPlatformCrossTenantRead(store({ [PLATFORM_CROSS_TENANT_READ]: false }), 'findMany')).toBe(false)
  })
})
