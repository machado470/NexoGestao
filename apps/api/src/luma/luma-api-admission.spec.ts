import { LumaApiAdmission, isEssentialRequest, lumaAdmissionAllowed, lumaAdmissionOptions } from './luma-api-admission'

const options = (max = 4) => ({ max, min: 1, leaseMs: 1000, loopCutMs: 100, loopOkMs: 50, essentialFactor: 1.2, essentialFallbackMs: 250 })
const ok = { loopP99Ms: 10, essentialP95Ms: 40 }
const bad = { loopP99Ms: 150, essentialP95Ms: 40 }

describe('P2.6 — admissão firme da Luma na API', () => {
  it('limite firme: reservas concorrentes nunca passam do teto, e nada entra por tempo', () => {
    const a = new LumaApiAdmission(options(3))
    expect([a.tryReserve(), a.tryReserve(), a.tryReserve(), a.tryReserve(), a.tryReserve()]).toEqual([true, true, true, false, false])
    a.confirm('u:q1'); a.confirm('u:q2'); a.cancel()
    expect(a.pressure()).toMatchObject({ inflight: 2, limit: 3 })
    expect(a.tryReserve()).toBe(true)
    expect(a.tryReserve()).toBe(false)
    expect(a.stats()).toMatchObject({ shed: 3, peakActive: 2 })
  })

  it('libera no finish (idempotente), na recusa do livro e na expiração da concessão', () => {
    const a = new LumaApiAdmission(options(2))
    a.tryReserve(); a.confirm('u:q1', 0)
    a.tryReserve(); a.cancel()
    a.release('u:q1'); a.release('u:q1'); a.release('outra:q9')
    expect(a.pressure().inflight).toBe(0)
    a.tryReserve(); a.confirm('u:q2', 0)
    a.tryReserve(); a.confirm('u:q3', 500)
    a.sweep(1000)
    expect(a.pressure().inflight).toBe(1)
    a.sweep(1500)
    expect(a.pressure().inflight).toBe(0)
  })

  it('histerese: uma janela ruim não corta; duas seguidas entram em pressão; sai só após três boas', () => {
    const a = new LumaApiAdmission(options(8))
    expect(a.observe({ ...bad, now: 0 })).toBe(8)
    expect(a.observe({ ...ok, now: 1000 })).toBe(8)
    expect(a.observe({ ...bad, now: 2000 })).toBe(8)
    expect(a.observe({ ...bad, now: 3000 })).toBe(4)
    expect(a.pressure().pressured).toBe(true)
    expect(a.observe({ ...bad, now: 4000 })).toBe(4) // no máximo um corte a cada 2 s
    expect(a.observe({ ...bad, now: 5000 })).toBe(2)
    expect(a.observe({ ...ok, now: 6000 })).toBe(2)
    expect(a.observe({ ...ok, now: 7000 })).toBe(2)
    expect(a.observe({ ...ok, now: 8000 })).toBe(3) // saiu da pressão: recuperação controlada (+1)
    expect(a.pressure().pressured).toBe(false)
    expect(a.observe({ ...ok, now: 9000 })).toBe(4)
  })

  it('protege a latência essencial contra a linha de base aprendida (+20%, mínimo +20 ms)', () => {
    const a = new LumaApiAdmission(options(8))
    for (let i = 0; i < 5; i++) a.observe({ loopP99Ms: 10, essentialP95Ms: 100, now: i * 1000 })
    expect(a.stats().baselineMs).toBe(100)
    expect(a.observe({ loopP99Ms: 10, essentialP95Ms: 115, now: 6000 })).toBe(8)
    a.observe({ loopP99Ms: 10, essentialP95Ms: 130, now: 7000 })
    expect(a.observe({ loopP99Ms: 10, essentialP95Ms: 130, now: 8000 })).toBe(4)
  })

  it('a linha de base não aprende com muita Luma ativa nem com loop atrasado', () => {
    const a = new LumaApiAdmission(options(8))
    for (const id of ['a', 'b', 'c']) { a.tryReserve(); a.confirm(id) }
    a.observe({ loopP99Ms: 10, essentialP95Ms: 300, now: 0 })
    expect(a.stats().baselineMs).toBeNull()
  })

  it('classificação: Luma e leituras marcadas não são essenciais; painel, financeiro, agenda e O.S. são', () => {
    expect(isEssentialRequest('POST', '/v1/luma/usage/native/begin', undefined)).toBe(false)
    expect(isEssentialRequest('GET', '/v1/dashboard/metrics', '1')).toBe(false)
    for (const url of ['/v1/dashboard/metrics', '/v1/finance/open-balances', '/v1/appointments', '/v1/service-orders'])
      expect(isEssentialRequest('GET', url, undefined)).toBe(true)
    expect(isEssentialRequest('GET', '/v1/health', undefined)).toBe(false)
  })

  it('mais de uma réplica da API: admissão desligada (a vaga não ficaria presa noutra réplica)', () => {
    expect(lumaAdmissionAllowed({})).toBe(true)
    expect(lumaAdmissionAllowed({ LUMA_API_REPLICAS: '1' })).toBe(true)
    expect(lumaAdmissionAllowed({ LUMA_API_REPLICAS: '2' })).toBe(false)
  })

  it('teto dividido entre réplicas da API (não multiplica o limite global)', () => {
    expect(lumaAdmissionOptions({}).max).toBe(32)
    expect(lumaAdmissionOptions({ LUMA_API_REPLICAS: '2' }).max).toBe(16)
    expect(lumaAdmissionOptions({ LUMA_API_REPLICAS: '3' }).max).toBe(10)
  })
})
