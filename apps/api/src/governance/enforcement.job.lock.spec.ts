import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ENFORCEMENT_LOCK_KEY, EnforcementJob } from './enforcement.job'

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
})
