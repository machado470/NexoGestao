import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common'
import { LumaUsageController } from './luma-usage.controller'
import { LumaReserveTokensDto, LumaSettleTokensDto } from './luma-usage.dto'
import { LumaUsageStore, readLumaUsageConfig } from './luma-usage.store'

/** O mesmo ValidationPipe global de main.ts. */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } })
const validate = (metatype: any, value: unknown) => pipe.transform(value, { type: 'body', metatype })

describe('LumaUsageController', () => {
  const make = (env: Record<string, string> = {}) => {
    const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', ...env }))
    return { store, controller: new LumaUsageController(store) }
  }

  it('empresa e usuário vêm da sessão: sem organização, recusa', async () => {
    const { controller } = make()
    expect(() => controller.question(null, { userId: 'u1' })).toThrow(ForbiddenException)
    expect(() => controller.question('org-a', null)).toThrow(ForbiddenException)
    expect(() => controller.reserve(null, { estimate: 10 } as LumaReserveTokensDto)).toThrow(ForbiddenException)
    await expect(controller.question('org-a', { userId: 'u1' })).resolves.toEqual({ granted: true })
  })

  it('o corpo não aceita empresa, usuário, papel nem limite (forbidNonWhitelisted)', async () => {
    for (const extra of [{ organizationId: 'org-b' }, { orgId: 'org-b' }, { userId: 'x' }, { role: 'ADMIN' }, { cap: 999999 }]) {
      await expect(validate(LumaReserveTokensDto, { estimate: 10, ...extra })).rejects.toBeInstanceOf(BadRequestException)
      await expect(validate(LumaSettleTokensDto, { reservationId: '2026-12.00000000-0000-4000-8000-000000000000', actualTokens: 1, ...extra })).rejects.toBeInstanceOf(BadRequestException)
    }
    await expect(validate(LumaReserveTokensDto, { estimate: 0 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaReserveTokensDto, { estimate: 1.5 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaSettleTokensDto, { reservationId: 'x', actualTokens: 1 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaReserveTokensDto, { estimate: 10 })).resolves.toMatchObject({ estimate: 10 })
  })

  it('reserva acima do teto por chamada é recusada', async () => {
    const { controller } = make({ LUMA_MAX_TOKENS_PER_CALL: '1000' })
    expect(() => controller.reserve('org-a', { estimate: 1001 } as LumaReserveTokensDto)).toThrow(BadRequestException)
    await expect(controller.reserve('org-a', { estimate: 1000 } as LumaReserveTokensDto)).resolves.toMatchObject({ granted: true })
  })

  it('acerto usa a empresa da sessão: reserva de outra empresa não muda nada', async () => {
    const { controller, store } = make()
    const r = (await controller.reserve('org-a', { estimate: 100 } as LumaReserveTokensDto)) as { granted: true; reservationId: string }
    await expect(controller.settle('org-b', { reservationId: r.reservationId, actualTokens: 5000 } as LumaSettleTokensDto)).resolves.toEqual({ settled: false })
    await expect(controller.settle('org-a', { reservationId: r.reservationId, actualTokens: 150 } as LumaSettleTokensDto)).resolves.toEqual({ settled: true })
    expect(await store.tokensThisMonth('org-a')).toBe(150)
    expect(await store.tokensThisMonth('org-b')).toBe(0)
  })
})
