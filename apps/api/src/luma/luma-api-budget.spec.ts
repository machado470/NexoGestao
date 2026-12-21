import { LumaApiBudget, lumaApiBudgetOptions, lumaTrafficClass } from './luma-api-budget'

const opts = (maxInFlight = 2, queueMs = 50) => ({ maxInFlight, queueMs, lagCutMs: 60, maxWaiting: 512 })

describe('P2.5-B — orçamento de concorrência da Luma na API', () => {
  it('classifica com segurança: finish, cancelamento e limpeza nunca entram; rotas essenciais passam direto', () => {
    expect(lumaTrafficClass('POST', '/v1/luma/usage/native/finish', '1')).toBe('none')
    expect(lumaTrafficClass('POST', '/v1/luma/usage/native/context/clear', '1')).toBe('none')
    expect(lumaTrafficClass('POST', '/v1/luma/usage/native/context/clear-session', '1')).toBe('none')
    expect(lumaTrafficClass('POST', '/v1/luma/usage/native/reads', undefined)).toBe('work')
    expect(lumaTrafficClass('GET', '/v1/dashboard/metrics', '1')).toBe('work')
    // Sem a marca do motor, painel, financeiro, agenda e O.S. nunca esperam atrás da Luma.
    for (const url of ['/v1/dashboard/metrics', '/v1/finance/open-balances', '/v1/appointments', '/v1/service-orders'])
      expect(lumaTrafficClass('GET', url, undefined)).toBe('none')
    // A marca só vale em leitura: escrita marcada não entra (nada a ganhar forjando).
    expect(lumaTrafficClass('POST', '/v1/service-orders', '1')).toBe('none')
    expect(lumaTrafficClass('GET', '/v1/me', 'yes')).toBe('none')
  })

  it('a liberação nunca admite além do teto e a fila anda em ordem', async () => {
    const budget = new LumaApiBudget(opts(2, 1000))
    const r1 = await budget.acquire()
    const r2 = await budget.acquire()
    const order: number[] = []
    const w3 = budget.acquire().then(r => { order.push(3); return r })
    const w4 = budget.acquire().then(r => { order.push(4); return r })
    expect(budget.pressure()).toMatchObject({ inflight: 2, waiting: 2 })
    r1()
    r1()
    await w3
    expect(budget.pressure()).toMatchObject({ inflight: 2, waiting: 1 })
    r2()
    const r4 = await w4
    expect(order).toEqual([3, 4])
    r4()
    ;(await w3)()
    expect(budget.pressure()).toMatchObject({ inflight: 0, waiting: 0 })
  })

  it('trabalho nunca é recusado: depois do prazo de espera segue mesmo assim', async () => {
    const budget = new LumaApiBudget(opts(1, 20))
    const held = await budget.acquire()
    const late = await budget.acquire()
    expect(budget.pressure()).toMatchObject({ inflight: 2, waiting: 0 })
    held()
    late()
  })

  it('admissão nova só é recusada com pressão real: fila além do teto ou event loop atrasado', async () => {
    const budget = new LumaApiBudget(opts(1, 1000))
    expect(budget.shouldShedAdmission()).toBe(false)
    const held = await budget.acquire()
    // Teto ocupado sem fila não é pressão.
    expect(budget.shouldShedAdmission()).toBe(false)
    const w1 = budget.acquire()
    expect(budget.shouldShedAdmission()).toBe(false)
    const w2 = budget.acquire()
    expect(budget.shouldShedAdmission()).toBe(true)
    held()
    ;(await w1)()
    ;(await w2)()
    budget.setLag(80)
    expect(budget.shouldShedAdmission()).toBe(true)
    budget.setLag(10)
    expect(budget.shouldShedAdmission()).toBe(false)
    expect(budget.shedCount()).toBe(2)
  })

  it('middleware só conta a classe work e libera no fim da resposta', async () => {
    const budget = new LumaApiBudget(opts(1, 1000))
    const listeners: Record<string, () => void> = {}
    const res = { once: (event: string, fn: () => void) => { listeners[event] = fn } }
    const next = jest.fn()
    budget.middleware()({ method: 'POST', url: '/v1/luma/usage/native/finish', headers: {} }, res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(budget.pressure().inflight).toBe(0)
    budget.middleware()({ method: 'GET', url: '/v1/dashboard/metrics', headers: { 'x-luma-traffic': '1' } }, res, next)
    await new Promise(r => setImmediate(r))
    expect(next).toHaveBeenCalledTimes(2)
    expect(budget.pressure().inflight).toBe(1)
    listeners.finish()
    listeners.close()
    expect(budget.pressure().inflight).toBe(0)
  })

  it('quem desconecta enquanto espera devolve a vaga e não segue adiante', async () => {
    const budget = new LumaApiBudget(opts(1, 1000))
    const held = await budget.acquire()
    const listeners: Array<[string, () => void]> = []
    const res = { once: (event: string, fn: () => void) => { listeners.push([event, fn]) } }
    const next = jest.fn()
    budget.middleware()({ method: 'POST', url: '/v1/luma/usage/native/reads', headers: {} }, res, next)
    for (const [event, fn] of listeners) if (event === 'close') fn()
    held()
    await new Promise(r => setImmediate(r))
    expect(next).not.toHaveBeenCalled()
    expect(budget.pressure()).toMatchObject({ inflight: 0, waiting: 0 })
  })

  it('padrões conservadores e limites máximos', () => {
    expect(lumaApiBudgetOptions({})).toEqual({ maxInFlight: 8, queueMs: 1000, lagCutMs: 60, maxWaiting: 512 })
    expect(lumaApiBudgetOptions({ LUMA_API_MAX_INFLIGHT: '999' }).maxInFlight).toBe(64)
  })
})
