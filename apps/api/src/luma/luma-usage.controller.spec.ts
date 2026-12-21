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

  describe('P2.5-A — reserva com leituras de controle', () => {
    const entitlementsValue = { enforcement: { active: true, mode: 'enforce' }, policy: { key: 'x' }, modules: [
      { id: 'core', allowed: true, routes: ['/a'], name: 'Core' }, { id: 'finance', allowed: false, routes: ['/b'], name: 'Fin' }] }
    const build = (forTenant: jest.Mock, findUnique: jest.Mock) => {
      const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test' }))
      const controller = new LumaUsageController(store, { forTenant } as any, { organization: { findUnique } } as any)
      return { store, controller }
    }

    it('só depois da reserva concedida, com a mesma sessão e o papel dela; resposta resumida', async () => {
      const forTenant = jest.fn().mockResolvedValue(entitlementsValue)
      const findUnique = jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' })
      const { store, controller } = build(forTenant, findUnique)
      const begun: any = await store.nativeBegin('org-a', 'u1')
      const reply = await controller.nativeReads('org-a', { userId: 'u1', role: 'MANAGER' }, { questionId: begun.questionId, count: 3, include: ['entitlements', 'timeZone'] } as LumaNativeReadsDto)
      expect(reply).toEqual({ granted: true, entitlements: { enforcement: { active: true, mode: 'enforce' },
        modules: [{ id: 'core', allowed: true }, { id: 'finance', allowed: false }] }, timeZone: 'America/Sao_Paulo' })
      expect(forTenant).toHaveBeenCalledWith('org-a', 'MANAGER')
      expect(findUnique).toHaveBeenCalledWith({ where: { id: 'org-a' }, select: { timezone: true } })
    })

    it('reserva negada não lê nada; falha numa leitura de controle volta null (falha fechada no BFF)', async () => {
      const forTenant = jest.fn().mockRejectedValue(new Error('500'))
      const findUnique = jest.fn().mockResolvedValue(null)
      const { store, controller } = build(forTenant, findUnique)
      const denied = await controller.nativeReads('org-a', { userId: 'u1' }, { questionId: Q, count: 1, include: ['entitlements'] } as LumaNativeReadsDto)
      expect(denied).toMatchObject({ granted: false })
      expect(forTenant).not.toHaveBeenCalled()
      const begun: any = await store.nativeBegin('org-a', 'u1')
      await expect(controller.nativeReads('org-a', { userId: 'u1' }, { questionId: begun.questionId, count: 2, include: ['entitlements', 'timeZone'] } as LumaNativeReadsDto))
        .resolves.toEqual({ granted: true, entitlements: null, timeZone: null })
    })

    it('sem include, resposta idêntica à anterior; include inválido é recusado pelo pipe', async () => {
      const forTenant = jest.fn()
      const { store, controller } = build(forTenant, jest.fn())
      const begun: any = await store.nativeBegin('org-a', 'u1')
      await expect(controller.nativeReads('org-a', { userId: 'u1' }, { questionId: begun.questionId, count: 1 } as LumaNativeReadsDto)).resolves.toEqual({ granted: true })
      expect(forTenant).not.toHaveBeenCalled()
      await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 1, include: ['orgId'] })).rejects.toBeInstanceOf(BadRequestException)
      await expect(validate(LumaNativeReadsDto, { questionId: Q, count: 1, include: ['entitlements', 'timeZone', 'entitlements'] })).rejects.toBeInstanceOf(BadRequestException)
    })
  })

  describe('P2.6 — admissão firme no begin', () => {
    afterEach(() => { delete process.env.LUMA_API_ADMISSION_ENABLED })
    it('opção desligada: begin igual ao anterior, sem campo de pressão', async () => {
      const { controller } = make()
      const reply: any = await controller.nativeBegin('org-a', { userId: 'u1' })
      expect(reply.granted).toBe(true)
      expect(reply).not.toHaveProperty('pressure')
    })
    it('opção ligada: a vaga é da pergunta até o finish, que sempre a devolve', async () => {
      process.env.LUMA_API_ADMISSION_ENABLED = 'true'
      const { controller } = make()
      const first: any = await controller.nativeBegin('org-a', { userId: 'u1' })
      expect(first).toMatchObject({ granted: true, pressure: { inflight: 1 } })
      // Concessão negada pelo livro (mesmo usuário ocupado) devolve a reserva.
      const busy: any = await controller.nativeBegin('org-a', { userId: 'u1' })
      expect(busy).toMatchObject({ granted: false, pressure: { inflight: 1 } })
      // Finish de outro usuário com o mesmo bilhete não libera a vaga alheia.
      await controller.nativeFinish('org-a', { userId: 'u2' }, { questionId: first.questionId } as LumaNativeFinishDto).catch(() => undefined)
      await controller.nativeFinish('org-a', { userId: 'u1' }, { questionId: first.questionId } as LumaNativeFinishDto)
      const again: any = await controller.nativeBegin('org-a', { userId: 'u3' })
      expect(again).toMatchObject({ granted: true, pressure: { inflight: 1 } })
    })
  })
})
