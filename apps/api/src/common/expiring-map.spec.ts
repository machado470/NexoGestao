import { ExpiringMap } from './expiring-map'

describe('ExpiringMap', () => {
  beforeEach(() => jest.useFakeTimers({ now: 0 }))
  afterEach(() => jest.useRealTimers())

  it('entrega o valor só dentro da validade', () => {
    const map = new ExpiringMap<number>()
    map.set('a', 1, 1_000)
    expect(map.get('a')).toBe(1)
    jest.setSystemTime(1_000)
    expect(map.get('a')).toBeUndefined()
    expect(map.size).toBe(0)
  })

  it('não cresce sem limite com chaves que nunca se repetem', () => {
    const map = new ExpiringMap<number>(100)
    for (let i = 0; i < 10_000; i += 1) { jest.setSystemTime(i * 10); map.set(`k${i}`, i, 500) }
    expect(map.size).toBeLessThanOrEqual(200)
    expect(map.get('k9999')).toBe(9_999)
  })
})
