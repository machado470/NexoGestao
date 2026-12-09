import { HttpException, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'crypto'
import { AppModule } from '../../src/app.module'
import { COMMERCIAL_MODULE_DENIAL_CODE } from '../../src/common/commercial/commercial-access-decision'
import { CommercialAsyncGate } from '../../src/common/commercial/commercial-async-gate'
import { COMMERCIAL_ENFORCEMENT_STAGE, type CommercialEnforcementStage } from '../../src/common/commercial/commercial-entitlements'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialShadowRecorder } from '../../src/common/commercial/commercial-shadow-recorder'
import { buildDefaultPlanCreateData } from '../../src/common/commercial/default-plan-definitions'
import { FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT } from '../../src/finance/financial-report-events'
import { FinancialReportScheduleService } from '../../src/finance/financial-report-schedule'
import { EnforcementJob } from '../../src/governance/enforcement.job'
import { ExecutionRunner } from '../../src/execution/execution.runner'
import { PrismaService } from '../../src/prisma/prisma.service'
import { QueueService } from '../../src/queue/queue.service'
import { WhatsAppService } from '../../src/whatsapp/whatsapp.service'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote K — etapa I-2 na aplicação completa (`AppModule`), em PostgreSQL real.
 *
 * Os três pontos assíncronos (WhatsApp, agenda de relatório financeiro, motor de governança) passam pela
 * porta comercial. Prova:
 * 1. `off` (estágio versionado): tudo segue como antes, sem consulta de direitos nem registro;
 * 2. a porta é efetiva (`enforce` só neste teste): a organização modular sem o módulo é pulada sem gravar
 *    nada, o legado segue, e uma organização nunca afeta a outra;
 * 3. idempotência e retentativas: a mensagem já admitida continua devolvida; o pulo não lança nos fluxos
 *    automáticos (nada para a fila repetir) e o envio pedido por uma pessoa recebe o 403 comercial;
 * 4. rollback do estágio: de volta a `off`, o período pulado é enfileirado exatamente uma vez.
 */
describeRealIntegration('Pontos comerciais assíncronos (Lote K, I-2) / PostgreSQL real', () => {
  jest.setTimeout(240000)
  // Agendadores desligados: o teste chama os pontos diretamente, e um disparo do `@Cron` no meio dele mudaria
  // as contagens (e, no motor de governança, poderia prender a trava consultiva).
  const env = ['DISABLE_OPERATIONAL_STATE_SCHEDULE', 'DISABLE_WHATSAPP_SCHEDULE', 'ENFORCEMENT_DEBOUNCE_SECONDS', 'DISABLE_GOVERNANCE_SCHEDULE', 'DISABLE_FINANCIAL_REPORT_SCHEDULE', 'DISABLE_LEDGER_MONITOR_SCHEDULE'] as const
  const previous = Object.fromEntries(env.map((key) => [key, process.env[key]]))
  const orgs = { modular: randomUUID(), legacy: randomUUID() }
  const ids = Object.values(orgs)
  const keys = { off: `lote-k-off-${orgs.modular}`, enforce: `lote-k-enforce-${orgs.modular}` }
  const fixtures: Record<keyof typeof orgs, { adminId: string; customerId: string; conversationId: string }> = {} as never
  const apps: INestApplication[] = []
  let db: PrismaService
  const tOff = new Date()
  const tEnforce = new Date(tOff.getTime() + 86_400_000) // período diário seguinte

  type Variant = 'registered' | CommercialEnforcementStage
  async function boot(variant: Variant) {
    // Pool pequeno: a suíte de integração divide o mesmo PostgreSQL (mesmo padrão do Lote J).
    const url = process.env.DATABASE_URL!
    const limited = new URL(url)
    limited.searchParams.set('connection_limit', '2')
    process.env.DATABASE_URL = limited.toString()
    try {
      let builder = Test.createTestingModule({ imports: [AppModule] })
      if (variant !== 'registered') {
        builder = builder.overrideProvider(CommercialAsyncGate).useFactory({
          factory: (entitlements: CommercialEntitlementsService, recorder: CommercialShadowRecorder) => new CommercialAsyncGate(entitlements, recorder, variant),
          inject: [CommercialEntitlementsService, CommercialShadowRecorder],
        })
      }
      const app = (await builder.compile()).createNestApplication({ logger: false })
      await app.init()
      // Nenhum job real de envio: a fila é observada, não usada.
      const queue = app.get(QueueService)
      jest.spyOn(queue, 'reserveWhatsAppAdmission').mockResolvedValue(undefined)
      jest.spyOn(queue, 'addJob').mockResolvedValue(undefined as never)
      return app
    } finally {
      process.env.DATABASE_URL = url
    }
  }

  async function shutdown(app: INestApplication) {
    try {
      await app.get(PrismaService).$disconnect()
    } finally {
      await app.close()
    }
  }

  async function withApp<T>(variant: Variant, fn: (app: INestApplication) => Promise<T>): Promise<T> {
    const app = await boot(variant)
    try {
      return await fn(app)
    } finally {
      await shutdown(app)
    }
  }

  /** O banco é compartilhado com outras suítes: agendas e organizações varridas ficam restritas às deste teste. */
  function scope(app: INestApplication) {
    const prisma = app.get(PrismaService)
    const schedules = prisma.financialReportSchedule.findMany.bind(prisma.financialReportSchedule)
    jest.spyOn(prisma.financialReportSchedule, 'findMany').mockImplementation(((args: any) => schedules({ ...args, where: { ...args?.where, orgId: { in: ids } } })) as never)
    const organizations = prisma.organization.findMany.bind(prisma.organization)
    jest.spyOn(prisma.organization, 'findMany').mockImplementation(((args: any) => organizations({ ...args, where: { ...args?.where, id: { in: ids } } })) as never)
    return app
  }

  /**
   * Defeito anterior (registrado no Plano Mestre, fora do escopo): `EnforcementJob` obtém e libera a trava
   * consultiva em consultas separadas do pool do Prisma; quando a liberação cai em outra conexão, a trava
   * fica presa nela e a execução seguinte é ignorada. O teste encerra a conexão que a prende antes de cada
   * execução, para provar a porta comercial sem depender do acaso do pool.
   */
  const releaseLeakedEnforcementLock = () =>
    db.$queryRawUnsafe("SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND objid = 910077 AND pid <> pg_backend_pid()")

  const reports = (orgId: string) => db.operationalOutboxEvent.count({ where: { orgId, eventType: FINANCIAL_REPORT_EVENT } })
  // `GovernanceRun` é um por organização e dia (upsert); cada execução aberta registra um início na linha do tempo.
  const runs = (orgId: string) => db.timelineEvent.count({ where: { orgId, action: 'GOVERNANCE_RUN_STARTED' } })
  const send = (app: INestApplication, org: keyof typeof orgs, messageKey: string = randomUUID()) =>
    app.get(WhatsAppService).enqueueMessage(orgs[org], { conversationId: fixtures[org].conversationId, content: 'Lote K sintético', messageKey })

  beforeAll(async () => {
    process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE = 'true'
    process.env.DISABLE_WHATSAPP_SCHEDULE = '1'
    process.env.ENFORCEMENT_DEBOUNCE_SECONDS = '0'
    process.env.DISABLE_GOVERNANCE_SCHEDULE = '1'
    process.env.DISABLE_FINANCIAL_REPORT_SCHEDULE = '1'
    process.env.DISABLE_LEDGER_MONITOR_SCHEDULE = '1'
    const app = scope(await boot('registered'))
    apps.push(app)
    db = app.get(PrismaService)
    const plan = await db.plan.upsert({ where: { name: 'FREE' }, update: {}, create: buildDefaultPlanCreateData('FREE') })
    const period = { currentPeriodStart: new Date(Date.now() - 86_400_000), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) }
    for (const [label, id] of Object.entries(orgs) as Array<[keyof typeof orgs, string]>) {
      await db.organization.create({ data: { id, name: `Lote K ${label}`, slug: `lote-k-${id.slice(0, 8)}` } })
      await db.subscription.create({ data: { orgId: id, planId: plan.id, status: 'ACTIVE', ...period } })
      const adminId = randomUUID()
      await db.user.create({ data: { id: adminId, orgId: id, email: `${adminId}@test.invalid`, role: 'ADMIN', active: true, emailVerifiedAt: new Date() } })
      await db.person.create({ data: { orgId: id, userId: adminId, name: `Lote K ${label}`, role: 'TECH' } })
      const customer = await db.customer.create({ data: { orgId: id, name: 'Cliente sintético', phone: '11900000000' } })
      const conversation = await db.whatsAppConversation.create({ data: { orgId: id, customerId: customer.id, phone: '+5511900000000' } })
      await db.financialReportSchedule.create({
        data: { orgId: id, enabled: true, frequency: 'DAILY', hourLocal: 7, activeSince: new Date(tOff.getTime() - 5 * 86_400_000), updatedByUserId: adminId },
      })
      await db.financialReportRecipient.create({ data: { orgId: id, userId: adminId, inApp: true, email: false, immediateAlerts: true } })
      fixtures[label] = { adminId, customerId: customer.id, conversationId: conversation.id }
    }
    // Piloto modular pela função oficial (Lote G): FREE modular sem WhatsApp, Financeiro e Governança avançada.
    await db.$queryRaw`SELECT "commercial_append_policy_snapshot"(${orgs.modular}, 'MODULAR_ENFORCED', 'LOTE-K/i2-qa', 'POLICY_CHANGED')`
  }, 300000)

  afterAll(async () => {
    try {
      if (db) {
        const where = { orgId: { in: ids } }
        for (const model of ['operationalOutboxEvent', 'charge', 'financialReportDelivery', 'financialReportRun', 'financialReportRecipient', 'financialReportSchedule', 'governanceRun', 'idempotencyRecord', 'tenantRateLimitBucket', 'whatsAppMessage', 'whatsAppConversation', 'auditEvent', 'timelineEvent', 'customer', 'person', 'user', 'subscription'])
          await (db as any)[model].deleteMany({ where })
        await db.organization.deleteMany({ where: { id: { in: ids } } })
      }
    } finally {
      for (const app of apps.reverse()) await shutdown(app)
      for (const key of env) {
        if (previous[key] === undefined) delete process.env[key]
        else process.env[key] = previous[key]
      }
    }
  })

  it('off: os três pontos seguem como antes, sem consulta de direitos e sem registro', async () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    const app = apps[0]
    expect((app.get(CommercialAsyncGate) as unknown as { stage: string }).stage).toBe('off')
    const resolve = jest.spyOn(app.get(CommercialEntitlementsService), 'resolve')
    const recorder = app.get(CommercialShadowRecorder)
    const record = jest.spyOn(recorder, 'record')

    // Organização modular sem WhatsApp, Financeiro e Governança avançada: acesso integral continua.
    expect(await send(app, 'modular', keys.off)).toMatchObject({ created: true })
    expect(await send(app, 'legacy')).toMatchObject({ created: true })
    expect(await app.get(FinancialReportScheduleService).enqueueDue(tOff)).toMatchObject({ checked: 2, enqueued: 2, commercialSkipped: 0 })
    const before = { modular: await runs(orgs.modular), legacy: await runs(orgs.legacy) }
    // Aplicação própria, fechada em seguida: o `EnforcementJob` obtém e libera a trava consultiva em
    // consultas separadas do pool, e uma liberação em outra conexão deixaria a trava presa até o pool
    // fechar (defeito anterior, registrado no Plano Mestre; fora do escopo deste lote).
    await withApp('registered', async (raw) => {
      const job = scope(raw)
      const offResolve = jest.spyOn(job.get(CommercialEntitlementsService), 'resolve')
      await releaseLeakedEnforcementLock()
      await job.get(EnforcementJob).run()
      expect(offResolve).not.toHaveBeenCalled()
    })
    expect(await runs(orgs.modular)).toBe(before.modular + 1)
    expect(await runs(orgs.legacy)).toBe(before.legacy + 1)

    expect(resolve).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(recorder.snapshot()).toMatchObject({ evaluated: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0 })
    resolve.mockRestore()
    record.mockRestore()
  })

  it('porta efetiva (enforce só no teste): pula a organização modular sem gravar nada; o legado segue', async () => {
    await withApp('enforce', async (raw) => {
      const app = scope(raw)
      const queue = app.get(QueueService)
      const whatsapp = app.get(WhatsAppService)

      // WhatsApp: fluxo automático (OS, agenda, cobrança, filas) é pulado sem lançar, sem reserva e sem mensagem.
      const messagesBefore = await db.whatsAppMessage.count({ where: { orgId: orgs.modular } })
      const skipped = await send(app, 'modular', keys.enforce)
      expect(skipped).toMatchObject({ created: false, message: null, commercialSkipped: { outcome: 'deny', missing: ['whatsapp'] } })
      expect(await db.whatsAppMessage.count({ where: { orgId: orgs.modular } })).toBe(messagesBefore)
      expect(queue.reserveWhatsAppAdmission).not.toHaveBeenCalledWith(orgs.modular)
      expect(queue.addJob).not.toHaveBeenCalled()

      // Telefone novo sem conversa: nem a conversa é criada.
      const conversationsBefore = await db.whatsAppConversation.count({ where: { orgId: orgs.modular } })
      expect(await whatsapp.enqueueMessage(orgs.modular, { toPhone: '+5511922223333', content: 'Lote K sintético', messageKey: randomUUID() })).toMatchObject({ created: false, message: null })
      expect(await db.whatsAppConversation.count({ where: { orgId: orgs.modular } })).toBe(conversationsBefore)

      // Envio pedido por uma pessoa: mesmo contrato da guarda HTTP.
      const manual = await whatsapp.sendManualMessage(orgs.modular, fixtures.modular.adminId, { conversationId: fixtures.modular.conversationId, content: 'manual' }).catch((error) => error)
      expect(manual).toBeInstanceOf(HttpException)
      expect((manual as HttpException).getStatus()).toBe(403)
      expect((manual as HttpException).getResponse()).toMatchObject({ code: COMMERCIAL_MODULE_DENIAL_CODE })
      expect(await db.whatsAppMessage.count({ where: { orgId: orgs.modular } })).toBe(messagesBefore)

      // Idempotência: a mensagem já admitida (em off) continua devolvida, sem nova gravação.
      expect(await send(app, 'modular', keys.off)).toMatchObject({ created: false, message: { messageKey: keys.off } })

      // Legado e isolamento: a outra organização envia normalmente, no mesmo processo.
      expect(await send(app, 'legacy')).toMatchObject({ created: true })
      expect(queue.reserveWhatsAppAdmission).toHaveBeenCalledWith(orgs.legacy)

      // Agenda financeira: modular pulada sem alterar a agenda; legado enfileira o período seguinte.
      const scheduleBefore = await db.financialReportSchedule.findUniqueOrThrow({ where: { orgId: orgs.modular } })
      const reportsBefore = { modular: await reports(orgs.modular), legacy: await reports(orgs.legacy) }
      expect(await app.get(FinancialReportScheduleService).enqueueDue(tEnforce)).toMatchObject({ checked: 2, enqueued: 1, commercialSkipped: 1 })
      expect(await reports(orgs.modular)).toBe(reportsBefore.modular)
      expect(await reports(orgs.legacy)).toBe(reportsBefore.legacy + 1)
      expect(await db.financialReportSchedule.findUniqueOrThrow({ where: { orgId: orgs.modular } })).toEqual(scheduleBefore)

      // Alerta imediato do monitor: pulado sem lançar (nada para o outbox repetir) e sem gerar relatório.
      const service = app.get(FinancialReportScheduleService)
      expect(await service.handle({ orgId: orgs.modular, eventType: LEDGER_MONITOR_EVENT, payload: { periodKey: 'LEDGER:lote-k', kind: 'LEDGER_MONITOR' } } as never)).toEqual({ status: 'COMMERCIAL_SKIPPED' })
      expect(await db.financialReportRun.count({ where: { orgId: orgs.modular } })).toBe(0)

      // Motor de governança: modular pulada sem abrir execução; legado executa.
      const runsBefore = { modular: await runs(orgs.modular), legacy: await runs(orgs.legacy) }
      await releaseLeakedEnforcementLock()
      await app.get(EnforcementJob).run()
      expect(await runs(orgs.modular)).toBe(runsBefore.modular)
      expect(await runs(orgs.legacy)).toBe(runsBefore.legacy + 1)

      // Lote L: o executor de ações não registra sucesso quando a porta pula o WhatsApp; o motivo é um
      // bloqueio esperado (`commercial_module_not_included`), nunca `success` nem falha inesperada.
      const runner = app.get(ExecutionRunner) as unknown as {
        executeCandidate: (candidate: Record<string, unknown>, context: Record<string, unknown>) => Promise<unknown>
        mapExpectedReasonFromError: (error: unknown) => string | null
      }
      const charge = await db.charge.create({ data: { orgId: orgs.modular, customerId: fixtures.modular.customerId, amountCents: 12_300, status: 'OVERDUE', dueDate: new Date(tOff.getTime() - 10 * 86_400_000) } })
      for (const actionId of ['action-send-overdue-charge-reminder', 'action-send-whatsapp-payment-link']) {
        const error = await runner.executeCandidate({ actionId, orgId: orgs.modular, entityId: charge.id, entityType: 'CHARGE', metadata: { amountCents: 12_300 } }, { correlationId: 'lote-l' }).catch((e) => e)
        expect(error).toBeInstanceOf(Error)
        expect(runner.mapExpectedReasonFromError(error)).toBe('commercial_module_not_included')
      }
      expect(await db.whatsAppMessage.count({ where: { orgId: orgs.modular } })).toBe(messagesBefore)

      // Um único registrador (o mesmo da guarda HTTP) contou as recusas, todas do sistema.
      const snapshot = app.get(CommercialShadowRecorder).snapshot()
      expect(snapshot.denied).toBe(8) // WhatsApp (automático, telefone novo, manual, lembrete e link), agenda, monitor, governança
      expect(Object.keys(snapshot.byKey).every((key) => key.includes('ASYNC async:'))).toBe(true)
    })
  })

  it('rollback do estágio: de volta a off, o período pulado é enfileirado exatamente uma vez', async () => {
    const app = apps[0]
    const service = app.get(FinancialReportScheduleService)
    const before = { modular: await reports(orgs.modular), legacy: await reports(orgs.legacy) }
    const ticks = await Promise.all([service.enqueueDue(tEnforce), service.enqueueDue(tEnforce)])
    expect(ticks.reduce((sum, tick) => sum + tick.enqueued, 0)).toBe(1)
    expect(await reports(orgs.modular)).toBe(before.modular + 1)
    expect(await reports(orgs.legacy)).toBe(before.legacy)
    expect((await service.enqueueDue(tEnforce)).enqueued).toBe(0)
    expect(await send(app, 'modular')).toMatchObject({ created: true })
    expect(app.get(CommercialShadowRecorder).snapshot()).toMatchObject({ evaluated: 0, denied: 0 })
  })
})
