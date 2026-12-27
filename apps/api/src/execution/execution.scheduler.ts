import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { ExecutionRunner } from './execution.runner'

function envBool(name: string, fallback = false): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase()
  if (!raw) return fallback
  if (['1', 'true', 'yes', 'y', 'on'].includes(raw)) return true
  if (['0', 'false', 'no', 'n', 'off'].includes(raw)) return false
  return fallback
}

/** Upper bound for waiting the in-flight cycle on shutdown (a cycle is bounded by maxExecutionsPerCycle). */
export const EXECUTION_SHUTDOWN_WAIT_MS = 30_000

@Injectable()
export class ExecutionScheduler implements OnModuleDestroy {
  private readonly logger = new Logger(ExecutionScheduler.name)
  private inFlight: Promise<unknown> | null = null
  private stopping = false

  @Cron('*/10 * * * * *')
  async tick() {
    // Um ciclo mais longo que 10 s não pode se sobrepor ao próximo: o tique é pulado, não enfileirado.
    if (this.stopping || this.inFlight || envBool('DISABLE_EXECUTION_RUNNER', false)) return
    const run = this.runner.runOnce()
    this.inFlight = run
    try {
      await run
    } finally {
      if (this.inFlight === run) this.inFlight = null
    }
  }

  constructor(private readonly runner: ExecutionRunner) {}

  /**
   * Graceful shutdown: no new cycle starts and the cycle already running is awaited, so it never writes (timeline,
   * metrics, outbox) after the application reported it was closed. Bounded so a stuck cycle cannot block shutdown.
   */
  async onModuleDestroy() {
    this.stopping = true
    const pending = this.inFlight
    if (!pending) return
    let timer: NodeJS.Timeout | undefined
    const timedOut = await Promise.race([
      pending.then(() => false, () => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), EXECUTION_SHUTDOWN_WAIT_MS) }),
    ])
    if (timer) clearTimeout(timer)
    if (timedOut) this.logger.warn({ event: 'execution_scheduler_shutdown_timeout', waitedMs: EXECUTION_SHUTDOWN_WAIT_MS })
  }
}
