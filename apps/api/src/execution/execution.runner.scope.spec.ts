import { COMMERCIAL_BLOCK_RECHECK_MS, ExecutionRunner } from './execution.runner'

/**
 * C8 PR3-3B-7 — explicit organization scope of ExecutionRunner.runOnce. Without scope (internal
 * scheduler) the cycle still covers every organization; with scope only that organization is
 * processed, once, without reading the global organization list and without the cooldown bypass.
 */
function build(candidatesByOrg: Record<string, Array<{ orgId: string; actionId: string }>>, modes: Array<{ orgId: string; mode: string }> = [], defaultMode = 'automatic', withoutRight: string[] = [], limits = { executions: 50, candidates: 1000 }) {
  const prisma: any = {
    organization: { findMany: jest.fn(async () => Object.keys(candidatesByOrg).map((id) => ({ id }))) },
    organizationExecutionConfig: { findMany: jest.fn(async () => modes) },
  }
  const config: any = { getMaxExecutionsPerCycle: () => limits.executions, getMaxCandidatesPerCycle: () => limits.candidates, getCycleDelayMs: () => 0, getDefaultMode: () => defaultMode }
  const commercial: any = {
    canUseFeatureBatch: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, withoutRight.includes(id) ? { allowed: false, reasonCode: 'feature_not_in_plan' } : { allowed: true }]))),
  }
  const runner = new ExecutionRunner(prisma, {} as any, config, {} as any, {} as any, {} as any, {} as any, commercial, { pruneIdle: jest.fn().mockResolvedValue(0) } as any)
  ;(runner as any).logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn(), debug: jest.fn() }
  const load = jest.spyOn(runner as any, 'loadActionCandidates').mockImplementation(async (orgId: any) =>
    (candidatesByOrg[orgId] ?? []).map((c) => ({ ...c, priority: 'medium', entityId: `e-${c.actionId}`, decisionId: 'd', intent: 'i' })),
  )
  const process = jest.spyOn(runner as any, 'processCandidate').mockImplementation(async () => 'executed')
  return { runner, prisma, load, process, commercial, withoutRight }
}

const PLATFORM = {
  'org-a': [{ orgId: 'org-a', actionId: 'a1' }, { orgId: 'org-a', actionId: 'a2' }],
  'org-b': [{ orgId: 'org-b', actionId: 'b1' }],
  'org-c': [{ orgId: 'org-c', actionId: 'c1' }],
}

describe('ExecutionRunner.runOnce organization scope', () => {
  it('without scope (scheduler): every organization is listed and processed once, override passes through', async () => {
    const { runner, prisma, load, process } = build(PLATFORM)
    const result: any = await runner.runOnce({ overrideCooldown: true })
    expect(prisma.organization.findMany).toHaveBeenCalledTimes(1)
    expect(load.mock.calls.map((c) => c[0])).toEqual(['org-a', 'org-b', 'org-c'])
    expect(result).toMatchObject({ orgs: 3, totalCandidates: 4, executed: 4 })
    expect(process.mock.calls.every((c: any[]) => c[1].overrideCooldown === true)).toBe(true)
  })

  it('with scope: never reads the organization list and processes only that organization, once', async () => {
    const { runner, prisma, load, process } = build(PLATFORM)
    const result: any = await runner.runOnce({ scope: { orgId: 'org-a' } })
    expect(prisma.organization.findMany).not.toHaveBeenCalled()
    expect(load.mock.calls.map((c) => c[0])).toEqual(['org-a'])
    expect(process.mock.calls.map((c: any[]) => c[0].orgId)).toEqual(['org-a', 'org-a'])
    // Counters cover org-a only; `orgs` is the processed scope (1), never the platform total.
    expect(result).toMatchObject({ orgs: 1, totalCandidates: 2, executed: 2, failed: 0 })
  })

  it('with scope: a candidate of another organization is dropped before processing (defense in depth)', async () => {
    const { runner, process } = build({ 'org-a': [{ orgId: 'org-a', actionId: 'a1' }, { orgId: 'org-b', actionId: 'leak' }] })
    const result: any = await runner.runOnce({ scope: { orgId: 'org-a' } })
    expect(process.mock.calls.map((c: any[]) => c[0].actionId)).toEqual(['a1'])
    expect(result).toMatchObject({ orgs: 1, totalCandidates: 1, executed: 1 })
  })

  it('with scope: the cooldown bypass is ignored even when requested', async () => {
    const { runner, process } = build(PLATFORM)
    await runner.runOnce({ scope: { orgId: 'org-a' }, overrideCooldown: true })
    expect(process).toHaveBeenCalled()
    expect(process.mock.calls.every((c: any[]) => c[1].overrideCooldown === false)).toBe(true)
  })

  it.each([[''], ['   '], [undefined], [null]])('an invalid scope orgId (%p) is refused before any work', async (orgId) => {
    const { runner, prisma, load } = build(PLATFORM)
    await expect(runner.runOnce({ scope: { orgId: orgId as any } })).rejects.toThrow('Escopo de organização inválido')
    expect(prisma.organization.findMany).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
  })

  it('F2 · Lote 11: the scheduled cycle skips organizations in manual mode (configured or default) in one query', async () => {
    const { runner, prisma, load } = build(PLATFORM, [{ orgId: 'org-a', mode: 'manual' }, { orgId: 'org-b', mode: 'automatic' }], 'manual')
    const result: any = await runner.runOnce()
    expect(prisma.organizationExecutionConfig.findMany).toHaveBeenCalledTimes(1)
    // org-a é manual por configuração; org-c herda o padrão manual; org-b é automática.
    expect(load.mock.calls.map((c) => c[0])).toEqual(['org-b'])
    expect(result).toMatchObject({ orgs: 1, manualOrgsSkipped: 2 })
  })

  it('F2 · Lote 11: a scoped run still processes a manual organization (explicit request)', async () => {
    const { runner, prisma, load } = build(PLATFORM, [{ orgId: 'org-a', mode: 'manual' }], 'manual')
    await runner.runOnce({ scope: { orgId: 'org-a' } })
    expect(prisma.organizationExecutionConfig.findMany).not.toHaveBeenCalled()
    expect(load.mock.calls.map((c) => c[0])).toEqual(['org-a'])
  })
})

describe('ExecutionRunner.runOnce em escala (TL-04)', () => {
  afterEach(() => jest.useRealTimers())
  const visited = (load: jest.SpyInstance) => load.mock.calls.map((c) => c[0])

  /** Banco de mentira que respeita `gt`, ordem e `take`. */
  function platform(total: number, limits?: { executions: number; candidates: number }, candidatesPerOrg = 1) {
    const ids = Array.from({ length: total }, (_, i) => `org-${String(i).padStart(4, '0')}`)
    const built = build(Object.fromEntries(ids.map((id) => [id, Array.from({ length: candidatesPerOrg }, (_, i) => ({ orgId: id, actionId: `a${i}` }))])), [], 'automatic', [], limits)
    built.prisma.organization.findMany.mockImplementation(async ({ where, take }: any = {}) =>
      ids.filter((id) => !where || id > where.id.gt).slice(0, take).map((id) => ({ id })))
    return { ...built, ids }
  }

  it('mais de 200 empresas: todas são atendidas, uma página por ciclo, e a volta recomeça', async () => {
    const { runner, load, process, ids } = platform(450)
    process.mockResolvedValue('blocked')
    for (let i = 0; i < 3; i += 1) await runner.runOnce()
    expect(visited(load)).toEqual(ids)
    await runner.runOnce()
    expect(visited(load)[450]).toBe(ids[0])
  })

  it('empresa que esgota o limite do ciclo não segura as demais', async () => {
    const { runner, load, ids } = platform(3, { executions: 5, candidates: 1000 }, 10)
    for (let i = 0; i < 4; i += 1) await runner.runOnce()
    expect(visited(load)).toEqual([ids[0], ids[1], ids[2], ids[0]])
  })

  it('tentativa que falha também gasta o limite do ciclo', async () => {
    const { runner, process } = platform(3, { executions: 5, candidates: 1000 }, 10)
    process.mockImplementation(async (_c: any, options: any) => { options.counters.attempts += 1; return 'failed' })
    expect(await runner.runOnce()).toMatchObject({ failed: 5, executed: 0 })
  })

  it('candidatos bloqueados têm teto por ciclo', async () => {
    const { runner, process } = platform(3, { executions: 5, candidates: 12 }, 10)
    process.mockResolvedValue('blocked')
    expect(await runner.runOnce()).toMatchObject({ blocked: 12 })
  })

  it('bloqueados do começo da lista não impedem que o fim dela seja avaliado', async () => {
    const { runner, process } = platform(1, { executions: 50, candidates: 4 }, 10)
    process.mockResolvedValue('blocked')
    for (let i = 0; i < 4; i += 1) await runner.runOnce()
    const order = process.mock.calls.map((c: any[]) => c[0].actionId)
    // Uma volta inteira antes de repetir; a última visita da volta completa o limite com os primeiros da lista.
    expect(order).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a0', 'a1', 'a0', 'a1', 'a2', 'a3'])
  })

  it('sem o direito no plano, os candidatos são lidos uma vez por janela; contratar libera no ciclo seguinte', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z'), advanceTimers: true })
    const { runner, load, process, commercial, withoutRight } = build(PLATFORM, [], 'automatic', ['org-a'])
    process.mockResolvedValue('blocked')
    await runner.runOnce()
    expect(await runner.runOnce()).toMatchObject({ commercialOrgsSkipped: 1 })
    expect(visited(load).filter((id) => id === 'org-a')).toHaveLength(1)
    expect(commercial.canUseFeatureBatch).toHaveBeenCalledTimes(2)
    jest.setSystemTime(Date.now() + COMMERCIAL_BLOCK_RECHECK_MS)
    await runner.runOnce()
    expect(visited(load).filter((id) => id === 'org-a')).toHaveLength(2)
    withoutRight.length = 0
    await runner.runOnce()
    expect(visited(load).filter((id) => id === 'org-a')).toHaveLength(3)
  })

  it('erro em uma empresa não para as outras; falha geral encerra o ciclo; no escopo, o erro aparece', async () => {
    const { runner, load, ids } = platform(5)
    const original = load.getMockImplementation()!
    load.mockImplementation(async (id: any) => { if (id === ids[1]) throw new Error('boom'); return original(id) })
    expect(await runner.runOnce()).toMatchObject({ executed: 4, orgErrors: 1 })
    await expect(runner.runOnce({ scope: { orgId: ids[1] } })).rejects.toThrow('boom')
    load.mockRejectedValue(new Error('banco fora'))
    load.mockClear()
    await expect(runner.runOnce()).rejects.toThrow('banco fora')
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('ciclo manual e automático ao mesmo tempo não misturam os motivos de bloqueio', async () => {
    const { runner, process } = build(PLATFORM)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    process.mockImplementation(async (c: any, options: any) => {
      options.counters.blockedReasons.set(`motivo-${c.orgId}`, 1)
      if (c.orgId === 'org-b') await gate
      return 'blocked'
    })
    const global = runner.runOnce()
    const scoped: any = await runner.runOnce({ scope: { orgId: 'org-a' } })
    release()
    await global
    expect(scoped.blockedByReason).toEqual({ 'motivo-org-a': 1 })
  })
})
