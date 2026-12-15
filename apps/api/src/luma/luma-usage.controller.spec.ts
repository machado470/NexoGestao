import { BadRequestException, ForbiddenException, GoneException, ValidationPipe } from '@nestjs/common'
import { LUMA_TOKEN_ROUTES_ENABLED, LumaUsageController } from './luma-usage.controller'
import { LumaNativeFinishDto, LumaNativeReadsDto, LumaReserveTokensDto, LumaSettleTokensDto } from './luma-usage.dto'
import { LumaUsageStore, readLumaUsageConfig } from './luma-usage.store'

/** O mesmo ValidationPipe global de main.ts. */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } })
const validate = (metatype: any, value: unknown) => pipe.transform(value, { type: 'body', metatype })
const Q = '2026-12-14.00000000-0000-4000-8000-000000000000'

describe('LumaUsageController', () => {
  const make = (env: Record<string, string> = {}) => {
    const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', ...env }))
    return { store, controller: new LumaUsageController(store) }
  }

  it('L1-C: rotas de tokens desativadas (410) antes de ler sessão, corpo ou livro; métodos mantidos, sem exclusão', async () => {
    expect(LUMA_TOKEN_ROUTES_ENABLED).toBe(false)
    const { controller, store } = make()
    const reserve = jest.spyOn(store, 'reserveTokens')
    const settle = jest.spyOn(store, 'settleTokens')
    expect(() => controller.reserve('org-a', { userId: 'u1' }, { questionId: Q, estimate: 10 } as LumaReserveTokensDto)).toThrow(GoneException)
    expect(() => controller.reserve(null, null, {} as LumaReserveTokensDto)).toThrow(GoneException)
    expect(() => controller.settle('org-a', { userId: 'u1' }, { questionId: Q, reservationId: '2026-12.00000000-0000-4000-8000-000000000000', actualTokens: 1 } as LumaSettleTokensDto)).toThrow(GoneException)
    expect(reserve).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
  })

  it('empresa e usuário vêm da sessão: sem organização, recusa', async () => {
    const { controller } = make()
    expect(() => controller.question(null, { userId: 'u1' })).toThrow(ForbiddenException)
    expect(() => controller.question('org-a', null)).toThrow(ForbiddenException)
    expect(() => controller.nativeBegin(null, { userId: 'u1' })).toThrow(ForbiddenException)
    expect(() => controller.nativeBegin('org-a', null)).toThrow(ForbiddenException)
    expect(() => controller.nativeReads(null, { userId: 'u1' }, { questionId: Q, count: 1 } as LumaNativeReadsDto)).toThrow(ForbiddenException)
    expect(() => controller.nativeFinish('org-a', null, { questionId: Q } as LumaNativeFinishDto)).toThrow(ForbiddenException)
    await expect(controller.question('org-a', { userId: 'u1' })).resolves.toMatchObject({ granted: true })
  })

  it('o corpo não aceita empresa, usuário, papel nem limite (forbidNonWhitelisted)', async () => {
    for (const extra of [{ organizationId: 'org-b' }, { orgId: 'org-b' }, { userId: 'x' }, { role: 'ADMIN' }, { cap: 999999 }, { limit: 999 }]) {
      await expect(validate(LumaReserveTokensDto, { questionId: Q, estimate: 10, ...extra })).rejects.toBeInstanceOf(BadRequestException)
      await expect(validate(LumaSettleTokensDto, { questionId: Q, reservationId: '2026-12.00000000-0000-4000-8000-000000000000', actualTokens: 1, ...extra })).rejects.toBeInstanceOf(BadRequestException)
      await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 1, ...extra })).rejects.toBeInstanceOf(BadRequestException)
      await expect(validate(LumaNativeFinishDto, { questionId: Q, ...extra })).rejects.toBeInstanceOf(BadRequestException)
    }
    await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 0 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 21 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 1.5 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaNativeReadsDto, { questionId: 'x', count: 1 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaNativeFinishDto, {})).rejects.toBeInstanceOf(BadRequestException)
    await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 3 })).resolves.toMatchObject({ count: 3 })
  })

  it('motor nativo: pergunta, leituras e fim com a sessão; bilhete de outro usuário ou empresa não serve', async () => {
    const { controller } = make({ LUMA_MAX_READS_PER_QUESTION: '8' })
    const begun = (await controller.nativeBegin('org-a', { userId: 'u1' })) as { granted: true; questionId: string }
    expect(begun).toMatchObject({ granted: true, questionId: expect.stringMatching(/^\d{4}-\d{2}-\d{2}\./) })
    // Segunda pergunta do mesmo usuário enquanto a primeira está em andamento.
    await expect(controller.nativeBegin('org-a', { userId: 'u1' })).resolves.toEqual({ granted: false, reason: 'busy_user' })
    expect(() => controller.nativeReads('org-a', { userId: 'u1' }, { questionId: begun.questionId, count: 9 } as LumaNativeReadsDto)).toThrow(BadRequestException)
    await expect(controller.nativeReads('org-a', { userId: 'u1' }, { questionId: begun.questionId, count: 5 } as LumaNativeReadsDto)).resolves.toEqual({ granted: true })
    await expect(controller.nativeReads('org-a', { userId: 'u1' }, { questionId: begun.questionId, count: 4 } as LumaNativeReadsDto)).resolves.toEqual({ granted: false, reason: 'question_reads' })
    await expect(controller.nativeReads('org-a', { userId: 'u2' }, { questionId: begun.questionId, count: 1 } as LumaNativeReadsDto)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(controller.nativeReads('org-b', { userId: 'u1' }, { questionId: begun.questionId, count: 1 } as LumaNativeReadsDto)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(controller.nativeFinish('org-a', { userId: 'u2' }, { questionId: begun.questionId } as LumaNativeFinishDto)).resolves.toEqual({ finished: false })
    await expect(controller.nativeFinish('org-a', { userId: 'u1' }, { questionId: begun.questionId } as LumaNativeFinishDto)).resolves.toEqual({ finished: true })
    await expect(controller.nativeBegin('org-a', { userId: 'u1' })).resolves.toMatchObject({ granted: true })
  })

  it('livro de tokens da L1-B preservado no store (reativação futura exige decisão do proprietário)', async () => {
    const { store } = make({ LUMA_MAX_TOKENS_PER_CALL: '1000' })
    const q = ((await store.reserveQuestion('org-a', 'u1')) as { questionId: string }).questionId
    await expect(store.reserveTokens('org-a', 'u1', q, 100)).resolves.toMatchObject({ granted: true })
    await expect(store.reserveTokens('org-a', 'u2', q, 10)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
  })
})
