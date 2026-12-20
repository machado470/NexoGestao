import { ForbiddenException } from '@nestjs/common'
import { of } from 'rxjs'
import { PLATFORM_CROSS_TENANT_READ } from '../../prisma/tenant-scope'
import { PLATFORM_ADMIN_USER_IDS_ENV } from './platform-admin.guard'
import { PlatformCrossTenantReadInterceptor } from './platform-cross-tenant-read.interceptor'

describe('PlatformCrossTenantReadInterceptor', () => {
  const saved = process.env[PLATFORM_ADMIN_USER_IDS_ENV]
  const cls = () => {
    const values: Record<string, unknown> = {}
    return { values, isActive: jest.fn(() => true), set: jest.fn((key: string, value: unknown) => { values[key] = value }) }
  }
  const context = (user: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any
  const next = { handle: jest.fn(() => of('ok')) }

  beforeEach(() => {
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = 'platform'
    next.handle.mockClear()
  })
  afterAll(() => {
    if (saved === undefined) delete process.env[PLATFORM_ADMIN_USER_IDS_ENV]
    else process.env[PLATFORM_ADMIN_USER_IDS_ENV] = saved
  })

  it('marca a leitura entre organizações só para o operador da plataforma', () => {
    const store = cls()
    new PlatformCrossTenantReadInterceptor(store as any).intercept(context({ userId: 'platform', role: 'ADMIN' }), next)
    expect(store.values[PLATFORM_CROSS_TENANT_READ]).toBe(true)
    expect(next.handle).toHaveBeenCalled()
  })

  it.each([
    ['ADMIN de organização fora da allowlist', { userId: 'admin-a', role: 'ADMIN' }],
    ['operador rebaixado', { userId: 'platform', role: 'MANAGER' }],
    ['sem sessão', undefined],
  ])('falha fechado: %s', (_label, user) => {
    const store = cls()
    expect(() => new PlatformCrossTenantReadInterceptor(store as any).intercept(context(user), next)).toThrow(ForbiddenException)
    expect(store.set).not.toHaveBeenCalled()
    expect(next.handle).not.toHaveBeenCalled()
  })

  it('allowlist vazia bloqueia todos', () => {
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = ''
    expect(() => new PlatformCrossTenantReadInterceptor(cls() as any).intercept(context({ userId: 'platform', role: 'ADMIN' }), next)).toThrow(ForbiddenException)
  })

  it('sem contexto CLS ativo não marca nada e interrompe', () => {
    const store = cls()
    store.isActive.mockReturnValue(false)
    expect(() => new PlatformCrossTenantReadInterceptor(store as any).intercept(context({ userId: 'platform', role: 'ADMIN' }), next)).toThrow(/CLS inativo/)
    expect(store.set).not.toHaveBeenCalled()
  })
})
