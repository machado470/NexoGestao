import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { JwtService } from '@nestjs/jwt'
import { randomUUID } from 'crypto'

import { AppModule } from '../../src/app.module'
import { PrismaService } from '../../src/prisma/prisma.service'
import { DashboardService } from '../../src/dashboard/dashboard.service'
import { OperationalStateScheduler } from '../../src/people/operational-state.scheduler'
import {
  describeRealIntegration,
  REAL_INTEGRATION_ENABLED_MESSAGE,
  REAL_INTEGRATION_SKIP_REASON,
  RUN_REAL_INTEGRATION,
} from './infra-guards'

type WorkflowPrisma = PrismaService & {
  serviceOrder: PrismaService['serviceOrder']
}

if (!RUN_REAL_INTEGRATION) {
  console.warn(`[integration-skip] ${REAL_INTEGRATION_SKIP_REASON}`)
} else {
  console.info(`[integration-run] ${REAL_INTEGRATION_ENABLED_MESSAGE}`)
}


const extractCollection = (payload: any): any[] => {
  const items = payload?.data ?? payload?.items ?? payload
  return Array.isArray(items) ? items : []
}

describeRealIntegration('Canonical Operational Workflow (e2e)', () => {
  // Real infra startup (Postgres/Redis + Prisma retries) can exceed 30s on cold boots.
  jest.setTimeout(90000)
  let app: INestApplication
  let prisma: WorkflowPrisma
  let dashboard: DashboardService
  const previousOperationalStateSchedule = process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE

  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be explicitly configured for integration tests')
  }
  const jwt = new JwtService({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '1h' } })

  const primaryOrgId = randomUUID()
  const secondaryOrgId = randomUUID()
  const primaryPersonId = randomUUID()
  const secondaryPersonId = randomUUID()
  const journeyPersonId = randomUUID()
  const primaryUserId = randomUUID()
  const secondaryUserId = randomUUID()
  const journeyUserId = randomUUID()

  const authFor = (orgId: string, userId: string, personId: string) => {
    const token = jwt.sign({ sessionVersion: 0, sub: userId, role: 'ADMIN', orgId, personId })
    return { Authorization: `Bearer ${token}` }
  }

  beforeAll(async () => {
    // This test invokes the recalculation endpoint explicitly. The global cron
    // can otherwise evaluate both fixtures at a five-minute wall-clock boundary
    // and create legitimate events in the organization expected to stay idle.
    process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE = 'true'
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    await app.init()

    prisma = app.get(PrismaService) as WorkflowPrisma
    dashboard = app.get(DashboardService)

    await prisma.organization.createMany({
      data: [
        { id: primaryOrgId, name: `Workflow Org ${primaryOrgId.slice(0, 8)}`, slug: `wf-${primaryOrgId.slice(0, 8)}` },
        { id: secondaryOrgId, name: `Isolated Org ${secondaryOrgId.slice(0, 8)}`, slug: `wf-${secondaryOrgId.slice(0, 8)}` },
      ],
    })

    await prisma.user.createMany({
      data: [
        {
          id: primaryUserId,
          orgId: primaryOrgId,
          email: `workflow-admin-${primaryUserId}@test.invalid`,
          role: 'ADMIN',
          active: true,
        },
        {
          id: secondaryUserId,
          orgId: secondaryOrgId,
          email: `workflow-admin-${secondaryUserId}@test.invalid`,
          role: 'ADMIN',
          active: true,
        },
        {
          id: journeyUserId,
          orgId: primaryOrgId,
          email: `workflow-payment-admin-${journeyUserId}@test.invalid`,
          role: 'ADMIN',
          active: true,
        },
      ],
    })

    await prisma.person.createMany({
      data: [
        { id: primaryPersonId, orgId: primaryOrgId, userId: primaryUserId, name: 'Operator Main', role: 'TECH' },
        { id: secondaryPersonId, orgId: secondaryOrgId, userId: secondaryUserId, name: 'Operator Isolated', role: 'TECH' },
        { id: journeyPersonId, orgId: primaryOrgId, userId: journeyUserId, name: 'Workflow Payment Operator', role: 'TECH' },
      ],
    })
  })

  afterAll(async () => {
    try {
      if (prisma) {
        const orgIds = [primaryOrgId, secondaryOrgId]

        await prisma.timelineEvent.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.usageMetric.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.auditEvent.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.idempotencyRecord.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.serviceQuoteOrder.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.serviceQuoteApproval.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.serviceQuoteRevision.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.serviceQuote.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.catalogServiceRevision.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.catalogService.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.payment.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.whatsAppMessage.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.whatsAppActionExecution.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.whatsAppConversation.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.whatsAppTemplate.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.whatsAppWebhookEvent.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.charge.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.serviceOrder.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.appointment.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.customer.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.organizationExecutionConfig.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.tenantFeatureOverride.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.subscription.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.person.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.user.deleteMany({ where: { orgId: { in: orgIds } } })
        // Official events can finish persisting while the other tenant rows are
        // being drained, so make the organization deletion the final FK boundary.
        await prisma.timelineEvent.deleteMany({ where: { orgId: { in: orgIds } } })
        await prisma.organization.deleteMany({ where: { id: { in: orgIds } } })
      }
    } finally {
      try {
        if (app) {
          await app.close()
        }
      } finally {
        if (previousOperationalStateSchedule === undefined) {
          delete process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE
        } else {
          process.env.DISABLE_OPERATIONAL_STATE_SCHEDULE = previousOperationalStateSchedule
        }
      }
    }
  })

  it('runs end-to-end operational flow with timeline, finance transitions, risk recalculation, and org isolation', async () => {
    const mainAuth = authFor(primaryOrgId, primaryUserId, primaryPersonId)
    const otherAuth = authFor(secondaryOrgId, secondaryUserId, secondaryPersonId)

    // Exercise a clock tick deterministically: only the explicit HTTP action
    // below may recalculate these fixtures, even at a cron boundary.
    await app.get(OperationalStateScheduler).tick()
    expect(await prisma.timelineEvent.count({ where: { orgId: secondaryOrgId } })).toBe(0)

    // Establish the real, tenant-scoped read-model baseline before any workflow
    // mutation. Dashboard reads are cached by contract, so later reads use the
    // service's public invalidation mechanism rather than reaching into cache internals.
    const baselineMetricsResponse = await request(app.getHttpServer())
      .get('/dashboard/metrics')
      .set(mainAuth)
      .expect(200)
    const baselineAlertsResponse = await request(app.getHttpServer())
      .get('/dashboard/alerts')
      .set(mainAuth)
      .expect(200)
    const baselinePipelineResponse = await request(app.getHttpServer())
      .get('/dashboard/executive-pipeline')
      .set(mainAuth)
      .expect(200)
    const baselineSignalsResponse = await request(app.getHttpServer())
      .get('/internal/operational-signals')
      .set(mainAuth)
      .expect(200)
    const baselineNextBestActionResponse = await request(app.getHttpServer())
      .get('/internal/operational-signals/next-best-action')
      .set(mainAuth)
      .expect(200)

    const baselineMetrics = baselineMetricsResponse.body
    const baselinePipelineVolumes = new Map<string, number>(
      baselinePipelineResponse.body.stages.map((stage: any) => [stage.key, stage.volume]),
    )
    const baselineAlertIds = new Set<string>([
      ...baselineAlertsResponse.body.doneOrdersWithoutCharge.items.map((item: any) => item.id),
      ...baselineAlertsResponse.body.overdueCharges.items.map((item: any) => item.id),
    ])
    const baselineSignalIds = new Set<string>(
      baselineSignalsResponse.body.signals.map((signal: any) => signal.id),
    )
    const baselineNextBestActionEntityId = baselineNextBestActionResponse.body?.entityId ?? null

    // 1) customer
    const createCustomer = await request(app.getHttpServer())
      .post('/customers')
      .set(mainAuth)
      .send({ name: 'Cliente Canônico', phone: '+55 (11) 99999-0000', email: `workflow.${primaryOrgId}@mail.test` })
      .expect(201)

    const customerId = createCustomer.body.id as string
    const customerDb = await prisma.customer.findFirst({ where: { id: customerId, orgId: primaryOrgId } })
    expect(customerDb).toBeTruthy()
    expect(customerDb?.phone).toBe('5511999990000')

    const reloadedCustomer = await request(app.getHttpServer()).get(`/customers/${customerId}`).set(mainAuth).expect(200)
    expect(reloadedCustomer.body.id).toBe(customerId)
    const customerAuditQuery = { action: 'CUSTOMER_CREATED', entityType: 'CUSTOMER', entityId: customerId, actorPersonId: primaryPersonId }
    const customerAudit = await request(app.getHttpServer()).get('/audit/events').query(customerAuditQuery).set(mainAuth).expect(200)
    expect(customerAudit.body.data).toHaveLength(1)
    expect(customerAudit.body.data[0]).toEqual(expect.objectContaining({
      actorUserId: primaryUserId, actorPersonId: primaryPersonId, actorName: 'Operator Main', entityId: customerId,
    }))
    expect(Number.isFinite(Date.parse(customerAudit.body.data[0].createdAt))).toBe(true)
    const foreignAudit = await request(app.getHttpServer()).get('/audit/events').query(customerAuditQuery).set(otherAuth).expect(200)
    expect(foreignAudit.body.data).toHaveLength(0)


    // forged orgId from client must not escape authenticated tenant: rejected (403) before any write
    const forgedCustomerEmail = `forged.${primaryOrgId}@mail.test`
    const forgedCustomerPayload = { name: 'Cliente Forjado', phone: '+55 (11) 98888-0000', email: forgedCustomerEmail }
    const idempotencyBeforeForgedCustomer = await prisma.idempotencyRecord.count({ where: { orgId: { in: [primaryOrgId, secondaryOrgId] } } })
    for (const forgedTenant of [{ orgId: secondaryOrgId }, { organizationId: secondaryOrgId }]) {
      await request(app.getHttpServer())
        .post('/customers')
        .set(mainAuth)
        .send({ ...forgedCustomerPayload, ...forgedTenant })
        .expect(403)
    }
    await request(app.getHttpServer())
      .post('/customers')
      .set(mainAuth)
      .set('x-org-id', secondaryOrgId)
      .send(forgedCustomerPayload)
      .expect(403)
    expect(await prisma.customer.count({ where: { email: forgedCustomerEmail } })).toBe(0)
    expect(await prisma.idempotencyRecord.count({ where: { orgId: { in: [primaryOrgId, secondaryOrgId] } } })).toBe(idempotencyBeforeForgedCustomer)

    // the same request without forged tenant fields is created in the authenticated tenant only
    const forgedCustomer = await request(app.getHttpServer())
      .post('/customers')
      .set(mainAuth)
      .send(forgedCustomerPayload)
      .expect(201)

    const forgedCustomerDb = await prisma.customer.findFirst({ where: { id: forgedCustomer.body.id, orgId: primaryOrgId } })
    expect(forgedCustomerDb).toBeTruthy()
    const forgedCustomerCrossTenant = await prisma.customer.findFirst({ where: { id: forgedCustomer.body.id, orgId: secondaryOrgId } })
    expect(forgedCustomerCrossTenant).toBeNull()

    const customerListMain = await request(app.getHttpServer()).get('/customers').set(mainAuth).expect(200)
    const customerItemsMain = extractCollection(customerListMain.body)
    expect(customerItemsMain.some((item: any) => item.id === customerId)).toBe(true)

    const customerListOther = await request(app.getHttpServer()).get('/customers').set(otherAuth).expect(200)
    const customerItemsOther = extractCollection(customerListOther.body)
    expect(customerItemsOther.some((item: any) => item.id === customerId)).toBe(false)

    // tenant isolation check
    await request(app.getHttpServer()).get(`/customers/${customerId}`).set(otherAuth).expect(404)

    // tenant isolation on update
    await request(app.getHttpServer())
      .patch(`/customers/${customerId}`)
      .set(otherAuth)
      .send({ name: 'Tentativa invasiva' })
      .expect(404)

    // 2) appointment
    const startsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const endsAt = new Date(Date.now() + 90 * 60 * 1000).toISOString()

    const createAppointment = await request(app.getHttpServer())
      .post('/appointments')
      .set(mainAuth)
      .send({ customerId, title: 'Visita técnica', assignedToPersonId: primaryPersonId, startsAt, endsAt })
      .expect(201)

    const appointmentId = createAppointment.body.id as string
    const appointmentDb = await prisma.appointment.findFirst({ where: { id: appointmentId, orgId: primaryOrgId } })
    expect(appointmentDb?.status).toBe('SCHEDULED')
    expect(appointmentDb?.assignedToPersonId).toBe(primaryPersonId)
    expect(createAppointment.body.assignedToPersonId).toBe(primaryPersonId)

    await request(app.getHttpServer())
      .get(`/appointments?assignedToPersonId=${primaryPersonId}`)
      .set(mainAuth)
      .expect(200)
      .expect((res) => {
        const appointmentItems = extractCollection(res.body)
        expect(appointmentItems.some((item: any) => item.id === appointmentId)).toBe(true)
      })

    await request(app.getHttpServer())
      .patch(`/appointments/${appointmentId}`)
      .set(mainAuth)
      .send({ assignedToPersonId: secondaryPersonId, expectedUpdatedAt: createAppointment.body.updatedAt })
      .expect(400)

    const unassignedAppointment = await request(app.getHttpServer())
      .patch(`/appointments/${appointmentId}`)
      .set(mainAuth)
      .send({ assignedToPersonId: null, expectedUpdatedAt: createAppointment.body.updatedAt })
      .expect(200)
    expect(unassignedAppointment.body.assignedToPersonId).toBeNull()

    const reassignedAppointment = await request(app.getHttpServer())
      .patch(`/appointments/${appointmentId}`)
      .set(mainAuth)
      .send({ assignedToPersonId: primaryPersonId, expectedUpdatedAt: unassignedAppointment.body.updatedAt })
      .expect(200)
    expect(reassignedAppointment.body.assignedToPersonId).toBe(primaryPersonId)

    // 3) confirm appointment + whatsapp
    await request(app.getHttpServer())
      .patch(`/appointments/${appointmentId}`)
      .set(mainAuth)
      .send({ status: 'CONFIRMED', expectedUpdatedAt: reassignedAppointment.body.updatedAt })
      .expect(200)

    const confirmedAppointmentDb = await prisma.appointment.findFirst({ where: { id: appointmentId, orgId: primaryOrgId } })
    expect(confirmedAppointmentDb?.status).toBe('CONFIRMED')

    await request(app.getHttpServer()).get('/appointments').set(otherAuth).expect(200).expect((res) => {
      const appointmentItems = extractCollection(res.body)
      expect(appointmentItems.some((item: any) => item.id === appointmentId)).toBe(false)
    })

    const confirmationMessage = await prisma.whatsAppMessage.findFirst({
      where: {
        orgId: primaryOrgId,
        entityType: 'APPOINTMENT',
        entityId: appointmentId,
        messageType: 'APPOINTMENT_CONFIRMATION',
      },
    })
    expect(confirmationMessage).toBeTruthy()

    // 4) create service order
    const createServiceOrder = await request(app.getHttpServer())
      .post('/service-orders')
      .set(mainAuth)
      .send({
        customerId,
        appointmentId,
        title: 'Execução de serviço completo',
        description: 'Fluxo operacional canônico',
        assignedToPersonId: primaryPersonId,
      })
      .expect(201)

    const serviceOrderId = createServiceOrder.body.id as string
    const serviceOrderDb = await prisma.serviceOrder.findFirst({ where: { id: serviceOrderId, orgId: primaryOrgId } })
    expect(serviceOrderDb?.status).toBe('ASSIGNED')
    const reloadedAppointment = await request(app.getHttpServer()).get(`/appointments/${appointmentId}`).set(mainAuth).expect(200)
    expect(reloadedAppointment.body).toEqual(expect.objectContaining({ id: appointmentId, customerId, status: 'CONFIRMED' }))
    const reloadedOrder = await request(app.getHttpServer()).get(`/service-orders/${serviceOrderId}`).set(mainAuth).expect(200)
    expect(reloadedOrder.body).toEqual(expect.objectContaining({ id: serviceOrderId, customerId, appointmentId }))


    await request(app.getHttpServer()).get('/service-orders').set(otherAuth).expect(200).expect((res) => {
      const serviceOrderItems = extractCollection(res.body)
      expect(serviceOrderItems.some((item: any) => item.id === serviceOrderId)).toBe(false)
    })

    await request(app.getHttpServer())
      .patch(`/service-orders/${serviceOrderId}`)
      .set(otherAuth)
      .send({ status: 'CANCELLED' })
      .expect(404)

    // 5) start execution
    const startExecution = await request(app.getHttpServer())
      .post('/executions/start')
      .set(mainAuth)
      .send({ serviceOrderId, notes: 'Iniciado', checklist: [{ key: 'safety', done: true }] })
      .expect(201)

    const executionId = startExecution.body.id as string

    await request(app.getHttpServer())
      .post('/executions/start')
      .set(otherAuth)
      .send({ serviceOrderId, notes: 'cross tenant try' })
      .expect(404)
    const executionDb = await prisma.serviceOrder.findFirst({ where: { id: executionId, orgId: primaryOrgId } })
    expect(executionDb?.id).toBe(serviceOrderId)

    const serviceOrderInProgress = await prisma.serviceOrder.findFirst({ where: { id: serviceOrderId, orgId: primaryOrgId } })
    expect(serviceOrderInProgress?.status).toBe('IN_PROGRESS')
    expect(serviceOrderInProgress?.startedAt).toBeTruthy()

    // 6) complete execution
    await request(app.getHttpServer())
      .post(`/executions/${executionId}/complete`)
      .set(otherAuth)
      .send({ notes: 'cross-tenant complete' })
      .expect(404)

    await request(app.getHttpServer())
      .post(`/executions/${executionId}/complete`)
      .set(mainAuth)
      .send({ notes: 'Concluído com sucesso', checklist: [{ key: 'final-review', done: true }] })
      .expect(201)

    const completedExecutionDb = await prisma.serviceOrder.findFirst({ where: { id: executionId, orgId: primaryOrgId } })
    expect(completedExecutionDb?.finishedAt).toBeTruthy()
    expect(completedExecutionDb?.outcomeSummary).toBe('Concluído com sucesso')

    const serviceOrderDone = await prisma.serviceOrder.findFirst({ where: { id: serviceOrderId, orgId: primaryOrgId } })
    expect(serviceOrderDone?.status).toBe('DONE')

    // 7) generate charge
    const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const createCharge = await request(app.getHttpServer())
      .post('/finance/charges')
      .set(mainAuth)
      .send({ customerId, serviceOrderId, amountCents: 15000, dueDate, notes: 'Cobrança do serviço' })
      .expect(201)

    const chargeId = createCharge.body.data.id as string
    const chargeDb = await prisma.charge.findFirst({ where: { id: chargeId, orgId: primaryOrgId } })
    expect(chargeDb?.status).toBe('PENDING')

    // finance transition: cross-tenant fetch/list must fail
    await request(app.getHttpServer()).get(`/finance/charges/${chargeId}`).set(otherAuth).expect(404)
    await request(app.getHttpServer()).get('/finance/charges').set(otherAuth).expect(200).expect((res) => {
      const chargeItems = extractCollection(res.body)
      expect(chargeItems.some((item: any) => item.id === chargeId)).toBe(false)
    })

    const paymentEventsFor = (orgId: string, targetChargeId: string) =>
      prisma.timelineEvent.findMany({
        where: { orgId, chargeId: targetChargeId, action: 'PAYMENT_RECEIVED' },
        orderBy: { createdAt: 'asc' },
      })

    // 8) a forged tenant cannot reserve idempotency or mutate the charge
    const crossTenantKey = `cross-tenant-pay-${chargeId}`
    await request(app.getHttpServer())
      .post(`/finance/charges/${chargeId}/pay`)
      .set(otherAuth)
      .set('Idempotency-Key', crossTenantKey)
      .send({ method: 'PIX', amountCents: 15000 })
      .expect(404)

    expect(await prisma.payment.count({ where: { chargeId } })).toBe(0)
    expect(await paymentEventsFor(secondaryOrgId, chargeId)).toHaveLength(0)
    expect(await prisma.idempotencyRecord.count({
      where: { orgId: secondaryOrgId, scope: 'finance.pay_charge', key: crossTenantKey },
    })).toBe(0)

    // 9) values above the balance are rejected without financial mutation. Since F2 · Lote 7.1 a partial value
    // is accepted (covered by finance/partial-payments.postgres.spec.ts); this flow keeps the full settlement below.
    for (const [label, amountCents] of [['excessive', 15001], ['far-excessive', 30000]] as const) {
      const rejected = await request(app.getHttpServer())
        .post(`/finance/charges/${chargeId}/pay`)
        .set(mainAuth)
        .set('Idempotency-Key', `${label}-pay-${chargeId}`)
        .send({ method: 'PIX', amountCents })
        .expect(400)

      expect(rejected.body.code).toBe('PAYMENT_AMOUNT_EXCEEDS_BALANCE')
      const unchangedCharge = await prisma.charge.findFirst({
        where: { id: chargeId, orgId: primaryOrgId },
      })
      expect(unchangedCharge?.status).toBe('PENDING')
      expect(unchangedCharge?.paidAt).toBeNull()
      expect(await prisma.payment.count({ where: { chargeId, orgId: primaryOrgId } })).toBe(0)
      expect(await paymentEventsFor(primaryOrgId, chargeId)).toHaveLength(0)
      const rejectedRevenue = await prisma.payment.aggregate({
        where: { chargeId, orgId: primaryOrgId },
        _sum: { amountCents: true },
      })
      expect(rejectedRevenue._sum.amountCents).toBeNull()
    }

    // 10) exact payment and same-key retry produce one authoritative settlement
    const exactPaymentKey = `exact-pay-${chargeId}`
    const paymentPayload = { method: 'PIX', amountCents: 15000 }

    // forged tenant fields on an otherwise valid payment are rejected (403) before reserving
    // idempotency, creating a payment or touching the charge, even with the exact payment key
    const chargeBeforeForgedPayment = await prisma.charge.findFirst({ where: { id: chargeId, orgId: primaryOrgId } })
    for (const forgedTenant of [{ orgId: secondaryOrgId }, { organizationId: secondaryOrgId }]) {
      await request(app.getHttpServer())
        .post(`/finance/charges/${chargeId}/pay`)
        .set(mainAuth)
        .set('Idempotency-Key', exactPaymentKey)
        .send({ ...paymentPayload, ...forgedTenant })
        .expect(403)
    }
    expect(await prisma.payment.count({ where: { chargeId } })).toBe(0)
    expect(await paymentEventsFor(primaryOrgId, chargeId)).toHaveLength(0)
    expect(await paymentEventsFor(secondaryOrgId, chargeId)).toHaveLength(0)
    expect(await prisma.idempotencyRecord.count({ where: { scope: 'finance.pay_charge', key: exactPaymentKey } })).toBe(0)
    expect(await prisma.charge.findFirst({ where: { id: chargeId, orgId: primaryOrgId } })).toEqual(chargeBeforeForgedPayment)

    const payResponse = await request(app.getHttpServer())
      .post(`/finance/charges/${chargeId}/pay`)
      .set(mainAuth)
      .set('Idempotency-Key', exactPaymentKey)
      .send(paymentPayload)
      .expect(201)

    expect(payResponse.body.ok).toBe(true)
    const paymentId = payResponse.body.data.paymentId as string
    expect(paymentId).toBeTruthy()

    const retryResponse = await request(app.getHttpServer())
      .post(`/finance/charges/${chargeId}/pay`)
      .set(mainAuth)
      .set('Idempotency-Key', exactPaymentKey)
      .send(paymentPayload)
      .expect(201)
    expect(retryResponse.body.data.paymentId).toBe(paymentId)

    const payments = await prisma.payment.findMany({ where: { chargeId, orgId: primaryOrgId } })
    expect(payments).toHaveLength(1)
    expect(payments[0]).toEqual(expect.objectContaining({ id: paymentId, amountCents: 15000 }))

    const paidChargeDb = await prisma.charge.findFirst({ where: { id: chargeId, orgId: primaryOrgId } })
    expect(paidChargeDb?.status).toBe('PAID')
    expect(paidChargeDb?.paidAt).toBeTruthy()

    const paymentEvents = await paymentEventsFor(primaryOrgId, chargeId)
    expect(paymentEvents).toHaveLength(1)
    expect(paymentEvents[0]).toEqual(expect.objectContaining({
      orgId: primaryOrgId,
      chargeId,
      action: 'PAYMENT_RECEIVED',
    }))
    expect(paymentEvents[0].metadata).toEqual(expect.objectContaining({
      chargeId,
      paymentId,
      amountCents: 15000,
    }))
    expect(paymentEvents[0].personId).toBe(primaryPersonId)
    expect(Number.isFinite(paymentEvents[0].createdAt.getTime())).toBe(true)
    const paymentTimelineQuery = { action: 'PAYMENT_RECEIVED', personId: primaryPersonId }
    const visibleTimeline = await request(app.getHttpServer()).get('/timeline').query(paymentTimelineQuery).set(mainAuth).expect(200)
    expect(visibleTimeline.body.data).toEqual(expect.arrayContaining([expect.objectContaining({
      id: paymentEvents[0].id, actor: { name: 'Operator Main' }, entity: expect.objectContaining({ id: customerId }),
    })]))
    const foreignTimeline = await request(app.getHttpServer()).get('/timeline').query(paymentTimelineQuery).set(otherAuth).expect(200)
    expect(foreignTimeline.body.data).toHaveLength(0)
    expect(await paymentEventsFor(secondaryOrgId, chargeId)).toHaveLength(0)
    expect(await prisma.timelineEvent.count({
      where: { orgId: primaryOrgId, chargeId, action: 'CHARGE_PAID' },
    })).toBe(0)

    // 11) two distinct keys racing for another charge still settle it once
    const concurrentChargeResponse = await request(app.getHttpServer())
      .post('/finance/charges')
      .set(mainAuth)
      .set('Idempotency-Key', `concurrent-charge-${chargeId}`)
      .send({ customerId, amountCents: 23000, dueDate, notes: 'Cobrança concorrente' })
      .expect(201)
    const concurrentChargeId = concurrentChargeResponse.body.data.id as string

    const concurrentResults = await Promise.allSettled([
      request(app.getHttpServer())
        .post(`/finance/charges/${concurrentChargeId}/pay`)
        .set(mainAuth)
        .set('Idempotency-Key', `concurrent-a-${concurrentChargeId}`)
        .send({ method: 'PIX', amountCents: 23000 }),
      request(app.getHttpServer())
        .post(`/finance/charges/${concurrentChargeId}/pay`)
        .set(mainAuth)
        .set('Idempotency-Key', `concurrent-b-${concurrentChargeId}`)
        .send({ method: 'PIX', amountCents: 23000 }),
    ])
    expect(concurrentResults.every((result) => result.status === 'fulfilled')).toBe(true)
    const concurrentStatuses = concurrentResults.map((result) =>
      result.status === 'fulfilled' ? result.value.status : 500,
    )
    expect(concurrentStatuses).toContain(201)
    expect(concurrentStatuses).not.toContain(500)

    const concurrentChargeDb = await prisma.charge.findFirst({
      where: { id: concurrentChargeId, orgId: primaryOrgId },
    })
    expect(concurrentChargeDb?.status).toBe('PAID')
    expect(concurrentChargeDb?.paidAt).toBeTruthy()
    expect(await prisma.payment.count({
      where: { chargeId: concurrentChargeId, orgId: primaryOrgId },
    })).toBe(1)
    expect(await paymentEventsFor(primaryOrgId, concurrentChargeId)).toHaveLength(1)
    expect(await prisma.payment.count({
      where: { chargeId: concurrentChargeId, orgId: secondaryOrgId },
    })).toBe(0)

    // 12) whatsapp notification for receipt
    const crossTenantReceipt = await prisma.whatsAppMessage.findFirst({ where: { orgId: secondaryOrgId, entityType: 'CHARGE', entityId: chargeId } })
    expect(crossTenantReceipt).toBeNull()

    const receiptMessage = await prisma.whatsAppMessage.findFirst({
      where: {
        orgId: primaryOrgId,
        entityType: 'CHARGE',
        entityId: chargeId,
        messageType: 'RECEIPT',
      },
    })
    expect(receiptMessage).toBeTruthy()

    // The canonical paid path must be reflected by the official dashboard facts.
    // Both successful payments happened in the current week by construction.
    dashboard.invalidateCache(primaryOrgId)
    const afterCanonicalMetrics = await request(app.getHttpServer())
      .get('/dashboard/metrics')
      .set(mainAuth)
      .expect(200)
    expect(afterCanonicalMetrics.body.totalCustomers - baselineMetrics.totalCustomers).toBe(2)
    expect(afterCanonicalMetrics.body.totalServiceOrders - baselineMetrics.totalServiceOrders).toBe(1)
    expect(afterCanonicalMetrics.body.completedOrders - baselineMetrics.completedOrders).toBe(1)
    expect(afterCanonicalMetrics.body.chargesGenerated - baselineMetrics.chargesGenerated).toBe(2)
    expect(afterCanonicalMetrics.body.paymentsReceivedCount - baselineMetrics.paymentsReceivedCount).toBe(2)
    expect(afterCanonicalMetrics.body.paidRevenueInCents - baselineMetrics.paidRevenueInCents).toBe(38000)
    expect(afterCanonicalMetrics.body.weeklyRevenueInCents - baselineMetrics.weeklyRevenueInCents).toBe(38000)

    const afterCanonicalPipeline = await request(app.getHttpServer())
      .get('/dashboard/executive-pipeline')
      .set(mainAuth)
      .expect(200)
    const expectedCanonicalPipelineDeltas: Record<string, number> = {
      customers: 2,
      appointments: 1,
      'service-orders': 1,
      charges: 2,
      payments: 2,
    }
    for (const stage of afterCanonicalPipeline.body.stages) {
      expect(stage.volume - baselinePipelineVolumes.get(stage.key)!).toBe(expectedCanonicalPipelineDeltas[stage.key])
      expect(stage.state).toBe('unavailable')
      expect(stage.reason).toEqual(expect.any(String))
    }

    const afterCanonicalAlerts = await request(app.getHttpServer())
      .get('/dashboard/alerts')
      .set(mainAuth)
      .expect(200)
    expect(afterCanonicalAlerts.body.doneOrdersWithoutCharge.items)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ id: serviceOrderId })]))
    expect(afterCanonicalAlerts.body.overdueCharges.items)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ id: chargeId })]))
    expect(afterCanonicalAlerts.body.overdueCharges.items)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ id: concurrentChargeId })]))

    // Minimal positive exception fixture: a second real service order is taken
    // through the official execution API to DONE, deliberately without a charge.
    const exceptionServiceOrderResponse = await request(app.getHttpServer())
      .post('/service-orders')
      .set(mainAuth)
      .send({
        customerId,
        title: 'O.S. concluída sem cobrança para diagnóstico',
        description: 'Fixture operacional positivo',
        assignedToPersonId: primaryPersonId,
      })
      .expect(201)
    const exceptionServiceOrderId = exceptionServiceOrderResponse.body.id as string

    const exceptionExecutionResponse = await request(app.getHttpServer())
      .post('/executions/start')
      .set(mainAuth)
      .send({ serviceOrderId: exceptionServiceOrderId, notes: 'Fixture iniciado' })
      .expect(201)
    await request(app.getHttpServer())
      .post(`/executions/${exceptionExecutionResponse.body.id}/complete`)
      .set(mainAuth)
      .send({ notes: 'Fixture concluído sem cobrança' })
      .expect(201)

    dashboard.invalidateCache(primaryOrgId)
    const positiveAlerts = await request(app.getHttpServer())
      .get('/dashboard/alerts')
      .set(mainAuth)
      .expect(200)
    expect(baselineAlertIds.has(exceptionServiceOrderId)).toBe(false)
    expect(positiveAlerts.body.doneOrdersWithoutCharge.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: exceptionServiceOrderId })]),
    )

    const positiveSignals = await request(app.getHttpServer())
      .get('/internal/operational-signals')
      .set(mainAuth)
      .expect(200)
    const exceptionSignal = positiveSignals.body.signals.find(
      (signal: any) => signal.entityId === exceptionServiceOrderId,
    )
    expect(exceptionSignal).toEqual(expect.objectContaining({
      actionType: 'GENERATE_CHARGE_FOR_COMPLETED_SO',
      entityType: 'ServiceOrder',
      entityId: exceptionServiceOrderId,
      serviceOrderId: exceptionServiceOrderId,
      orgId: primaryOrgId,
      reason: 'SERVICE_ORDER_COMPLETED_WITHOUT_CHARGE',
      source: 'DIAGNOSTIC',
    }))
    expect(baselineSignalIds.has(exceptionSignal.id)).toBe(false)

    const positiveNextBestAction = await request(app.getHttpServer())
      .get('/internal/operational-signals/next-best-action')
      .set(mainAuth)
      .expect(200)
    expect(positiveNextBestAction.body).toEqual(expect.objectContaining({
      actionType: 'GENERATE_CHARGE_FOR_COMPLETED_SO',
      entityType: 'ServiceOrder',
      entityId: exceptionServiceOrderId,
      serviceOrderId: exceptionServiceOrderId,
    }))
    expect(positiveNextBestAction.body.entityId).not.toBe(baselineNextBestActionEntityId)

    const isolatedAlerts = await request(app.getHttpServer()).get('/dashboard/alerts').set(otherAuth).expect(200)
    expect(isolatedAlerts.body.doneOrdersWithoutCharge.items.some((item: any) => item.id === exceptionServiceOrderId)).toBe(false)
    expect(isolatedAlerts.body.overdueCharges.items.some((item: any) => [chargeId, concurrentChargeId].includes(item.id))).toBe(false)

    const isolatedSignals = await request(app.getHttpServer()).get('/internal/operational-signals').set(otherAuth).expect(200)
    expect(isolatedSignals.body.orgId).toBe(secondaryOrgId)
    expect(isolatedSignals.body.signals.every((signal: any) => signal.orgId === secondaryOrgId)).toBe(true)
    expect(isolatedSignals.body.signals.some((signal: any) => signal.entityId === exceptionServiceOrderId)).toBe(false)

    const isolatedNextBestAction = await request(app.getHttpServer())
      .get('/internal/operational-signals/next-best-action')
      .set(otherAuth)
      .expect(200)
    expect(isolatedNextBestAction.body?.entityId).not.toBe(exceptionServiceOrderId)

    const isolatedMetrics = await request(app.getHttpServer()).get('/dashboard/metrics').set(otherAuth).expect(200)
    expect(isolatedMetrics.body).toEqual(expect.objectContaining({
      totalCustomers: 0,
      totalServiceOrders: 0,
      completedOrders: 0,
      chargesGenerated: 0,
      paymentsReceivedCount: 0,
      paidRevenueInCents: 0,
    }))

    const isolatedPipeline = await request(app.getHttpServer())
      .get('/dashboard/executive-pipeline')
      .set(otherAuth)
      .expect(200)
    expect(isolatedPipeline.body.stages.every((stage: any) => stage.state === 'unavailable')).toBe(true)
    expect(isolatedPipeline.body.stages.every((stage: any) => stage.volume === 0)).toBe(true)

    // 13) timeline events emitted for canonical path
    const timeline = await prisma.timelineEvent.findMany({
      where: { orgId: primaryOrgId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, metadata: true },
    })

    const actions = timeline.map((event) => event.action)
    expect(actions).toEqual(expect.arrayContaining([
      'CUSTOMER_CREATED',
      'APPOINTMENT_CREATED',
      'APPOINTMENT_CONFIRMED',
      'SERVICE_ORDER_CREATED',
      'EXECUTION_STARTED',
      'EXECUTION_DONE',
      'CHARGE_CREATED',
      'PAYMENT_RECEIVED',
    ]))

    // 14) recalculate risk from operational events (job endpoint + persisted state)
    await request(app.getHttpServer())
      .post('/admin/operational-state/run-once')
      .set(mainAuth)
      .expect(201)

    const personAfterRiskRun = await prisma.person.findFirst({
      where: { id: primaryPersonId, orgId: primaryOrgId },
      select: {
        operationalRiskScore: true,
        operationalState: true,
        operationalStateUpdatedAt: true,
      },
    })

    expect(personAfterRiskRun).toBeTruthy()
    expect(personAfterRiskRun?.operationalRiskScore).toBeGreaterThanOrEqual(0)
    expect(personAfterRiskRun?.operationalStateUpdatedAt).toBeTruthy()

    const isolatedOrgTimelineCount = await prisma.timelineEvent.count({ where: { orgId: secondaryOrgId } })
    expect(isolatedOrgTimelineCount).toBe(0)

    // Company settings persist through a fresh read; a restricted profile cannot edit them.
    const originalSettings = await request(app.getHttpServer()).get('/organization-settings').set(mainAuth).expect(200)
    const updatedName = `Workflow QA ${primaryOrgId}`
    try {
      await request(app.getHttpServer()).patch('/organization-settings').set(mainAuth).send({ name: updatedName, expected: { name: originalSettings.body.name } }).expect(200)
      const reloadedSettings = await request(app.getHttpServer()).get('/organization-settings').set(mainAuth).expect(200)
      expect(reloadedSettings.body.name).toBe(updatedName)
      const viewerId = randomUUID(), viewerPersonId = randomUUID()
      await prisma.user.create({ data: { id: viewerId, orgId: primaryOrgId, email: `${viewerId}@test.invalid`, role: 'VIEWER', active: true, emailVerifiedAt: new Date() } })
      await prisma.person.create({ data: { id: viewerPersonId, userId: viewerId, orgId: primaryOrgId, name: 'Restricted QA', role: 'TECH' } })
      const viewerToken = jwt.sign({ sessionVersion: 0, sub: viewerId, personId: viewerPersonId, orgId: primaryOrgId, role: 'VIEWER' })
      await request(app.getHttpServer()).patch('/organization-settings').auth(viewerToken, { type: 'bearer' }).send({ name: 'Unauthorized edit' }).expect(403)
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: primaryOrgId } })).name).toBe(updatedName)
    } finally {
      await request(app.getHttpServer()).patch('/organization-settings').set(mainAuth).send({ name: originalSettings.body.name, expected: { name: updatedName } }).expect(200)
    }
    const restoredSettings = await request(app.getHttpServer()).get('/organization-settings').set(mainAuth).expect(200)
    expect(restoredSettings.body.name).toBe(originalSettings.body.name)

  })

  it('reconciles the approved quote to one appointment-linked service order and one manual receipt', async () => {
    const mainAuth = authFor(primaryOrgId, primaryUserId, primaryPersonId)
    const journeyAuth = authFor(primaryOrgId, journeyUserId, journeyPersonId)
    const otherAuth = authFor(secondaryOrgId, secondaryUserId, secondaryPersonId)
    const ready = await request(app.getHttpServer()).get('/health/readiness').expect(200)
    expect(ready.body).toEqual(expect.objectContaining({
      status: 'ready',
      checks: expect.objectContaining({
        database: expect.objectContaining({ ok: true }),
        prismaClient: expect.objectContaining({ ok: true }),
        queue: expect.objectContaining({ ok: true }),
      }),
    }))

    const customer = await request(app.getHttpServer())
      .post('/customers')
      .set(mainAuth)
      .send({ name: 'Cliente do fluxo E2E', phone: '+55 (11) 90000-0039', email: `quote-flow.${primaryOrgId}@test.invalid` })
      .expect(201)
    const customerId = customer.body.id as string

    const service = await request(app.getHttpServer())
      .post('/service-catalog')
      .set(mainAuth)
      .send({
        code: `E2E-${primaryOrgId.slice(0, 8)}`,
        name: 'Atendimento de homologação',
        description: 'Serviço fictício para validar o ciclo financeiro.',
        priceCents: 15000,
        durationMinutes: 60,
        expectedCurrency: 'BRL',
        entryKey: randomUUID(),
      })
      .expect(201)
    const quoteTotalCents = 15000
    const quote = await request(app.getHttpServer())
      .post('/service-quotes')
      .set(mainAuth)
      .send({
        title: 'Orçamento do fluxo E2E',
        conditions: 'Atendimento fictício; pagamento manual de teste após a conclusão.',
        expectedCurrency: 'BRL',
        customerId,
        entryKey: randomUUID(),
        items: [{ serviceId: service.body.id, serviceVersion: service.body.version, quantity: 1, unitCents: quoteTotalCents }],
      })
      .expect(201)
    const quoteId = quote.body.id as string

    const approvalLink = await request(app.getHttpServer())
      .post(`/service-quotes/${quoteId}/share`)
      .set(mainAuth)
      .send({ expectedVersion: quote.body.version, entryKey: randomUUID() })
      .expect(201)
    expect(approvalLink.body.token).toMatch(/^[a-f0-9]{64}$/)
    await request(app.getHttpServer())
      .post('/quote-approval/respond')
      .send({
        token: approvalLink.body.token,
        responseKey: randomUUID(),
        decision: 'ACCEPTED',
        respondentName: 'Cliente QA',
        confirmed: true,
      })
      .expect(201)

    const serviceOrdersBeforeConversion = await prisma.serviceOrder.count({ where: { orgId: primaryOrgId } })
    const conversion = await request(app.getHttpServer())
      .post(`/service-quotes/${quoteId}/convert`)
      .set(mainAuth)
      .send({ expectedVersion: quote.body.version })
      .expect(201)
    const serviceOrderId = conversion.body.serviceOrderId as string
    expect(serviceOrderId).toBeTruthy()
    expect(conversion.body.serviceOrder).toEqual(expect.objectContaining({
      id: serviceOrderId,
      amountCents: quoteTotalCents,
      status: 'OPEN',
    }))
    const convertedOrder = await prisma.serviceOrder.findFirst({ where: { id: serviceOrderId, orgId: primaryOrgId } })
    expect(convertedOrder).toMatchObject({
      customerId,
      amountCents: quoteTotalCents,
      status: 'OPEN',
    })

    const replay = await request(app.getHttpServer())
      .post(`/service-quotes/${quoteId}/convert`)
      .set(mainAuth)
      .send({ expectedVersion: quote.body.version })
      .expect(201)
    expect(replay.body.serviceOrderId).toBe(serviceOrderId)
    expect(await prisma.serviceOrder.count({ where: { orgId: primaryOrgId } })).toBe(serviceOrdersBeforeConversion + 1)
    expect(await prisma.serviceQuoteOrder.count({ where: { orgId: primaryOrgId, quoteId } })).toBe(1)

    const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const endsAt = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()
    const appointment = await request(app.getHttpServer())
      .post('/appointments')
      .set(mainAuth)
      .send({ customerId, title: 'Agendamento do fluxo E2E', assignedToPersonId: primaryPersonId, startsAt, endsAt })
      .expect(201)
    const appointmentId = appointment.body.id as string
    const linkedOrder = await request(app.getHttpServer())
      .patch(`/service-orders/${serviceOrderId}`)
      .set(mainAuth)
      .send({ appointmentId, assignedToPersonId: primaryPersonId, scheduledFor: startsAt, status: 'ASSIGNED', expectedUpdatedAt: convertedOrder!.updatedAt.toISOString() })
      .expect(200)
    expect(linkedOrder.body).toEqual(expect.objectContaining({
      id: serviceOrderId,
      customerId,
      appointmentId,
      assignedToPersonId: primaryPersonId,
      amountCents: quoteTotalCents,
      status: 'ASSIGNED',
    }))
    await request(app.getHttpServer())
      .patch(`/appointments/${appointmentId}`)
      .set(mainAuth)
      .send({ status: 'CONFIRMED', expectedUpdatedAt: appointment.body.updatedAt })
      .expect(200)
    await request(app.getHttpServer()).get(`/service-orders/${serviceOrderId}`).set(otherAuth).expect(404)

    const execution = await request(app.getHttpServer())
      .post('/executions/start')
      .set(mainAuth)
      .send({ serviceOrderId, notes: 'Execução de teste', checklist: [{ key: 'qa', done: true }] })
      .expect(201)
    const executionId = execution.body.id as string
    await request(app.getHttpServer())
      .post(`/executions/${executionId}/complete`)
      .set(mainAuth)
      .send({ notes: 'Concluído em ambiente descartável.', checklist: [{ key: 'qa-final', done: true }] })
      .expect(201)
    expect((await prisma.serviceOrder.findFirst({ where: { id: serviceOrderId, orgId: primaryOrgId } }))?.status).toBe('DONE')

    const chargeRows = await prisma.charge.findMany({ where: { orgId: primaryOrgId, serviceOrderId } })
    expect(chargeRows).toHaveLength(1)
    expect(chargeRows[0]).toEqual(expect.objectContaining({ customerId, amountCents: quoteTotalCents, currency: 'BRL', status: 'PENDING' }))
    const chargeId = chargeRows[0].id

    const paymentKey = `quote-flow-payment-${chargeId}`
    const paymentPayload = { method: 'PIX', amountCents: quoteTotalCents }
    const paid = await request(app.getHttpServer())
      .post(`/finance/charges/${chargeId}/pay`)
      .set(journeyAuth)
      .set('Idempotency-Key', paymentKey)
      .send(paymentPayload)
      .expect(201)
    const paymentId = paid.body.data.paymentId as string
    const retried = await request(app.getHttpServer())
      .post(`/finance/charges/${chargeId}/pay`)
      .set(journeyAuth)
      .set('Idempotency-Key', paymentKey)
      .send(paymentPayload)
      .expect(201)
    expect(retried.body.data.paymentId).toBe(paymentId)

    const payments = await prisma.payment.findMany({ where: { orgId: primaryOrgId, chargeId } })
    const receiptEntries = await prisma.financialReceiptEntry.findMany({
      where: { orgId: primaryOrgId, chargeId, sourceType: 'CHARGE_PAYMENT' },
    })
    expect(payments).toHaveLength(1)
    expect(receiptEntries).toHaveLength(1)
    expect(receiptEntries[0]).toEqual(expect.objectContaining({
      sourceId: paymentId,
      kind: 'RECEIPT',
      method: 'PIX',
      amountCents: quoteTotalCents,
      currency: chargeRows[0].currency,
      recordedVia: 'LIVE',
    }))
    const paymentTotal = await prisma.payment.aggregate({ where: { orgId: primaryOrgId, chargeId }, _sum: { amountCents: true } })
    const receiptTotal = await prisma.financialReceiptEntry.aggregate({ where: { orgId: primaryOrgId, chargeId, kind: 'RECEIPT' }, _sum: { amountCents: true } })
    expect(receiptTotal._sum.amountCents).toBe(paymentTotal._sum.amountCents)
    expect(receiptTotal._sum.amountCents).toBe(quoteTotalCents)

    const paidCharge = await request(app.getHttpServer()).get(`/finance/charges/${chargeId}`).set(mainAuth).expect(200)
    expect(paidCharge.body.data).toEqual(expect.objectContaining({ status: 'PAID', amountCents: quoteTotalCents, paidAmountCents: quoteTotalCents, balanceCents: 0 }))
    const reconciliation = await request(app.getHttpServer()).get('/finance/ledger/reconciliation').set(mainAuth).expect(200)
    expect(reconciliation.body).toEqual(expect.objectContaining({ status: 'MATCHED' }))
    const monitor = await request(app.getHttpServer()).get('/finance/ledger/monitor').set(mainAuth).expect(200)
    expect(monitor.body).toEqual(expect.objectContaining({
      state: 'OK',
      recording: expect.objectContaining({ active: true, checked: 8 }),
      reconciliation: expect.objectContaining({ status: 'MATCHED', issues: [] }),
    }))

    const receiptCountBeforeRollback = await prisma.financialReceiptEntry.count({ where: { orgId: primaryOrgId } })
    const ledgerSource = await request(app.getHttpServer())
      .post('/finance/ledger/kpi-source')
      .set(mainAuth)
      .send({ target: 'LEDGER' })
      .expect(201)
    expect(ledgerSource.body.kpiSource).toBe('LEDGER')
    const legacyRollback = await request(app.getHttpServer())
      .post('/finance/ledger/kpi-source')
      .set(mainAuth)
      .send({ target: 'LEGACY' })
      .expect(201)
    expect(legacyRollback.body.kpiSource).toBe('LEGACY')
    expect(await prisma.financialReceiptEntry.count({ where: { orgId: primaryOrgId } })).toBe(receiptCountBeforeRollback)
    expect((await request(app.getHttpServer()).get('/finance/ledger/monitor').set(mainAuth).expect(200)).body)
      .toEqual(expect.objectContaining({ state: 'OK', kpiSource: 'LEGACY', reconciliation: { status: 'MATCHED', issues: [] } }))
  })

  it('Lote C: recebimento e cancelamento pela OS (PR 4b), com a cobrança achada pelo filtro serviceOrderId', async () => {
    const mainAuth = authFor(primaryOrgId, primaryUserId, primaryPersonId)
    const staffUserId = randomUUID()
    const staffPersonId = randomUUID()
    await prisma.user.create({ data: { id: staffUserId, orgId: primaryOrgId, email: `os-settlement-staff-${staffUserId}@test.invalid`, role: 'STAFF', active: true } })
    await prisma.person.create({ data: { id: staffPersonId, orgId: primaryOrgId, userId: staffUserId, name: 'Operador STAFF', role: 'TECH' } })
    const staffAuth = { Authorization: `Bearer ${jwt.sign({ sessionVersion: 0, sub: staffUserId, role: 'STAFF', orgId: primaryOrgId, personId: staffPersonId })}` }
    // Operador ADMIN próprio, como no cenário anterior: o limite de pagamentos é por usuário.
    const settlementUserId = randomUUID()
    const settlementPersonId = randomUUID()
    await prisma.user.create({ data: { id: settlementUserId, orgId: primaryOrgId, email: `os-settlement-admin-${settlementUserId}@test.invalid`, role: 'ADMIN', active: true } })
    await prisma.person.create({ data: { id: settlementPersonId, orgId: primaryOrgId, userId: settlementUserId, name: 'Operador de recebimento', role: 'TECH' } })
    const settlementAuth = authFor(primaryOrgId, settlementUserId, settlementPersonId)

    const customer = await request(app.getHttpServer())
      .post('/customers')
      .set(mainAuth)
      .send({ name: 'Cliente da jornada da OS', phone: '+55 (11) 90000-0412', email: `os-settlement.${primaryOrgId}@test.invalid` })
      .expect(201)
    const customerId = customer.body.id as string

    // Duas OS concluídas, cada uma com a sua cobrança (geração manual e idempotente).
    const doneOrderWithCharge = async (title: string) => {
      const order = await request(app.getHttpServer())
        .post('/service-orders')
        .set(mainAuth)
        .send({ customerId, title, description: 'Jornada da OS', assignedToPersonId: primaryPersonId, amountCents: 8000 })
        .expect(201)
      const orderId = order.body.id as string
      const execution = await request(app.getHttpServer())
        .post('/executions/start')
        .set(mainAuth)
        .send({ serviceOrderId: orderId, notes: 'Início' })
        .expect(201)
      await request(app.getHttpServer())
        .post(`/executions/${execution.body.id}/complete`)
        .set(mainAuth)
        .send({ notes: 'Concluída' })
        .expect(201)
      await request(app.getHttpServer()).post(`/service-orders/${orderId}/generate-charge`).set(mainAuth).expect(200)
      const charges = await prisma.charge.findMany({ where: { orgId: primaryOrgId, serviceOrderId: orderId } })
      expect(charges).toHaveLength(1)
      expect(charges[0].status).toBe('PENDING')
      return { orderId, chargeId: charges[0].id }
    }
    const paidJourney = await doneOrderWithCharge('OS da jornada de recebimento')
    const canceledJourney = await doneOrderWithCharge('OS da jornada de cancelamento')

    // Uma cobrança avulsa mais nova: a primeira página global com limite 1 não traz a da OS,
    // mas o filtro serviceOrderId (consulta dedicada da tela de OS) sempre traz.
    await request(app.getHttpServer())
      .post('/finance/charges')
      .set(mainAuth)
      .send({ customerId, amountCents: 1000, dueDate: new Date(Date.now() + 86_400_000).toISOString(), idempotencyKey: randomUUID() })
      .expect(201)
    const chargeIds = (body: any): string[] => (body?.data?.items ?? []).map((item: any) => item.id)
    const firstGlobalPage = await request(app.getHttpServer()).get('/finance/charges?page=1&limit=1').set(mainAuth).expect(200)
    expect(chargeIds(firstGlobalPage.body)).toHaveLength(1)
    expect(chargeIds(firstGlobalPage.body)).not.toContain(paidJourney.chargeId)
    const byOrder = await request(app.getHttpServer())
      .get(`/finance/charges?page=1&limit=20&serviceOrderId=${paidJourney.orderId}`)
      .set(mainAuth)
      .expect(200)
    expect(chargeIds(byOrder.body)).toEqual([paidJourney.chargeId])

    // STAFF não recebe nem cancela (finance:update é só de ADMIN e MANAGER).
    await request(app.getHttpServer())
      .post(`/finance/charges/${paidJourney.chargeId}/pay`)
      .set(staffAuth)
      .set('Idempotency-Key', `os-settlement-staff-${paidJourney.chargeId}`)
      .send({ method: 'PIX', amountCents: 8000 })
      .expect(403)
    await request(app.getHttpServer())
      .post(`/finance/charges/${canceledJourney.chargeId}/cancel`)
      .set(staffAuth)
      .send({ cancellationReason: 'Tentativa sem permissão' })
      .expect(403)

    // Recebimento manual (sem gateway): a cobrança da OS fica paga.
    await request(app.getHttpServer())
      .post(`/finance/charges/${paidJourney.chargeId}/pay`)
      .set(settlementAuth)
      .set('Idempotency-Key', `os-settlement-pay-${paidJourney.chargeId}`)
      .send({ method: 'PIX', amountCents: 8000 })
      .expect(201)
    expect((await prisma.charge.findUnique({ where: { id: paidJourney.chargeId } }))?.status).toBe('PAID')

    // Cancelamento com versão desatualizada é recusado; com a versão atual, cancela.
    const beforeCancel = await prisma.charge.findUniqueOrThrow({ where: { id: canceledJourney.chargeId } })
    const stale = await request(app.getHttpServer())
      .post(`/finance/charges/${canceledJourney.chargeId}/cancel`)
      .set(settlementAuth)
      .send({ cancellationReason: 'Cliente desistiu', expectedUpdatedAt: new Date(beforeCancel.updatedAt.getTime() - 60_000).toISOString() })
    expect(stale.status).toBe(409)
    expect((await prisma.charge.findUnique({ where: { id: canceledJourney.chargeId } }))?.status).toBe('PENDING')
    await request(app.getHttpServer())
      .post(`/finance/charges/${canceledJourney.chargeId}/cancel`)
      .set(settlementAuth)
      .send({ cancellationReason: 'Cliente desistiu', expectedUpdatedAt: beforeCancel.updatedAt.toISOString() })
      .expect((response) => expect([200, 201]).toContain(response.status))
    expect((await prisma.charge.findUnique({ where: { id: canceledJourney.chargeId } }))?.status).toBe('CANCELED')
    // Cobrança paga não pode ser cancelada.
    await request(app.getHttpServer())
      .post(`/finance/charges/${paidJourney.chargeId}/cancel`)
      .set(settlementAuth)
      .send({ cancellationReason: 'Não deve cancelar' })
      .expect(400)
  })
})
