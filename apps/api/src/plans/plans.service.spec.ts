import { PlansService } from './plans.service'

describe('PlansService.onModuleInit (MOD-02b)', () => {
  it('só cria planos ausentes e nunca sobrescreve preço, nome, limites ou features persistidos', async () => {
    const prisma = { plan: { upsert: jest.fn().mockResolvedValue({}) } }
    await new PlansService(prisma as any).onModuleInit()

    expect(prisma.plan.upsert).toHaveBeenCalledTimes(4)
    for (const [args] of prisma.plan.upsert.mock.calls) {
      expect(args.update).toEqual({})
      expect(args.create).toMatchObject({ name: args.where.name })
    }
  })
})
