export type ReadAdmissionLimits = { active: number; waiting: number; waitMs: number }
type Waiter = { start: () => void; leave: () => void }

/**
 * Quantas leituras caras correm ao mesmo tempo neste processo. Sem isso, o que passa da capacidade do banco se acumula
 * sem fim e atrasa as outras empresas. A fila é curta e a espera tem prazo: quem não entra recebe a recusa na hora.
 */
export class ReadAdmission {
  private active = 0
  private readonly queue = new Set<Waiter>()

  constructor(private readonly limits: ReadAdmissionLimits) {}

  /** Devolve a função que libera a vaga, ou nulo quando não há lugar. */
  async enter(gone?: AbortSignal): Promise<(() => void) | null> {
    if (gone?.aborted) return null
    if (this.active < this.limits.active) { this.active++; return this.slot() }
    if (this.queue.size >= this.limits.waiting) return null
    return new Promise(resolve => {
      const finish = (release: (() => void) | null) => {
        clearTimeout(timer); gone?.removeEventListener('abort', waiter.leave); this.queue.delete(waiter); resolve(release)
      }
      const waiter: Waiter = { start: () => finish(this.slot()), leave: () => finish(null) }
      const timer = setTimeout(waiter.leave, this.limits.waitMs)
      gone?.addEventListener('abort', waiter.leave, { once: true })
      this.queue.add(waiter)
    })
  }

  size() { return { active: this.active, waiting: this.queue.size } }

  private slot(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      // A vaga passa direto para o próximo: o total em andamento nunca ultrapassa o limite.
      const next = this.queue.values().next().value
      if (next) next.start()
      else this.active--
    }
  }
}
