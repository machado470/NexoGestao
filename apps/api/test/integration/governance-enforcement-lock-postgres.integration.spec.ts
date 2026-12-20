import { PrismaClient } from '@prisma/client'
import { ENFORCEMENT_LOCK_KEY, EnforcementJob } from '../../src/governance/enforcement.job'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote M — trava consultiva do motor de governança (`EnforcementJob`, chave 910077) em PostgreSQL real.
 *
 * Defeito anterior: a trava de sessão era pega e solta em consultas avulsas do pool; a liberação podia cair
 * em outra conexão e a trava ficava presa, pulando as execuções seguintes. Agora a trava é de transação e
 * fica numa única sessão durante a execução. Este teste prova, observando o próprio banco (`pg_locks`):
 * 1. aquisição e liberação na mesma sessão, que segura a trava dentro de uma transação aberta;
 * 2. execuções em sequência nunca deixam trava (pool com várias conexões, onde o defeito aparecia);
 * 3. concorrência entre instâncias (clientes separados) e dentro de uma instância: uma só executa;
 * 4. recuperação: erro no trabalho, queda da conexão da trava e tempo esgotado soltam a trava;
 * 5. convivência com a versão anterior (trava de sessão na mesma chave) durante a troca de versão.
 *
 * O trabalho do motor é substituído por uma lista de organizações controlada pelo teste: aqui só importa a
 * trava. O motor completo é coberto pelas suítes de governança e pela integração da I-2.
 */
describeRealIntegration('Trava do motor de governança (Lote M) / PostgreSQL real', () => {
  jest.setTimeout(120000)
  const env = ['ENFORCEMENT_LOCK_HOLD_MS', 'ENFORCEMENT_LOCK_MAX_MS'] as const
  const previous = Object.fromEntries(env.map((key) => [key, process.env[key]]))
  const clients: PrismaClient[] = []
  let observer: PrismaClient

  function client(connectionLimit: number) {
    const url = new URL(process.env.DATABASE_URL!)
    url.searchParams.set('connection_limit', String(connectionLimit))
    const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } })
    clients.push(prisma)
    return prisma
  }

  /** Instância do motor sobre `prisma`, com a lista de organizações controlada pelo teste. */
  function instance(prisma: PrismaClient, findMany: jest.Mock = jest.fn(async () => [])) {
    const facade = { $transaction: prisma.$transaction.bind(prisma), organization: { findMany } }
    return { job: new EnforcementJob(facade as any, {} as any, {} as any), findMany }
  }

  /** Sessões que seguram a trava, segundo o banco. */
  const holders = () =>
    observer.$queryRaw<Array<{ pid: number; state: string | null; inTransaction: boolean }>>`
      SELECT l.pid, a.state, (a.xact_start IS NOT NULL) AS "inTransaction"
        FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
       WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
         AND l.classid = 0 AND l.objid = ${ENFORCEMENT_LOCK_KEY}::oid`

  async function waitForHolder() {
    for (let i = 0; i < 100; i++) {
      const rows = await holders()
      if (rows.length) return rows
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error('a trava não foi adquirida')
  }

  beforeAll(async () => {
    observer = client(1)
    await observer.$connect()
    expect(await holders()).toEqual([])
  })

  afterEach(async () => {
    for (const key of env) delete process.env[key]
    expect(await holders()).toEqual([])
  })

  afterAll(async () => {
    for (const key of env) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    await Promise.all(clients.map((c) => c.$disconnect()))
  })

  it('a trava fica numa única sessão, dentro de uma transação, e o banco a solta ao terminar', async () => {
    process.env.ENFORCEMENT_LOCK_HOLD_MS = '600'
    const { job } = instance(client(3))
    const running = job.run()
    const during = await waitForHolder()
    expect(during).toHaveLength(1)
    // Antes da correção, a sessão dona da trava ficava ociosa fora de transação (trava de sessão avulsa).
    expect(during[0].inTransaction).toBe(true)
    await expect(running).resolves.toBe('executed')
    expect(await holders()).toEqual([])
  })

  it('execuções em sequência num pool com várias conexões nunca deixam a trava presa', async () => {
    const { job, findMany } = instance(client(4))
    for (let i = 0; i < 25; i++) {
      await expect(job.run()).resolves.toBe('executed')
      expect(await holders()).toEqual([])
    }
    expect(findMany).toHaveBeenCalledTimes(25)
  })

  it('concorrência: entre duas instâncias e dentro de uma, só uma execução por vez', async () => {
    process.env.ENFORCEMENT_LOCK_HOLD_MS = '800'
    const a = instance(client(3))
    const b = instance(client(3))
    const results = await Promise.all([a.job.run(), b.job.run(), a.job.run(), b.job.run(), a.job.run()])
    expect(results.filter((r) => r === 'executed')).toHaveLength(1)
    expect(results.filter((r) => r === 'skipped_locked')).toHaveLength(4)
    expect(a.findMany.mock.calls.length + b.findMany.mock.calls.length).toBe(1)
    expect(await holders()).toEqual([])
    // Livre de novo: as duas executam em sequência.
    delete process.env.ENFORCEMENT_LOCK_HOLD_MS
    await expect(a.job.run()).resolves.toBe('executed')
    await expect(b.job.run()).resolves.toBe('executed')
  })

  it('recuperação após erro no trabalho: o erro é repassado e a trava é solta', async () => {
    const findMany = jest.fn().mockRejectedValueOnce(new Error('falha simulada')).mockResolvedValue([])
    const { job } = instance(client(3), findMany)
    await expect(job.run()).rejects.toThrow('falha simulada')
    expect(await holders()).toEqual([])
    await expect(job.run()).resolves.toBe('executed')
  })

  it('recuperação após queda da conexão da trava: outra instância assume na hora, nada fica preso', async () => {
    process.env.ENFORCEMENT_LOCK_HOLD_MS = '1500'
    const a = instance(client(3))
    const running = a.job.run()
    const [holder] = await waitForHolder()
    await observer.$queryRaw`SELECT pg_terminate_backend(${holder.pid}::int)`
    for (let i = 0; i < 50 && (await holders()).length; i++) await new Promise((r) => setTimeout(r, 20))
    expect(await holders()).toEqual([])
    delete process.env.ENFORCEMENT_LOCK_HOLD_MS
    await expect(instance(client(2)).job.run()).resolves.toBe('executed')
    // A execução interrompida termina sem travar nada (o trabalho dela não usa a conexão da trava).
    await running.catch(() => undefined)
    expect(await holders()).toEqual([])
    await expect(a.job.run()).resolves.toBe('executed')
  })

  it('tempo esgotado: o banco solta a trava no limite, e a execução longa termina com aviso', async () => {
    process.env.ENFORCEMENT_LOCK_HOLD_MS = '1200'
    process.env.ENFORCEMENT_LOCK_MAX_MS = '300'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { job } = instance(client(3))
      const running = job.run()
      await waitForHolder()
      for (let i = 0; i < 100 && (await holders()).length; i++) await new Promise((r) => setTimeout(r, 20))
      expect(await holders()).toEqual([])
      await expect(running).resolves.toBe('executed')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('depois do limite da trava'))
    } finally {
      warn.mockRestore()
    }
  })

  it('convivência com a versão anterior: trava de sessão na mesma chave bloqueia, e ao terminar a sessão libera', async () => {
    // Instância antiga: trava de sessão numa conexão do próprio pool, como o código anterior fazia.
    const legacy = client(1)
    const [taken] = await legacy.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_lock(${ENFORCEMENT_LOCK_KEY}::bigint) AS locked`
    expect(taken.locked).toBe(true)
    const { job } = instance(client(3))
    await expect(job.run()).resolves.toBe('skipped_locked')
    // A instância antiga encerra (troca de versão): a sessão fecha e o banco solta a trava.
    await legacy.$disconnect()
    for (let i = 0; i < 50 && (await holders()).length; i++) await new Promise((r) => setTimeout(r, 20))
    await expect(job.run()).resolves.toBe('executed')
  })
})
