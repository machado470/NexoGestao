import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ENFORCEMENT_LOCK_KEY, ENFORCEMENT_RUN_LOG_EVENT, EnforcementJob } from './enforcement.job'

/**
 * Lote M — a trava do motor de governança é de transação, numa única sessão (ver `enforcement.job.ts`).
 * A prova em banco real está em `test/integration/governance-enforcement-lock-postgres.integration.spec.ts`.
 */
const SOURCE = readFileSync(path.join(__dirname, 'enforcement.job.ts'), 'utf8')
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

function fakePrisma(locked: boolean) {
  const queries: string[] = []
  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      queries.push(strings.join('?'))
      return [{ locked }]
    }),
  }
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>, options: unknown) => fn(tx)),
    organization: { findMany: jest.fn(async () => []) },
  }
  return { prisma, tx, queries }
}

describe('EnforcementJob: trava na mesma sessão', () => {
  it('só usa a trava de transação; nenhuma trava ou liberação de sessão avulsa', () => {
    expect(ENFORCEMENT_LOCK_KEY).toBe(910077)
    expect(CODE).toContain('pg_try_advisory_xact_lock')
    expect(CODE).not.toMatch(/pg_try_advisory_lock\b|pg_advisory_lock\b|pg_advisory_unlock/)
    expect(CODE).not.toContain('$queryRawUnsafe')
  })

  it('pega a trava na transação e executa o trabalho dentro dela', async () => {
    const { prisma, queries } = fakePrisma(true)
    const job = new EnforcementJob(prisma as any, {} as any, {} as any)
    await expect(job.run()).resolves.toBe('executed')
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({ maxWait: expect.any(Number), timeout: expect.any(Number) })
    expect(queries).toEqual([expect.stringContaining('pg_try_advisory_xact_lock(?::bigint)')])
    expect(prisma.organization.findMany).toHaveBeenCalledTimes(1)
  })

  it('trava ocupada: não executa nada e informa a execução pulada', async () => {
    const { prisma } = fakePrisma(false)
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      await expect(new EnforcementJob(prisma as any, {} as any, {} as any).run()).resolves.toBe('skipped_locked')
      expect(prisma.organization.findMany).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('lock já está em uso'))
    } finally {
      log.mockRestore()
    }
  })

  it('erro no trabalho é repassado (a transação desfeita solta a trava)', async () => {
    const { prisma } = fakePrisma(true)
    prisma.organization.findMany.mockRejectedValueOnce(new Error('falha'))
    await expect(new EnforcementJob(prisma as any, {} as any, {} as any).run()).rejects.toThrow('falha')
  })

  it('limite da transação: ENFORCEMENT_LOCK_MAX_MS, com padrão de 15 minutos', async () => {
    const previous = process.env.ENFORCEMENT_LOCK_MAX_MS
    try {
      delete process.env.ENFORCEMENT_LOCK_MAX_MS
      const a = fakePrisma(true)
      await new EnforcementJob(a.prisma as any, {} as any, {} as any).run()
      expect(a.prisma.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 15 * 60_000 })
      process.env.ENFORCEMENT_LOCK_MAX_MS = '120000'
      const b = fakePrisma(true)
      await new EnforcementJob(b.prisma as any, {} as any, {} as any).run()
      expect(b.prisma.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 120000 })
    } finally {
      if (previous === undefined) delete process.env.ENFORCEMENT_LOCK_MAX_MS
      else process.env.ENFORCEMENT_LOCK_MAX_MS = previous
    }
  })

  it('Lote N: uma linha estruturada por execução (executada, pulada ou com erro), sem dados de organização', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    const runs = () => log.mock.calls.map(([line]) => String(line)).filter((line) => line.includes(ENFORCEMENT_RUN_LOG_EVENT)).map((line) => JSON.parse(line))
    try {
      await new EnforcementJob(fakePrisma(true).prisma as any, {} as any, {} as any).run()
      await new EnforcementJob(fakePrisma(false).prisma as any, {} as any, {} as any).run()
      const failing = fakePrisma(true)
      failing.prisma.organization.findMany.mockRejectedValueOnce(new Error('falha'))
      await expect(new EnforcementJob(failing.prisma as any, {} as any, {} as any).run()).rejects.toThrow('falha')
      expect(runs()).toEqual([
        { event: ENFORCEMENT_RUN_LOG_EVENT, outcome: 'executed', organizations: 0, processed: 0, skippedDebounce: 0, skippedCommercial: 0, durationMs: expect.any(Number) },
        { event: ENFORCEMENT_RUN_LOG_EVENT, outcome: 'skipped_locked', organizations: 0, processed: 0, skippedDebounce: 0, skippedCommercial: 0, durationMs: expect.any(Number) },
        { event: ENFORCEMENT_RUN_LOG_EVENT, outcome: 'failed', organizations: 0, processed: 0, skippedDebounce: 0, skippedCommercial: 0, durationMs: expect.any(Number) },
      ])
    } finally {
      log.mockRestore()
    }
  })
})

/**
 * Lote N — achado: o agendador do motor (`EnforcementScheduler`, a cada 5 min) só está no `JobsModule`, que
 * nenhum módulo importa. Na homologação e na produção o motor não roda sozinho; a trava só é exercida pelos
 * testes. Ligar o agendador muda o comportamento da produção (estados de pessoas e ações corretivas) e é
 * decisão do proprietário. Este teste falha quando alguém o ligar, para a documentação ser revista junto.
 */
describe('EnforcementScheduler: estado registrado no Lote N', () => {
  const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8')

  it('o agendador só está no JobsModule, e o JobsModule não é importado pelo AppModule nem pelo GovernanceModule', () => {
    expect(read('jobs.module.ts')).toContain('EnforcementScheduler')
    expect(read('app.module.ts')).not.toMatch(/JobsModule|EnforcementScheduler/)
    expect(read('governance/governance.module.ts')).not.toMatch(/JobsModule|EnforcementScheduler/)
  })
})
