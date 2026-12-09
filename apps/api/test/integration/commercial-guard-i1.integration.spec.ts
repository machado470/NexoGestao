import { INestApplication, ValidationPipe } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { PlanName } from '@prisma/client'
import { randomUUID } from 'crypto'
import request from 'supertest'
import { AppModule } from '../../src/app.module'
import { COMMERCIAL_MODULE_DENIAL_CODE } from '../../src/common/commercial/commercial-access-decision'
import { COMMERCIAL_ENFORCEMENT_STAGE, type CommercialEnforcementStage } from '../../src/common/commercial/commercial-entitlements'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialModuleInterceptor } from '../../src/common/commercial/commercial-module.interceptor'
import { aggregateShadowSummaries } from '../../src/common/commercial/commercial-shadow-aggregate'
import { CommercialShadowRecorder } from '../../src/common/commercial/commercial-shadow-recorder'
import { EnforcementScheduler } from '../../src/governance/enforcement.scheduler'
import { EnforcementJob } from '../../src/governance/enforcement.job'
import { PrismaService } from '../../src/prisma/prisma.service'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote J — etapa I-1 na aplicação completa (`AppModule`), em PostgreSQL real.
 *
 * A guarda comercial está registrada com o estágio `off`. Prova:
 * 1. nenhuma recusa comercial e nenhuma consulta de direitos (nem registro) em `off`, mesmo para uma
 *    organização `MODULAR_ENFORCED` sem os módulos da rota;
 * 2. respostas idênticas às da aplicação sem a guarda (rollback da I-1: remover o registro);
 * 3. RBAC antes do comercial: papel sem permissão recebe a recusa do RBAC, nunca a comercial;
 * 4. o registro é efetivo: o mesmo `AppModule`, com a guarda em `enforce` só neste teste, recusa com o
 *    contrato comercial, e o legado continua com acesso integral;
 * 5. rollback do estágio: de volta a `off`, tudo volta a passar.
 * 6. Lote N — rollback da I-4 (`shadow` → `off`): a sombra não muda nenhuma resposta e registra as
 *    decisões (o aceite agregado pelos logs as enxerga); de volta a `off`, respostas idênticas, nenhuma
 *    consulta de direitos e nenhum registro.
 */
describeRealIntegration('Guarda comercial registrada em off (Lote J, I-1) / PostgreSQL real', () => {
  jest.setTimeout(180000)
  const previous = { operational: process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE, whatsapp: process.env.DISABLE_WHATSAPP_SCHEDULE }
  const orgs = { modular: randomUUID(), legacy: randomUUID() }
  const users = { admin: randomUUID(), viewer: randomUUID(), legacyAdmin: randomUUID() }
  const apps: INestApplication[] = []
  let db: PrismaService
  let auth: Record<keyof typeof users, Record<string, string>>

  /**
   * O FREE modular não tem `financeiro` nem `whatsapp`. `/finance/charges` é da gestão de serviços
   * (recebimento pela OS, Lote F) e `/finance/charges/stats` é relatório do `financeiro`.
   */
  const probes = [
    { user: 'admin', path: '/finance/charges' },
    { user: 'admin', path: '/finance/charges/stats' },
    { user: 'admin', path: '/whatsapp/conversations' },
    { user: 'admin', path: '/customers' },
    { user: 'viewer', path: '/finance/charges' },
    { user: 'viewer', path: '/whatsapp/conversations' },
    { user: 'legacyAdmin', path: '/finance/charges' },
    { user: 'legacyAdmin', path: '/whatsapp/conversations' },
  ] as const

  type Variant = 'registered' | 'unregistered' | CommercialEnforcementStage
  async function boot(variant: Variant) {
    // Pool pequeno só nas aplicações deste teste (o Prisma lê a URL ao construir o cliente): a suíte de
    // integração inteira divide o mesmo PostgreSQL, e esta prova sobe várias aplicações completas.
    const url = process.env.DATABASE_URL!
    const limited = new URL(url)
    limited.searchParams.set('connection_limit', '2')
    process.env.DATABASE_URL = limited.toString()
    try {
      return await compileAndInit(variant)
    } finally {
      process.env.DATABASE_URL = url
    }
  }

  async function compileAndInit(variant: Variant) {
    let builder = Test.createTestingModule({ imports: [AppModule] })
    if (variant === 'unregistered') {
      // Equivale à aplicação antes da I-1: nenhum efeito do interceptor.
      builder = builder.overrideProvider(CommercialModuleInterceptor).useValue({ intercept: (_context: unknown, next: { handle: () => unknown }) => next.handle() })
    } else if (variant !== 'registered') {
      // Só neste teste: o mesmo provider registrado, com outro estágio, para provar que o registro é efetivo.
      builder = builder.overrideProvider(CommercialModuleInterceptor).useFactory({
        factory: (entitlements: CommercialEntitlementsService, recorder: CommercialShadowRecorder) => new CommercialModuleInterceptor(entitlements, recorder, variant),
        inject: [CommercialEntitlementsService, CommercialShadowRecorder],
      })
    }
    const module = await builder.compile()
    const app = module.createNestApplication({ logger: false })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    await app.init()
    return app
  }

  /**
   * Fecha a aplicação e o pool do Prisma: `PrismaService` não desconecta no `close()`, e cada aplicação
   * abre um pool próprio. Sem isso, as variantes deste teste esgotariam as conexões das suítes seguintes.
   */
  async function shutdown(app: INestApplication) {
    try {
      await app.get(PrismaService).$disconnect()
    } finally {
      await app.close()
    }
  }

  /** Variantes sobem, respondem e fecham na hora: no máximo duas aplicações abertas. */
  async function withApp<T>(variant: Variant, fn: (app: INestApplication) => Promise<T>): Promise<T> {
    const app = await boot(variant)
    try {
      return await fn(app)
    } finally {
      await shutdown(app)
    }
  }

  async function probe(app: INestApplication) {
    const out: Array<{ key: string; status: number; code: unknown; body: string }> = []
    for (const { user, path } of probes) {
      const res = await request(app.getHttpServer()).get(path).set(auth[user])
      // Instantes de avaliação mudam entre chamadas; o resto do corpo é comparado literalmente.
      const body = res.status < 400 ? JSON.stringify(res.body).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<instante>') : ''
      out.push({ key: `${user} GET ${path}`, status: res.status, code: res.body?.code ?? res.body?.error?.code, body })
    }
    return out
  }

  beforeAll(async () => {
    process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE = 'true'
    process.env.DISABLE_WHATSAPP_SCHEDULE = '1'
    const app = await boot('registered')
    apps.push(app)
    db = app.get(PrismaService)
    const plan = await db.plan.upsert({ where: { name: PlanName.FREE }, update: {}, create: { name: PlanName.FREE, priceCents: 0, displayName: 'FREE' } })
    const period = { currentPeriodStart: new Date(Date.now() - 86_400_000), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) }
    for (const [label, id] of Object.entries(orgs)) {
      await db.organization.create({ data: { id, name: `Lote J ${label}`, slug: `lote-j-${id.slice(0, 8)}` } })
      await db.subscription.create({ data: { orgId: id, planId: plan.id, status: 'ACTIVE', ...period } })
    }
    // Piloto modular pela função oficial (Lote G); o outro fica no legado herdado.
    await db.$queryRaw`SELECT "commercial_append_policy_snapshot"(${orgs.modular}, 'MODULAR_ENFORCED', 'LOTE-J/i1-qa', 'POLICY_CHANGED')`
    const seed = [
      { id: users.admin, orgId: orgs.modular, role: 'ADMIN' },
      { id: users.viewer, orgId: orgs.modular, role: 'VIEWER' },
      { id: users.legacyAdmin, orgId: orgs.legacy, role: 'ADMIN' },
    ] as const
    const jwt = new JwtService({ secret: process.env.JWT_SECRET })
    auth = {} as typeof auth
    for (const user of seed) {
      await db.user.create({ data: { id: user.id, orgId: user.orgId, email: `${user.id}@test.invalid`, role: user.role, active: true, emailVerifiedAt: new Date() } })
      const personId = randomUUID()
      await db.person.create({ data: { id: personId, orgId: user.orgId, userId: user.id, name: `Lote J ${user.role}`, role: 'TECH' } })
      const key = (Object.keys(users) as Array<keyof typeof users>).find((k) => users[k] === user.id)!
      auth[key] = { Authorization: `Bearer ${jwt.sign({ sub: user.id, orgId: user.orgId, role: user.role, personId, sessionVersion: 0 })}` }
    }
  }, 300000)

  afterAll(async () => {
    try {
      if (db) {
        const ids = Object.values(orgs)
        const where = { orgId: { in: ids } }
        await db.auditEvent.deleteMany({ where })
        await db.timelineEvent.deleteMany({ where })
        await db.person.deleteMany({ where })
        await db.user.deleteMany({ where })
        await db.subscription.deleteMany({ where })
        await db.organization.deleteMany({ where: { id: { in: ids } } })
      }
    } finally {
      for (const app of apps.reverse()) await shutdown(app)
      for (const [key, value] of [['DISABLE_OPERATIONAL_STATE_SCHEDULE', previous.operational], ['DISABLE_WHATSAPP_SCHEDULE', previous.whatsapp]] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('a guarda real está registrada no AppModule e o estágio versionado é off', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    const interceptor = apps[0].get(CommercialModuleInterceptor)
    expect(interceptor).toBeInstanceOf(CommercialModuleInterceptor)
    expect((interceptor as unknown as { stage: string }).stage).toBe('off')
  })

  it('off: nenhuma recusa comercial, nenhuma consulta de direitos e nenhum registro', async () => {
    const app = apps[0]
    const resolve = jest.spyOn(app.get(CommercialEntitlementsService), 'resolve')
    const recorder = app.get(CommercialShadowRecorder)
    const record = jest.spyOn(recorder, 'record')
    const results = await probe(app)
    expect(results.filter((r) => r.code === COMMERCIAL_MODULE_DENIAL_CODE)).toEqual([])
    // Organização modular sem financeiro/WhatsApp acessa normalmente: o acesso integral continua.
    for (const key of ['admin GET /finance/charges', 'admin GET /finance/charges/stats', 'admin GET /whatsapp/conversations', 'admin GET /customers', 'legacyAdmin GET /finance/charges']) {
      expect(results.find((r) => r.key === key)?.status).toBe(200)
    }
    expect(resolve).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(recorder.snapshot()).toMatchObject({ evaluated: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0 })
    resolve.mockRestore()
    record.mockRestore()
  })

  it('Lote N: o motor de governança existe no AppModule, mas o agendador dele não está registrado', () => {
    expect(apps[0].get(EnforcementJob, { strict: false })).toBeInstanceOf(EnforcementJob)
    expect(() => apps[0].get(EnforcementScheduler, { strict: false })).toThrow()
  })

  it('RBAC primeiro: papel sem permissão recebe a recusa do RBAC, nunca a comercial', async () => {
    const runs = [await probe(apps[0]), await withApp('enforce', probe)]
    for (const results of runs) {
      for (const key of ['viewer GET /finance/charges', 'viewer GET /whatsapp/conversations']) {
        const result = results.find((r) => r.key === key)!
        expect(result.status).toBe(403)
        expect(result.code).not.toBe(COMMERCIAL_MODULE_DENIAL_CODE)
      }
    }
  })

  it('rollback da I-1: respostas idênticas às da aplicação sem a guarda registrada', async () => {
    const registered = await probe(apps[0])
    const unregistered = await withApp('unregistered', probe)
    expect(registered).toEqual(unregistered)
  })

  it('registro efetivo (enforce só no teste) e rollback do estágio para off', async () => {
    const denied = await withApp('enforce', probe)
    const byKey = (key: string) => denied.find((r) => r.key === key)!
    expect(byKey('admin GET /finance/charges/stats')).toMatchObject({ status: 403, code: COMMERCIAL_MODULE_DENIAL_CODE })
    expect(byKey('admin GET /finance/charges').status).toBe(200) // recebimento pela OS continua sem o financeiro
    expect(byKey('admin GET /whatsapp/conversations')).toMatchObject({ status: 403, code: COMMERCIAL_MODULE_DENIAL_CODE })
    expect(byKey('admin GET /customers').status).toBe(200)
    expect(byKey('legacyAdmin GET /finance/charges').status).toBe(200)
    expect(byKey('legacyAdmin GET /whatsapp/conversations').status).toBe(200)

    const rolledBack = await withApp('off', probe)
    expect(rolledBack.filter((r) => r.code === COMMERCIAL_MODULE_DENIAL_CODE)).toEqual([])
    expect(rolledBack).toEqual(await probe(apps[0]))
  })

  it('Lote N: rollback da I-4 (shadow → off): sombra não muda respostas e registra; off volta ao silêncio', async () => {
    const baseline = await probe(apps[0])
    const lines: unknown[] = []
    const shadow = await withApp('shadow', async (app) => {
      const recorder = app.get(CommercialShadowRecorder)
      const logger = (recorder as unknown as { logger: Record<'log' | 'warn' | 'error', (line: string) => void> }).logger
      for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(logger, level).mockImplementation((line: string) => void lines.push(JSON.parse(line)))
      const results = await probe(app)
      recorder.onApplicationShutdown() // resumo final explícito (o app de teste fecha com os ganchos ligados)
      return { results, snapshot: recorder.snapshot() }
    })
    // Sombra: nenhuma resposta muda em relação a off (nem para a organização modular sem os módulos).
    expect(shadow.results).toEqual(baseline)
    // ... mas as decisões existem: recusas projetadas da organização modular e decisões protegidas do legado.
    expect(shadow.snapshot).toMatchObject({ wouldDeny: 2, denied: 0, resolutionFailures: 0 })
    expect(shadow.snapshot.protectedDecisions).toBeGreaterThan(0)
    const report = aggregateShadowSummaries(lines, { stage: 'shadow', minDays: 0 })
    expect(report.totals).toMatchObject({ wouldDeny: 2, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 1 })
    expect(report.stage1.failures).toEqual(['recusa_projetada_na_etapa_1']) // há piloto modular neste teste

    const rolledBack = await withApp('off', async (app) => {
      const resolve = jest.spyOn(app.get(CommercialEntitlementsService), 'resolve')
      const record = jest.spyOn(app.get(CommercialShadowRecorder), 'record')
      const results = await probe(app)
      return { results, resolveCalls: resolve.mock.calls.length, recordCalls: record.mock.calls.length }
    })
    expect(rolledBack.results).toEqual(baseline)
    expect(rolledBack).toMatchObject({ resolveCalls: 0, recordCalls: 0 })
  })
})
