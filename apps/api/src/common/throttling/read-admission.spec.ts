import { ReadAdmission } from './read-admission'

const settled = async (promise: Promise<unknown>) => { let state = 'esperando'; promise.then(() => { state = 'entrou' }, () => { state = 'recusado' }); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); return state }

describe('admissão das leituras de página', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())
  const gate = (over = {}) => new ReadAdmission({ active: 2, waiting: 2, waitMs: 1_000, ...over })

  it('até o limite entra na hora; o excedente espera por ordem de chegada', async () => {
    const g = gate(), first = await g.enter(); await g.enter(); const order: string[] = []
    const c = g.enter().then(r => { order.push('c'); return r }), d = g.enter().then(r => { order.push('d'); return r })
    first!(); await c; expect(order).toEqual(['c']); (await c)!(); await d; expect(order).toEqual(['c', 'd'])
  })
  it('fila cheia recusa na hora, e a espera tem fim', async () => {
    const g = gate(); await g.enter(); await g.enter(); const c = g.enter(), d = g.enter(); void c; void d
    expect(await g.enter()).toBeNull(); const waiting = Promise.all([c, d]); jest.advanceTimersByTime(1_000); expect(await waiting).toEqual([null, null]); expect(g.size()).toEqual({ active: 2, waiting: 0 })
  })
  it('liberar duas vezes devolve uma vaga só', async () => { const g = gate(), a = await g.enter(); await g.enter(); a!(); a!(); expect(g.size().active).toBe(1) })
  it('quem desiste na fila sai dela e não ocupa a vaga', async () => {
    const g = gate(); const a = await g.enter(); await g.enter(); const gone = new AbortController(), c = g.enter(gone.signal), d = g.enter()
    gone.abort(); expect(await c).toBeNull(); expect(g.size().waiting).toBe(1); a!(); expect(await settled(d)).toBe('entrou'); expect(g.size()).toEqual({ active: 2, waiting: 0 })
  })
  it('depois da sobrecarga volta ao normal', async () => {
    const g = gate(), held = [await g.enter(), await g.enter()], rest = Array.from({ length: 50 }, () => g.enter()); jest.advanceTimersByTime(1_000); await Promise.all(rest)
    held.forEach(release => release!()); expect(g.size()).toEqual({ active: 0, waiting: 0 }); expect(await g.enter()).not.toBeNull()
  })
})
