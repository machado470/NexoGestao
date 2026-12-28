import { ExecutionScheduler } from './execution.scheduler'

describe('ExecutionScheduler graceful shutdown', () => {
  const previous = process.env.DISABLE_EXECUTION_RUNNER
  beforeEach(() => { delete process.env.DISABLE_EXECUTION_RUNNER })
  afterAll(() => { if (previous === undefined) delete process.env.DISABLE_EXECUTION_RUNNER; else process.env.DISABLE_EXECUTION_RUNNER = previous })

  it('waits for the cycle in flight and starts no new cycle after shutdown begins', async () => {
    let finish!: () => void
    const events: string[] = []
    const runner = { runOnce: jest.fn(() => new Promise<void>((resolve) => { finish = () => { events.push('cycle-finished'); resolve() } })) }
    const scheduler = new ExecutionScheduler(runner as any)
    const tick = scheduler.tick()
    const destroy = scheduler.onModuleDestroy().then(() => events.push('destroyed'))
    await Promise.resolve()
    expect(events).toEqual([])
    finish()
    await Promise.all([tick, destroy])
    expect(events).toEqual(['cycle-finished', 'destroyed'])
    await scheduler.tick()
    expect(runner.runOnce).toHaveBeenCalledTimes(1)
  })

  it('returns immediately when no cycle is running and tolerates a failing cycle', async () => {
    const runner = { runOnce: jest.fn(() => Promise.reject(new Error('boom'))) }
    const scheduler = new ExecutionScheduler(runner as any)
    await expect(scheduler.tick()).rejects.toThrow('boom')
    await expect(scheduler.onModuleDestroy()).resolves.toBeUndefined()
  })

  it('TL-04: um ciclo longo não se sobrepõe ao próximo tique', async () => {
    let finish!: () => void
    const runner = { runOnce: jest.fn(() => new Promise<void>((resolve) => { finish = resolve })) }
    const scheduler = new ExecutionScheduler(runner as any)
    const first = scheduler.tick()
    await scheduler.tick()
    expect(runner.runOnce).toHaveBeenCalledTimes(1)
    finish()
    await first
    const second = scheduler.tick()
    expect(runner.runOnce).toHaveBeenCalledTimes(2)
    finish()
    await second
  })

  it('respects DISABLE_EXECUTION_RUNNER', async () => {
    process.env.DISABLE_EXECUTION_RUNNER = 'true'
    const runner = { runOnce: jest.fn() }
    await new ExecutionScheduler(runner as any).tick()
    expect(runner.runOnce).not.toHaveBeenCalled()
  })
})
