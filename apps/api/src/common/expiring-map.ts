/**
 * Mapa em memória com validade por chave e tamanho sob controle: ao passar de `sweepAt` entradas, as vencidas saem.
 * Serve para cache e supressão locais; nada aqui é fonte de verdade.
 */
export class ExpiringMap<V> {
  private readonly entries = new Map<string, { value: V; until: number }>()
  private nextSweepAt: number

  constructor(private readonly sweepAt = 5_000) {
    this.nextSweepAt = sweepAt
  }

  get size() {
    return this.entries.size
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (Date.now() < entry.until) return entry.value
    this.entries.delete(key)
    return undefined
  }

  set(key: string, value: V, ttlMs: number) {
    const now = Date.now()
    if (this.entries.size >= this.nextSweepAt) {
      for (const [other, entry] of this.entries) if (now >= entry.until) this.entries.delete(other)
      // Se quase tudo ainda vale, só varre de novo quando dobrar: a varredura não pode custar uma por gravação.
      this.nextSweepAt = Math.max(this.sweepAt, this.entries.size * 2)
    }
    this.entries.set(key, { value, until: now + ttlMs })
  }

  delete(key: string) {
    this.entries.delete(key)
  }
}
