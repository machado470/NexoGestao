import { INestApplication, ValidationPipe } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { PlanName, Prisma, PrismaClient, UserRole } from '@prisma/client'
import * as bcrypt from 'bcrypt'
import { createHash, randomUUID } from 'crypto'
import { ClsModule } from 'nestjs-cls'
import request from 'supertest'
import { AuditService } from '../../src/audit/audit.service'
import { AutomationController } from '../../src/automation/automation.controller'
import { AutomationService } from '../../src/automation/automation.service'
import { validatePersistedSession } from '../../src/auth/persisted-session'
import { assertActiveAdmin } from '../../src/auth/identity-gate'
import { AuthModule } from '../../src/auth/auth.module'
import { actorSession } from '../../src/auth/actor-session'
import { AuthService } from '../../src/auth/auth.service'
import { GoogleIdTokenVerifier } from '../../src/auth/google-id-token-verifier'
import { OrgContextInterceptor } from '../../src/auth/org-context.interceptor'
import { ActiveUserGuard } from '../../src/auth/guards/active-user.guard'
import { grantsAccess } from '../../src/auth/role-access'
import { RolesGuard } from '../../src/auth/guards/roles.guard'
import { ApiExceptionFilter } from '../../src/common/http/api-exception.filter'
import { RequestContextService } from '../../src/common/context/request-context.service'
import { EmailService } from '../../src/email/email.service'
import { EXECUTION_CONFIG_CACHE_MS, ExecutionConfigService } from '../../src/execution/execution.config'
import { ExecutionController } from '../../src/execution/execution.controller'
import { ExecutionEventsService } from '../../src/execution/execution.events'
import { ExecutionRunner } from '../../src/execution/execution.runner'
import { ExecutionService } from '../../src/execution/execution.service'
import { InvitesController } from '../../src/invites/invites.controller'
import { InvitesService } from '../../src/invites/invites.service'
import { AccessReviewController } from '../../src/organization-members/access-review.controller'
import { AccessReviewService } from '../../src/organization-members/access-review.service'
import { OrganizationMembersController } from '../../src/organization-members/organization-members.controller'
import { OrganizationMembersService } from '../../src/organization-members/organization-members.service'
import { OrganizationSettingsController } from '../../src/organization-settings/organization-settings.controller'
import { OrganizationSettingsService } from '../../src/organization-settings/organization-settings.service'
import { AgendaAvailabilityService } from '../../src/people/agenda-availability.service'
import { PeopleController } from '../../src/people/people.controller'
import { PeopleOperationalSummaryService } from '../../src/people/people-operational-summary.service'
import { PersonAvailabilityExceptionsService } from '../../src/people/person-availability-exceptions.service'
import { ResponsibilityTransferService } from '../../src/people/responsibility-transfer.service'
import { PeopleService } from '../../src/people/people.service'
import { PrismaModule } from '../../src/prisma/prisma.module'
import { PrismaService } from '../../src/prisma/prisma.service'
import { QueueService } from '../../src/queue/queue.service'
import { WebhookController } from '../../src/webhooks/webhook.controller'
import { WebhookService } from '../../src/webhooks/webhook.service'
import { describeRealIntegration } from './infra-guards'

/**
 * CFG-01 — Minha conta, Minha empresa e Configurações com HTTP, guardas, contexto de empresa e middleware reais do
 * Prisma sobre PostgreSQL. Só ficam fora: o provedor de e-mail, a assinatura do Google e a fila.
 */
describeRealIntegration('CFG-01: account, company and settings with PostgreSQL', () => {
  jest.setTimeout(90_000)
  const PASSWORD = 'Senha-do-teste-1'
  const HASH = bcrypt.hashSync(PASSWORD, 4)
  const orgIds: string[] = []
  const email = { sendInvite: jest.fn() }
  const google = { verify: jest.fn() }
  const queue = { ensureEnabled: jest.fn().mockResolvedValue(true), getQueue: () => ({ getJob: async () => null }), addJob: jest.fn() }
  let app: INestApplication
  let db: PrismaService
  let auth: AuthService

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), ClsModule.forRoot({ global: true, middleware: { mount: true } }), PrismaModule, AuthModule],
      controllers: [InvitesController, OrganizationMembersController, AccessReviewController, OrganizationSettingsController, WebhookController, ExecutionController, AutomationController, PeopleController],
      providers: [
        InvitesService, OrganizationMembersService, AccessReviewService, OrganizationSettingsService, WebhookService, ExecutionConfigService,
        RolesGuard, ActiveUserGuard,
        { provide: EmailService, useValue: email }, { provide: QueueService, useValue: queue }, { provide: AuditService, useValue: {} },
        // Sem motor de regras no schema: o serviço real precisa recusar antes de tocar em qualquer dependência.
        { provide: AutomationService, useFactory: (prisma: PrismaService) => new AutomationService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any), inject: [PrismaService] },
        { provide: PeopleService, useFactory: (prisma: PrismaService) => new PeopleService(prisma, { log: async () => undefined } as any, { log: async () => undefined } as any), inject: [PrismaService] },
        ...[PeopleOperationalSummaryService, PersonAvailabilityExceptionsService, AgendaAvailabilityService, ResponsibilityTransferService].map(provide => ({ provide, useValue: {} })),
        { provide: ExecutionService, useValue: {} }, { provide: ExecutionRunner, useValue: {} }, { provide: ExecutionEventsService, useValue: {} },
        { provide: RequestContextService, useValue: {} },
        { provide: APP_INTERCEPTOR, useClass: OrgContextInterceptor },
      ],
    }).overrideProvider(GoogleIdTokenVerifier).useValue(google).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }))
    app.useGlobalFilters(new ApiExceptionFilter())
    process.env.FRONTEND_URL = 'https://nexo.test'
    await app.init()
    db = app.get(PrismaService)
    auth = app.get(AuthService)
  })
  beforeEach(() => { email.sendInvite.mockReset().mockResolvedValue(true) })
  afterAll(async () => {
    const where = { orgId: { in: orgIds } }
    await db.usageMetric.deleteMany({ where })
    await db.webhookEndpoint.deleteMany({ where })
    await db.organizationExecutionConfig.deleteMany({ where })
    await db.timelineEvent.deleteMany({ where })
    await db.auditEvent.deleteMany({ where })
    await db.userSession.deleteMany({ where })
    await db.subscription.deleteMany({ where })
    await db.person.deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: orgIds } } })
    await app.close()
  })

  const http = () => request(app.getHttpServer())
  async function company(plan?: PlanName) {
    const id = randomUUID()
    await db.organization.create({ data: { id, name: 'CFG', slug: `cfg-${id}` } })
    orgIds.push(id)
    if (plan) {
      const row = await db.plan.upsert({ where: { name: plan }, update: {}, create: { name: plan, displayName: plan, priceCents: 0 } })
      await db.subscription.create({ data: { orgId: id, planId: row.id, status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 86_400_000) } })
    }
    return id
  }
  const member = (orgId: string, role: UserRole, data: Partial<Prisma.UserUncheckedCreateInput> = {}) => db.user.create({
    data: {
      orgId, role, email: `${randomUUID()}@cfg.test`, active: true, password: HASH, emailVerifiedAt: new Date(), ...data,
      person: { create: { orgId, name: `Pessoa ${role}`, role: 'Equipe' } },
    } as Prisma.UserUncheckedCreateInput,
    include: { person: true },
  })
  /** Autor de chamada direta ao serviço, sem HTTP. */
  const actorOf = (user: any) => actorSession({ sub: user.id, orgId: user.orgId, personId: user.person?.id, sessionVersion: user.sessionVersion, exp: 4_102_444_800 })
  const session = async (user: any) => (await auth.createSessionPayload(user)).token as string
  const as = async (user: any) => {
    const token = await session(user)
    return (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string) => http()[method](path).auth(token, { type: 'bearer' })
  }
  const audits = (orgId: string, action: string, entityId?: string) => db.auditEvent.findMany({ where: { orgId, action, ...(entityId ? { entityId } : {}) } })
  const fresh = (id: string) => db.user.findUniqueOrThrow({ where: { id }, include: { person: true } })
  const googleLogin = (address: string, hostedDomain: string | null = 'cfg.test') => {
    google.verify.mockResolvedValue({ email: address, sub: 'google-sub', emailVerified: true, hostedDomain })
    return http().post('/auth/google/bff-login').send({ idToken: 'signed-elsewhere' })
  }

  describe('identity and sessions', () => {
    it('first Google sign-in of an unverified account voids the previous password and sessions, once', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { emailVerifiedAt: null })
      const intruder = await session(user)
      const first = await googleLogin(user.email).expect(201)
      expect(first.body.credentialsReset).toBe(true)
      await http().post('/auth/login').send({ email: user.email, password: PASSWORD }).expect(401)
      await http().get('/auth/sessions').auth(intruder, { type: 'bearer' }).expect(401)
      await http().get('/auth/sessions').auth(first.body.token, { type: 'bearer' }).expect(200)
      expect((await googleLogin(user.email).expect(201)).body.credentialsReset).toBeUndefined()
      expect(await audits(org, 'IDENTITY_VERIFIED', user.id)).toHaveLength(1)
      expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null, sessionVersion: { lt: (await fresh(user.id)).sessionVersion } } })).toBe(0)
    })

    it('keeps the password of verified accounts and of people who accepted an e-mailed invitation', async () => {
      const org = await company(), verified = await member(org, 'STAFF'), invited = await member(org, 'STAFF', { emailVerifiedAt: null })
      await db.auditEvent.create({ data: { orgId: org, action: 'INVITE_ACCEPTED', entityType: 'USER', entityId: invited.id, actorUserId: invited.id } })
      for (const user of [verified, invited]) {
        expect((await googleLogin(user.email).expect(201)).body.credentialsReset).toBeUndefined()
        await http().post('/auth/login').send({ email: user.email, password: PASSWORD }).expect(201)
      }
      expect((await fresh(invited.id)).emailVerifiedAt).not.toBeNull()
    })

    it('two simultaneous first Google sign-ins both work and reset only once', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { emailVerifiedAt: null })
      const before = user.sessionVersion
      const results = await Promise.all([googleLogin(user.email), googleLogin(user.email)])
      expect(results.map(result => result.status)).toEqual([201, 201])
      expect((await fresh(user.id)).sessionVersion).toBe(before + 1)
      expect(await audits(org, 'IDENTITY_VERIFIED', user.id)).toHaveLength(1)
    })

    it('rolls everything back when the audit of the Google verification fails', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { emailVerifiedAt: null })
      await failAudit('IDENTITY_VERIFIED', async () => { await googleLogin(user.email).expect(500) })
      expect(await fresh(user.id)).toMatchObject({ emailVerifiedAt: null, password: HASH, sessionVersion: user.sessionVersion })
    })

    it('confirms the e-mail only with the session or the password of the same account', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { emailVerifiedAt: null }), other = await member(org, 'STAFF')
      const token = randomUUID()
      await db.user.update({ where: { id: user.id }, data: { emailVerifyTokenHash: createHash('sha256').update(token).digest('hex'), emailVerifyTokenExpiresAt: new Date(Date.now() + 60_000) } })
      await http().post('/auth/verify-email').send({ token }).expect(403)
      await http().post('/auth/verify-email').send({ token, password: 'Senha-errada-1' }).expect(403)
      await http().post('/auth/verify-email').auth(await session(other), { type: 'bearer' }).send({ token }).expect(403)
      expect((await fresh(user.id)).emailVerifiedAt).toBeNull()
      await http().post('/auth/verify-email').auth(await session(user), { type: 'bearer' }).send({ token }).expect(201)
      expect((await fresh(user.id)).emailVerifiedAt).not.toBeNull()
      await http().post('/auth/verify-email').send({ token, password: PASSWORD }).expect(401)
    })

    it('an account without a password that Google no longer vouches for recovers access by e-mail', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { password: null })
      await googleLogin(user.email, null).expect(401)
      const token = randomUUID()
      // Só o provedor de e-mail fica de fora: o link é o que a recuperação gravaria.
      await db.user.update({ where: { id: user.id }, data: { resetToken: createHash('sha256').update(token).digest('hex'), resetTokenExpiresAt: new Date(Date.now() + 60_000) } })
      await http().post('/auth/reset-password').send({ token, password: 'Senha-recuperada-1' }).expect(201)
      await http().post('/auth/login').send({ email: user.email, password: 'Senha-recuperada-1' }).expect(201)
    })

    it('recovers a Google-only account through the real request, with the e-mail captured instead of sent', async () => {
      const org = await company(), user = await member(org, 'ADMIN', { password: null }), old = await session(user)
      const send = jest.fn().mockResolvedValue({ data: { id: 'capturado' }, error: null }), previous = (auth as any).resend
      ;(auth as any).resend = { emails: { send } }
      try {
        await http().post('/auth/forgot-password').send({ email: user.email }).expect(201)
      } finally { (auth as any).resend = previous }
      expect(send).toHaveBeenCalledTimes(1)
      const { to, html } = send.mock.calls[0][0], token = /reset-password\?token=([\w-]+)/.exec(html)![1]
      expect(to).toBe(user.email)
      await http().post('/auth/reset-password').send({ token, password: 'Senha-recuperada-2' }).expect(201)
      await http().get('/auth/sessions').auth(old, { type: 'bearer' }).expect(401)
      await http().post('/auth/login').send({ email: user.email, password: 'Senha-recuperada-2' }).expect(201)
      await http().post('/auth/reset-password').send({ token, password: 'Senha-recuperada-3' }).expect(401)
    })

    it('Google only signs in addresses it answers for today, verified or not', async () => {
      const org = await company()
      for (const emailVerifiedAt of [new Date(), null]) {
        const user = await member(org, 'ADMIN', { emailVerifiedAt })
        const refused = await googleLogin(user.email, null).expect(401)
        expect(refused.body.code).toBe('GOOGLE_EMAIL_NOT_AUTHORITATIVE')
        // Nada mudou: a senha continua valendo e nenhuma sessão nasceu.
        expect(await fresh(user.id)).toMatchObject({ password: HASH, emailVerifiedAt, sessionVersion: user.sessionVersion })
        expect(await db.userSession.count({ where: { userId: user.id } })).toBe(0)
      }
      const gmail = await member(org, 'STAFF', { email: `cfg${randomUUID().replace(/-/g, '')}@gmail.com` })
      await googleLogin(gmail.email, null).expect(201)
      // A recusa não revela se existe conta com o endereço.
      expect((await googleLogin(`${randomUUID()}@cfg.test`, null).expect(401)).body.code).toBe('GOOGLE_EMAIL_NOT_AUTHORITATIVE')
    })

    it.each([
      ['the session that served as proof ended', (tx: any, user: any) => tx.userSession.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } })],
      ['the account was deactivated', (tx: any, user: any) => tx.user.update({ where: { id: user.id }, data: { active: false } })],
      ['the person was deactivated', (tx: any, user: any) => tx.person.update({ where: { userId: user.id }, data: { active: false } })],
      ['the link expired', (tx: any, user: any) => tx.user.update({ where: { id: user.id }, data: { emailVerifyTokenExpiresAt: new Date(0) } })],
    ])('does not confirm the e-mail when, before writing, %s', async (_label, interfere) => {
      const org = await company(), user = await member(org, 'STAFF', { emailVerifiedAt: null }), token = randomUUID()
      await db.user.update({ where: { id: user.id }, data: { emailVerifyTokenHash: createHash('sha256').update(token).digest('hex'), emailVerifyTokenExpiresAt: new Date(Date.now() + 60_000) } })
      const proof = await auth.sessionProof(`Bearer ${await session(user)}`)
      expect(proof).toMatchObject({ userId: user.id })
      // Outra transação segura a conta: a confirmação já leu o link e espera para gravar.
      const settled = await holding(`SELECT id FROM "User" WHERE id = '${user.id}' FOR UPDATE`,
        () => auth.verifyEmail(token, { session: proof }), tx => interfere(tx, user))
      expect(settled.status).toBe('rejected')
      expect((await fresh(user.id)).emailVerifiedAt).toBeNull()
    })

    it('two simultaneous confirmations of the same link record it once', async () => {
      const org = await company(), user = await member(org, 'STAFF', { emailVerifiedAt: null }), token = randomUUID()
      await db.user.update({ where: { id: user.id }, data: { emailVerifyTokenHash: createHash('sha256').update(token).digest('hex'), emailVerifyTokenExpiresAt: new Date(Date.now() + 60_000) } })
      const results = await Promise.allSettled([auth.verifyEmail(token, { password: PASSWORD }), auth.verifyEmail(token, { password: PASSWORD })])
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(await audits(org, 'IDENTITY_VERIFIED', user.id)).toHaveLength(1)
    })

    it('changing the own password while an administrator changes the access never deadlocks', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN'), members = new OrganizationMembersService(db)
      for (let round = 0; round < 15; round++) {
        const user = await member(org, 'STAFF')
        const results = await Promise.allSettled([
          auth.changePassword({ userId: user.id, orgId: org, currentPassword: PASSWORD, newPassword: 'Senha-nova-D1' }),
          members.updateMember(org, actorOf(admin), user.id, { active: false, expectedUpdatedAt: user.updatedAt.toISOString() }),
        ])
        // Uma pode recusar a outra (sessão inválida ou registro alterado), nunca com erro do banco.
        for (const result of results) if (result.status === 'rejected') expect(result.reason.status).toBeLessThan(500)
        expect(results.some(result => result.status === 'fulfilled')).toBe(true)
      }
    })

    it('two simultaneous password changes: one wins and the other is told so', async () => {
      const org = await company(), user = await member(org, 'STAFF')
      const change = (newPassword: string) => auth.changePassword({ userId: user.id, orgId: org, currentPassword: PASSWORD, newPassword })
      const results = await Promise.allSettled([change('Senha-nova-A1'), change('Senha-nova-B1')])
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(await audits(org, 'PASSWORD_CHANGED', user.id)).toHaveLength(1)
    })

    it('does not change the password when the audit cannot be written', async () => {
      const org = await company(), user = await member(org, 'STAFF')
      await failAudit('PASSWORD_CHANGED', async () => {
        await expect(auth.changePassword({ userId: user.id, orgId: org, currentPassword: PASSWORD, newPassword: 'Senha-nova-C1' })).rejects.toThrow()
      })
      expect(await fresh(user.id)).toMatchObject({ password: HASH, sessionVersion: user.sessionVersion })
    })

    it('a session issued before the person left does not come back on reactivation', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN'), user = await member(org, 'STAFF')
      const old = await session(user)
      const people = new PeopleService(db as any, {} as any, { logInTransaction: async () => ({ id: 'event' }), dispatchPersistedEventWebhook: async () => undefined } as any)
      const toggle = async (active: boolean) => {
        const person = await db.person.findUniqueOrThrow({ where: { id: user.person!.id } })
        await people.updatePerson(person.id, org, { active, expectedUpdatedAt: person.updatedAt.toISOString() }, actorOf(admin))
      }
      await toggle(false)
      await toggle(true)
      await http().get('/auth/sessions').auth(old, { type: 'bearer' }).expect(401)
      expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
    })
  })

  describe('R04 and R08 reproduced', () => {
    it('R08: with more than 20 sessions the list says so and revoking all reaches the hidden ones', async () => {
      const org = await company(), user = await member(org, 'STAFF')
      const tokens = await Promise.all(Array.from({ length: 25 }, () => session(user)))
      const listed = (await http().get('/auth/sessions?include=more').auth(tokens[0], { type: 'bearer' }).expect(200)).body
      expect(listed.sessions).toHaveLength(20)
      expect(listed.hasMore).toBe(true)
      // O BFF anterior não pede e recusa campo que não conhece: a resposta padrão continua igual à de antes.
      const legacy = (await http().get('/auth/sessions').auth(tokens[0], { type: 'bearer' }).expect(200)).body
      expect(Object.keys(legacy).sort()).toEqual(['currentTracked', 'sessions'])
      await http().post('/auth/sessions/revoke-all').auth(tokens[0], { type: 'bearer' }).expect(201)
      expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
      for (const token of tokens) await http().get('/auth/sessions').auth(token, { type: 'bearer' }).expect(401)
      const again = (await http().get('/auth/sessions?include=more').auth(await session(await fresh(user.id)), { type: 'bearer' }).expect(200)).body
      expect(again).toMatchObject({ hasMore: false, sessions: [{ current: true }] })
    })

    it.each([100, 1000])('R08: the members list returns all %s accounts at once, without paging', async total => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN')
      const ids = Array.from({ length: total - 1 }, () => randomUUID())
      await db.user.createMany({ data: ids.map(id => ({ id, orgId: org, email: `${id}@cfg.test`, role: 'STAFF' as const, active: true, emailVerifiedAt: new Date(), createdAt: new Date(Date.now() - 86_400_000) })) })
      await db.person.createMany({ data: ids.map(id => ({ orgId: org, userId: id, name: `Pessoa ${id}`, role: 'Equipe' })) })
      const call = await as(admin)
      const measure = async (path: string) => {
        const started = performance.now()
        const response = await call('get', path).expect(200)
        return { body: response.body, bytes: Buffer.byteLength(response.text), ms: Math.round(performance.now() - started) }
      }
      const members = await measure('/auth/organization/members'), review = await measure('/auth/organization/access-review')
      // Reprodução do CFG-00: a paginação é do CFG-06. A linha de base sai no log do teste.
      expect(members.body.users).toHaveLength(total)
      expect(review.body.accesses).toHaveLength(total - 1)
      console.info(JSON.stringify({ event: 'cfg01_r08_baseline', total, membersBytes: members.bytes, membersMs: members.ms, reviewBytes: review.bytes, reviewMs: review.ms }))
    })

    it('R04: integrations say CONNECTED with no evidence that anything ever worked for the company', async () => {
      const org = await company('PRO'), call = await as(await member(org, 'ADMIN'))
      await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'] } })
      const names = ['WHATSAPP_PROVIDER', 'STRIPE_SECRET_KEY', 'STRIPE_ENABLED', 'RESEND_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
      const saved = Object.fromEntries(names.map(name => [name, process.env[name]]))
      Object.assign(process.env, { STRIPE_SECRET_KEY: 'valor-ficticio', RESEND_API_KEY: 'valor-ficticio', GOOGLE_CLIENT_ID: 'valor-ficticio', GOOGLE_CLIENT_SECRET: 'valor-ficticio', WHATSAPP_PROVIDER: 'mock' })
      delete process.env.STRIPE_ENABLED
      try {
        const { integrations } = (await call('get', '/organization-settings/administrative-summary').expect(200)).body
        // Valor antigo do contrato, mantido; quem diz se há prova é `verified`. Diagnóstico completo: CFG-09.
        expect(integrations.items.map((item: any) => item.verified)).toEqual([false, false, false, false, false])
        expect(Object.fromEntries(integrations.items.map((item: any) => [item.key, item.state]))).toEqual({
          whatsapp: 'CONNECTED', webhooks: 'CONNECTED', billing: 'CONNECTED', email: 'CONNECTED', google: 'CONNECTED',
        })
        const hook = await db.webhookEndpoint.findFirstOrThrow({ where: { orgId: org } })
        await db.webhookDelivery.create({ data: { endpointId: hook.id, eventType: 'X', payload: {}, status: 'SUCCESS', lastAttemptAt: new Date() } })
        const proven = (await call('get', '/organization-settings/administrative-summary').expect(200)).body.integrations.items
        expect(proven.filter((item: any) => item.verified).map((item: any) => item.key)).toEqual(['webhooks'])
        // O endereço mudou depois da última entrega: o novo ainda não provou nada.
        await db.webhookEndpoint.update({ where: { id: hook.id }, data: { url: 'https://example.com/outro' } })
        // Mensagens entregues por outro provedor (simulação antiga) e assinatura cancelada com referência gravada também não provam.
        await db.subscription.update({ where: { orgId: org }, data: { status: 'CANCELED', billingProvider: 'STRIPE', billingExternalRef: `sub_${randomUUID()}`, billingProviderEventAt: new Date() } })
        const after = (await call('get', '/organization-settings/administrative-summary').expect(200)).body.integrations.items
        expect(after.filter((item: any) => item.verified)).toEqual([])
        expect(after.find((item: any) => item.key === 'billing').state).toBe('ATTENTION')
      } finally {
        for (const name of names) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]
      }
    })
  })

  describe('invitations and plan limit', () => {
    const invite = async (admin: any, address: string, status: number) =>
      (await as(admin))('post', '/auth/invite').send({ email: address, role: 'STAFF' }).expect(status)

    it('revoking frees the e-mail for another company and keeps the audit', async () => {
      const a = await company('PRO'), b = await company('PRO')
      const adminA = await member(a, 'ADMIN'), adminB = await member(b, 'ADMIN')
      const address = `${randomUUID()}@cfg.test`
      const created = await invite(adminA, address, 201)
      await invite(adminB, address, 400)
      await (await as(adminB))('post', `/auth/invites/${created.body.id}/revoke`).expect(404)
      await (await as(adminA))('post', `/auth/invites/${created.body.id}/revoke`).expect(201)
      await invite(adminB, address, 201)
      expect((await audits(a, 'INVITE_REVOKED', created.body.id))[0]).toMatchObject({ actorUserId: adminA.id, metadata: { invitedEmail: address, role: 'STAFF' } })
      // Repetir a revogação não é erro nem duplica o registro.
      await (await as(adminA))('post', `/auth/invites/${created.body.id}/revoke`).expect(201)
      expect(await audits(a, 'INVITE_REVOKED', created.body.id)).toHaveLength(1)
      expect((await audits(a, 'INVITE_CREATED', created.body.id))[0].actorUserId).toBe(adminA.id)
    })

    it('frees invitations revoked before this version, writing the audit in the company that had invited', async () => {
      const a = await company(), b = await company('PRO'), admin = await member(b, 'ADMIN'), address = `${randomUUID()}@cfg.test`
      const old = await db.user.create({ data: { orgId: a, email: address, role: 'STAFF', active: false, inviteToken: null, inviteExpiresAt: new Date() } })
      await invite(admin, address, 201)
      expect(await audits(a, 'INVITE_EMAIL_RELEASED', old.id)).toHaveLength(1)
      expect(await audits(b, 'INVITE_EMAIL_RELEASED')).toHaveLength(0)
    })

    it('never frees an account that was accepted, deactivated or still has a valid invitation', async () => {
      const a = await company(), b = await company('PRO'), admin = await member(b, 'ADMIN')
      const active = await member(a, 'STAFF'), inactive = await member(a, 'STAFF', { active: false })
      const pending = await db.user.create({ data: { orgId: a, email: `${randomUUID()}@cfg.test`, role: 'STAFF', active: false, inviteToken: randomUUID(), inviteExpiresAt: new Date(Date.now() + 60_000) } })
      for (const user of [active, inactive, pending]) {
        await invite(admin, user.email, 400)
        expect((await fresh(user.id)).orgId).toBe(a)
      }
    })

    it('an invitation that got a password through recovery can still be renewed and accepted', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN')
      const stuck = await db.user.create({ data: { orgId: org, email: `${randomUUID()}@cfg.test`, role: 'STAFF', active: false, password: HASH, inviteToken: randomUUID(), inviteExpiresAt: new Date(Date.now() + 60_000) } })
      await (await as(admin))('post', `/auth/invites/${stuck.id}/resend`).expect(201)
      const token = new URL(email.sendInvite.mock.calls[0][1]).searchParams.get('token')
      await http().post('/auth/accept-invite').send({ email: stuck.email, token, name: 'Ana', password: 'Senha-aceite-1' }).expect(201)
      expect(await fresh(stuck.id)).toMatchObject({ active: true, emailVerifiedAt: expect.any(Date) })
    })

    it('ten simultaneous invitations never pass the plan limit', async () => {
      const org = await company('STARTER'), admin = await member(org, 'ADMIN')
      const call = await as(admin)
      const results = await Promise.all(Array.from({ length: 10 }, () => call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' })))
      expect(results.filter(result => result.status === 201)).toHaveLength(4)
      expect(results.filter(result => result.status !== 201).every(result => result.body.code === 'USER_LIMIT_REACHED')).toBe(true)
      expect(await db.user.count({ where: { orgId: org } })).toBe(5)
    })

    it.each([['FREE', 2], ['STARTER', 5], ['PRO', 10]] as Array<[PlanName, number]>)('%s allows %s people, counting pending invitations', async (plan, limit) => {
      const org = await company(plan), admin = await member(org, 'ADMIN'), call = await as(admin)
      for (let used = 1; used < limit; used++) await call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' }).expect(201)
      const refused = await call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' }).expect(403)
      expect(refused.body.code).toBe('USER_LIMIT_REACHED')
      // O resumo administrativo conta os mesmos convites que o limite.
      const { access } = (await call('get', '/organization-settings/administrative-summary').expect(200)).body
      expect(access.activeMemberCount + access.pendingInviteCount).toBe(limit)
    })

    it('BUSINESS has no practical limit', async () => {
      const org = await company('BUSINESS'), call = await as(await member(org, 'ADMIN'))
      for (let index = 0; index < 12; index++) await call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' }).expect(201)
    })

    it.each([
      ['SUSPENDED', 60_000, 403], ['CANCELED', 60_000, 403], ['PAST_DUE', 60_000, 403],
      ['TRIALING', -60_000, 403], ['TRIALING', 60_000, 201], ['ACTIVE', -60_000, 201],
    ] as Array<[any, number, number]>)('subscription %s ending in %s ms: inviting answers %s, and nobody loses access', async (status, remaining, expected) => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN'), call = await as(admin)
      await db.subscription.update({ where: { orgId: org }, data: { status, currentPeriodEnd: new Date(Date.now() + remaining) } })
      const result = await call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' }).expect(expected)
      if (expected === 403) expect(result.body.code).toBe('SUBSCRIPTION_RESTRICTED')
      await http().post('/auth/login').send({ email: admin.email, password: PASSWORD }).expect(201)
    })

    it('a downgrade confirmed while the invitation waits is the limit that counts', async () => {
      const org = await company('PRO'), call = await as(await member(org, 'ADMIN'))
      await member(org, 'STAFF')
      const free = await db.plan.upsert({ where: { name: 'FREE' }, update: {}, create: { name: 'FREE', displayName: 'FREE', priceCents: 0 } })
      const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
        async () => call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' }),
        tx => tx.subscription.update({ where: { orgId: org }, data: { planId: free.id } }))
      expect(result.value.body.code).toBe('USER_LIMIT_REACHED')
      expect(await db.user.count({ where: { orgId: org } })).toBe(2)
    })

    it('two companies freeing old invitations from each other at the same time never deadlock', async () => {
      const a = await company('BUSINESS'), b = await company('BUSINESS')
      const callA = await as(await member(a, 'ADMIN')), callB = await as(await member(b, 'ADMIN'))
      const old = async (orgId: string) => (await db.user.create({ data: { orgId, email: `${randomUUID()}@cfg.test`, role: 'STAFF', active: false, inviteToken: null, inviteExpiresAt: new Date() } })).email
      for (let round = 0; round < 15; round++) {
        const [fromA, fromB] = [await old(a), await old(b)]
        const results = await Promise.all([callA('post', '/auth/invite').send({ email: fromB, role: 'STAFF' }), callB('post', '/auth/invite').send({ email: fromA, role: 'STAFF' })])
        expect(results.map(result => result.status)).toEqual([201, 201])
      }
      expect(await audits(a, 'INVITE_EMAIL_RELEASED')).toHaveLength(15)
      expect(await audits(b, 'INVITE_EMAIL_RELEASED')).toHaveLength(15)
    })

    it('keeps the old invitation when the audit of the release or the new invitation fails', async () => {
      const a = await company(), b = await company('PRO'), call = await as(await member(b, 'ADMIN'))
      const old = await db.user.create({ data: { orgId: a, email: `${randomUUID()}@cfg.test`, role: 'STAFF', active: false, inviteToken: null, inviteExpiresAt: new Date() } })
      for (const action of ['INVITE_EMAIL_RELEASED', 'INVITE_CREATED']) await failAudit(action, async () => { await call('post', '/auth/invite').send({ email: old.email, role: 'STAFF' }).expect(500) })
      expect(await db.user.findUnique({ where: { id: old.id } })).toMatchObject({ orgId: a, active: false })
      expect(await audits(a, 'INVITE_EMAIL_RELEASED')).toHaveLength(0)
      expect(email.sendInvite).not.toHaveBeenCalled()
    })

    it('two companies inviting the same e-mail at once: one wins, the other gets a clear answer', async () => {
      const admins = [await member(await company('PRO'), 'ADMIN'), await member(await company('PRO'), 'ADMIN')]
      const address = `${randomUUID()}@cfg.test`
      const calls = await Promise.all(admins.map(admin => as(admin)))
      const results = await Promise.all(calls.map(call => call('post', '/auth/invite').send({ email: address, role: 'STAFF' })))
      expect(results.map(result => result.status).sort()).toEqual([201, expect.any(Number)])
      expect(results.find(result => result.status !== 201)!.body.message).toBe('Este e-mail já possui uma conta ou convite.')
    })

    it('does not block people already above the limit, only new access and reactivation', async () => {
      const org = await company(), admin = await member(org, 'ADMIN')
      const team = [await member(org, 'STAFF'), await member(org, 'STAFF'), await member(org, 'STAFF')]
      for (const user of team) await http().post('/auth/login').send({ email: user.email, password: PASSWORD }).expect(201)
      const call = await as(admin), target = await fresh(team[0].id)
      await call('patch', `/auth/organization/members/${target.id}`).send({ active: false, expectedUpdatedAt: target.updatedAt.toISOString() }).expect(200)
      const inactive = await fresh(target.id)
      const refused = await call('patch', `/auth/organization/members/${target.id}`).send({ active: true, expectedUpdatedAt: inactive.updatedAt.toISOString() }).expect(403)
      expect(refused.body.code).toBe('USER_LIMIT_REACHED')
    })
  })

  describe('unverified accounts, authorship and access review', () => {
    it('an unverified account neither grants access nor configures webhooks, but can still remove them', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN', { emailVerifiedAt: null }), staff = await member(org, 'STAFF')
      const endpoint = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'] } })
      const call = await as(admin)
      const refused = [
        await call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'ADMIN' }),
        await call('patch', `/auth/organization/members/${staff.id}`).send({ role: 'ADMIN', expectedUpdatedAt: staff.updatedAt.toISOString() }),
        await call('post', '/webhooks').send({ url: 'https://example.com/new', events: ['X'] }),
        await call('put', `/webhooks/${endpoint.id}`).send({ url: 'https://example.com/other' }),
      ]
      expect(refused.map(result => [result.status, result.body.code])).toEqual(Array(4).fill([403, 'EMAIL_VERIFICATION_REQUIRED']))
      await call('put', `/webhooks/${endpoint.id}`).send({ active: false }).expect(200)
      await call('patch', `/auth/organization/members/${staff.id}`).send({ active: false, expectedUpdatedAt: staff.updatedAt.toISOString() }).expect(200)
    })

    it('treats every role change that opens a new route as a grant, in the 20 pairs', async () => {
      const org = await company('BUSINESS'), admin = await member(org, 'ADMIN', { emailVerifiedAt: null }), call = await as(admin)
      const roles: UserRole[] = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR']
      for (const from of roles) for (const to of roles.filter(role => role !== from)) {
        // A API não atribui CONTRACTOR por esta rota: o corpo é recusado antes de qualquer regra.
        const expected = to === 'CONTRACTOR' ? 400 : grantsAccess(from, to) ? 403 : 200
        const target = await member(org, from)
        const result = await call('patch', `/auth/organization/members/${target.id}`).send({ role: to, expectedUpdatedAt: target.updatedAt.toISOString() })
        expect({ from, to, status: result.status }).toEqual({ from, to, status: expected })
        expect((await fresh(target.id)).role).toBe(expected === 200 ? to : from)
      }
    })

    it('a token issued with the previous role stops working after the change', async () => {
      const org = await company('PRO'), call = await as(await member(org, 'ADMIN')), viewer = await member(org, 'STAFF')
      const old = await session(viewer)
      await http().get('/auth/sessions').auth(old, { type: 'bearer' }).expect(200)
      await call('patch', `/auth/organization/members/${viewer.id}`).send({ role: 'VIEWER', expectedUpdatedAt: viewer.updatedAt.toISOString() }).expect(200)
      await http().get('/auth/sessions').auth(old, { type: 'bearer' }).expect(401)
    })

    const writes: Array<[string, (call: any, hook: string, invite: string, other: any, delivery: string) => any]> = [
      ['creating a webhook', call => call('post', '/webhooks').send({ url: 'https://example.com/novo', events: ['X'] })],
      ['changing where a webhook sends data', (call, hook) => call('put', `/webhooks/${hook}`).send({ url: 'https://example.com/outro' })],
      ['deleting a webhook', (call, hook) => call('delete', `/webhooks/${hook}`)],
      ['saving company settings', call => call('patch', '/organization-settings').send({ name: 'Outro', expected: { name: 'CFG' } })],
      ['changing automations', call => call('post', '/executions/mode').send({ mode: 'manual' })],
      ['revoking an invitation', (call, _hook, invite) => call('post', `/auth/invites/${invite}/revoke`)],
      ['resending an invitation', (call, _hook, invite) => call('post', `/auth/invites/${invite}/resend`)],
      ['inviting someone', call => call('post', '/auth/invite').send({ email: `${randomUUID()}@cfg.test`, role: 'STAFF' })],
      ['changing a member access', (call, _hook, _invite, other) => call('patch', `/auth/organization/members/${other.id}`).send({ active: false, expectedUpdatedAt: other.updatedAt.toISOString() })],
      ['deactivating a person', (call, _hook, _invite, other) => call('patch', `/people/${other.person.id}`).send({ active: false, expectedUpdatedAt: other.person.updatedAt.toISOString() })],
      ['replaying a webhook delivery', (call, _hook, _invite, _other, delivery) => call('post', `/webhooks/deliveries/${delivery}/replay`)],
    ]
    const demotions: Array<[string, number, (tx: any, user: any) => Promise<unknown>]> = [
      ['lost the role', 403, (tx, user) => tx.user.update({ where: { id: user.id }, data: { role: 'STAFF' } })],
      ['was deactivated', 403, (tx, user) => tx.user.update({ where: { id: user.id }, data: { active: false } })],
      ['had the person deactivated', 403, (tx, user) => tx.person.update({ where: { userId: user.id }, data: { active: false } })],
      ['ended this session', 401, (tx, user) => tx.userSession.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } })],
      ['ended every session', 401, (tx, user) => tx.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } })],
      ['changed the password', 401, (tx, user) => tx.user.update({ where: { id: user.id }, data: { password: `${HASH}x` } })],
      ['lost and regained the role', 401, async (tx, user) => {
        await tx.user.update({ where: { id: user.id }, data: { role: 'STAFF' } })
        await tx.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } })
      }],
    ]
    it.each(writes.flatMap(write => demotions.map(demotion => [...write, ...demotion] as const)))('%s: refused when the author, while waiting, %s', async (_write, run, _demotion, status, demote) => {
      const org = await company('PRO'), author = await member(org, 'ADMIN'), other = await member(org, 'STAFF'), call = await as(author)
      const hook = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'] } })
      const invite = await db.user.create({ data: { orgId: org, email: `${randomUUID()}@cfg.test`, role: 'STAFF', active: false, inviteToken: randomUUID(), inviteExpiresAt: new Date(Date.now() + 60_000) } })
      const delivery = await db.webhookDelivery.create({ data: { endpointId: hook.id, eventType: 'X', payload: {}, status: 'FAILED' } })
      const before = await db.auditEvent.count({ where: { orgId: org } }), users = await db.user.count({ where: { orgId: org } })
      queue.addJob.mockReset()
      const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`, async () => run(call, hook.id, invite.id, other, delivery.id), tx => demote(tx, author))
      expect(result.value.status).toBe(status)
      expect(queue.addJob).not.toHaveBeenCalled()
      expect(email.sendInvite).not.toHaveBeenCalled()
      expect(await db.user.count({ where: { orgId: org } })).toBe(users)
      expect(await fresh(other.id)).toMatchObject({ active: true, person: { active: true } })
      expect((await db.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status).toBe('FAILED')
      expect(await db.webhookEndpoint.findMany({ where: { orgId: org }, select: { id: true, url: true } })).toEqual([{ id: hook.id, url: hook.url }])
      expect(await db.organization.findUniqueOrThrow({ where: { id: org } })).toMatchObject({ name: 'CFG' })
      expect(await db.organizationExecutionConfig.findUnique({ where: { orgId: org } })).toBeNull()
      expect(await db.user.findUnique({ where: { id: invite.id } })).not.toBeNull()
      expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(before)
    })

    it('an operation already authorized finishes, and ending the session waits for it', async () => {
      const org = await company(), admin = await member(org, 'ADMIN'), token = await session(admin)
      const [{ id: sid }] = await db.userSession.findMany({ where: { userId: admin.id } })
      const hook = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'] } })
      let ending!: Promise<any>
      // A alteração já conferiu a sessão e espera a linha do webhook; o encerramento chega depois e espera por ela.
      const change: any = await holding(`SELECT id FROM "WebhookEndpoint" WHERE id = '${hook.id}' FOR UPDATE`,
        async () => http().put(`/webhooks/${hook.id}`).auth(token, { type: 'bearer' }).send({ events: ['Y'] }),
        async (_tx, pid) => { ending = auth.revokeSession({ ...actorOf(admin), sid, sessionId: sid }); ending.catch(() => undefined); await waitForWaiters(pid, 2) })
      expect(change.value.status).toBe(200)
      await expect(ending).resolves.toEqual({ revoked: true })
      await http().put(`/webhooks/${hook.id}`).auth(token, { type: 'bearer' }).send({ events: ['Z'] }).expect(401)
      expect((await db.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } })).events).toEqual(['Y'])
    })

    it('ending a session while an administrator changes the same access never deadlocks', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN'), members = new OrganizationMembersService(db)
      for (let round = 0; round < 15; round++) {
        const user = await member(org, 'STAFF')
        await session(user)
        const [{ id: sid }] = await db.userSession.findMany({ where: { userId: user.id } })
        const own = { ...actorOf(user), sid }
        const results = await Promise.allSettled([
          auth.revokeSession({ ...own, sessionId: sid }),
          members.updateMember(org, actorOf(admin), user.id, { active: false, expectedUpdatedAt: user.updatedAt.toISOString() }),
        ])
        for (const result of results) if (result.status === 'rejected') expect(result.reason.status).toBeLessThan(500)
        expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
      }
    })

    /** Gravações com o mesmo portão, em separado para não multiplicar a matriz. */
    it.each([
      ['lost the role', 403, (tx: any, id: string) => tx.user.update({ where: { id }, data: { role: 'STAFF' } })],
      ['ended this session', 401, (tx: any, id: string) => tx.userSession.updateMany({ where: { userId: id }, data: { revokedAt: new Date() } })],
      ['had the session expire', 401, (tx: any, id: string) => tx.userSession.updateMany({ where: { userId: id }, data: { expiresAt: new Date(Date.now() - 1_000) } })],
    ] as Array<[string, number, (tx: any, id: string) => Promise<unknown>]>)('completing the access review and removing a person are refused when the author, while waiting, %s', async (_label, status, demote) => {
      const org = await company('PRO'), other = await member(org, 'STAFF')
      for (const run of ['review', 'person'] as const) {
        const author = await member(org, 'ADMIN'), call = await as(author)
        await db.auditEvent.create({ data: { orgId: org, action: 'IDENTITY_VERIFIED', entityType: 'USER', entityId: author.id, actorUserId: author.id, metadata: { method: 'EMAIL' } } })
        const { snapshot } = (await call('get', '/auth/organization/access-review').expect(200)).body
        const before = await db.auditEvent.count({ where: { orgId: org } }), events = await db.timelineEvent.count({ where: { orgId: org } })
        const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
          async () => run === 'review' ? call('post', '/auth/organization/access-review/complete').send({ snapshot: snapshot ?? 'x'.repeat(64) }) : call('delete', `/people/${other.person!.id}`),
          tx => demote(tx, author.id))
        expect({ run, status: result.value.status }).toEqual({ run, status })
        expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(before)
        expect(await db.timelineEvent.count({ where: { orgId: org } })).toBe(events)
        expect(await fresh(other.id)).toMatchObject({ active: true, person: { active: true } })
      }
    })

    it('the token expiring while the change waits refuses it', async () => {
      const org = await company(), admin = await member(org, 'ADMIN'), jwt = app.get(JwtService, { strict: false })
      const { iat: _iat, exp: _exp, ...claims } = jwt.decode(await session(admin)) as any
      const token = jwt.sign(claims, { expiresIn: '3s' }), { exp } = jwt.decode(token) as any
      const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
        async () => http().patch('/organization-settings').auth(token, { type: 'bearer' }).send({ name: 'Outro', expected: { name: 'CFG' } }),
        () => new Promise(resolve => setTimeout(resolve, exp * 1000 - Date.now() + 50)))
      expect(result.value.status).toBe(401)
      expect(await db.organization.findUniqueOrThrow({ where: { id: org } })).toMatchObject({ name: 'CFG' })
      expect(await audits(org, 'ORGANIZATION_SETTINGS_UPDATED')).toHaveLength(0)
    })

    it('the session has to belong to the same account, person and company, and to the current version', async () => {
      const org = await company(), admin = await member(org, 'ADMIN'), colleague = await member(org, 'ADMIN'), stranger = await member(await company(), 'ADMIN')
      const sidOf = async (user: any) => { await session(user); return (await db.userSession.findFirstOrThrow({ where: { userId: user.id } })).id }
      const webhooks = app.get(WebhookService), actor = actorOf(admin), url = 'https://example.com/hook'
      const create = (change: object) => webhooks.createEndpoint(org, { url, events: ['X'] } as any, { ...actor, ...change })
      await expect(create({ sid: await sidOf(colleague) })).rejects.toMatchObject({ status: 401 })
      await expect(create({ sid: await sidOf(stranger) })).rejects.toMatchObject({ status: 401 })
      await expect(create({ sessionVersion: actor.sessionVersion + 1 })).rejects.toMatchObject({ status: 401 })
      await expect(create({ personId: colleague.person!.id })).rejects.toMatchObject({ status: 403 })
      await expect(create({ exp: null })).rejects.toMatchObject({ status: 401 })
      expect(await db.webhookEndpoint.count({ where: { orgId: org } })).toBe(0)
      // Token emitido antes das sessões por aparelho: sem `sid`, com versão e prazo.
      await expect(create({})).resolves.toMatchObject({ url })
      await expect(create({ sid: await sidOf(admin) })).resolves.toMatchObject({ url })
    })

    it('a manager keeps creating, changing and removing webhooks, and loses it with the role', async () => {
      const org = await company('PRO'), manager = await member(org, 'MANAGER'), call = await as(manager)
      const { id } = (await call('post', '/webhooks').send({ url: 'https://example.com/a', events: ['X'] }).expect(201)).body.data
      await call('put', `/webhooks/${id}`).send({ events: ['Y'] }).expect(200)
      const before = await db.auditEvent.count({ where: { orgId: org } })
      const refused: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
        async () => call('put', `/webhooks/${id}`).send({ events: ['Z'] }), tx => tx.user.update({ where: { id: manager.id }, data: { role: 'STAFF' } }))
      expect(refused.value.status).toBe(403)
      expect((await db.webhookEndpoint.findUniqueOrThrow({ where: { id } })).events).toEqual(['Y'])
      expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(before)
      await (await as(await member(org, 'MANAGER')))('delete', `/webhooks/${id}`).expect(200)
    })

    it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])('session expiry does not depend on the time zone of the database (%s)', async zone => {
      const org = await company(), admin = await member(org, 'ADMIN')
      await session(admin)
      const { id: sid } = await db.userSession.findFirstOrThrow({ where: { userId: admin.id } }), actor = { ...actorOf(admin), sid }
      const check = (expiresAt: Date) => db.$transaction(async tx => {
        await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE '${zone}'`)
        await tx.userSession.update({ where: { id: sid }, data: { expiresAt } })
        await assertActiveAdmin(tx, org, actor)
      })
      await expect(check(new Date(Date.now() + 60_000))).resolves.toBeUndefined()
      await expect(check(new Date(Date.now() - 60_000))).rejects.toMatchObject({ status: 401 })
    })

    it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])('signing in, reading and listing sessions keep the real time on a database in %s', async zone => {
      const org = await company(), user = await member(org, 'STAFF'), jwt = app.get(JwtService, { strict: false })
      const address = new URL(process.env.DATABASE_URL!)
      address.searchParams.set('options', `-c TimeZone=${zone}`)
      const zoned = new PrismaClient({ datasources: { db: { url: address.toString() } } })
      try {
        expect(await zoned.$queryRaw`SHOW TIME ZONE`).toEqual([{ TimeZone: zone }])
        const local = new AuthService(zoned as any, jwt, {} as any, { get: () => undefined } as any), started = Date.now()
        const claims = jwt.decode((await local.createSessionPayload(user)).token) as any
        const { sessions } = await local.listSessions({ userId: user.id, orgId: org, sid: claims.sid } as any)
        for (const value of [sessions[0].createdAt, sessions[0].lastSeenAt]) expect(Math.abs(new Date(value).getTime() - started)).toBeLessThan(30_000)
        await expect(validatePersistedSession(zoned as any, claims)).resolves.toMatchObject({ sub: user.id })
        // Sessão já existente sem uso há mais de 5 minutos: o último acesso avança para agora, nem antes nem depois.
        await db.userSession.update({ where: { id: claims.sid }, data: { lastSeenAt: new Date(started - 6 * 60_000) } })
        await validatePersistedSession(zoned as any, claims)
        expect(Math.abs((await db.userSession.findUniqueOrThrow({ where: { id: claims.sid } })).lastSeenAt.getTime() - started)).toBeLessThan(30_000)
        // O token ainda vale, mas o prazo gravado venceu há um minuto.
        await db.userSession.update({ where: { id: claims.sid }, data: { expiresAt: new Date(started - 60_000) } })
        await expect(validatePersistedSession(zoned as any, claims)).rejects.toMatchObject({ status: 401 })
        expect((await local.listSessions({ userId: user.id, orgId: org, sid: claims.sid } as any)).sessions).toEqual([])
      } finally { await zoned.$disconnect() }
    })

    describe('ending sessions of the own account', () => {
      const losses: Array<[string, (tx: any, user: any, sid: string) => Promise<unknown>]> = [
        ['this session was ended', (tx, _user, sid) => tx.userSession.update({ where: { id: sid }, data: { revokedAt: new Date() } })],
        ['every session was ended', (tx, user) => tx.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } })],
        ['this session expired', (tx, _user, sid) => tx.userSession.update({ where: { id: sid }, data: { expiresAt: new Date(Date.now() - 1_000) } })],
      ]
      it.each(losses.flatMap(loss => (['one', 'all'] as const).map(which => [which, ...loss] as const)))('ending %s is refused when, while waiting, %s', async (which, _label, lose) => {
        const org = await company(), user = await member(org, 'CONTRACTOR'), token = await session(user), other = await session(user)
        const jwt = app.get(JwtService, { strict: false }), sid = (jwt.decode(token) as any).sid, target = (jwt.decode(other) as any).sid
        const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
          async () => which === 'one' ? http().delete(`/auth/sessions/${target}`).auth(token, { type: 'bearer' }) : http().post('/auth/sessions/revoke-all').auth(token, { type: 'bearer' }),
          tx => lose(tx, user, sid))
        expect(result.value.status).toBe(401)
        expect((await db.userSession.findUniqueOrThrow({ where: { id: target } })).revokedAt).toBeNull()
        expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(0)
      })

      it('a request already authorized finishes, and signing out of this device waits for it', async () => {
        const org = await company(), user = await member(org, 'STAFF'), token = await session(user), other = await session(user)
        const target = (app.get(JwtService, { strict: false }).decode(other) as any).sid
        let leaving!: Promise<any>
        // Já conferiu a própria sessão e espera a linha do outro aparelho; o "Sair" chega depois.
        const result: any = await holding(`SELECT id FROM "UserSession" WHERE id = '${target}' FOR UPDATE`,
          async () => http().delete(`/auth/sessions/${target}`).auth(token, { type: 'bearer' }),
          async (_tx, pid) => { leaving = http().post('/auth/logout').auth(token, { type: 'bearer' }).then(value => value); await waitForWaiters(pid, 2) })
        expect(result.value.status).toBe(200)
        expect((await leaving).status).toBe(201)
        expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
      })

      it('two devices ending each other: one wins, the other is told to sign in, never a deadlock', async () => {
        const org = await company(), jwt = app.get(JwtService, { strict: false })
        for (let round = 0; round < 15; round++) {
          const user = await member(org, 'STAFF'), a = await session(user), b = await session(user)
          const end = (token: string, target: string) => http().delete(`/auth/sessions/${(jwt.decode(target) as any).sid}`).auth(token, { type: 'bearer' })
          const results = await Promise.all([end(a, b), end(b, a)])
          expect(results.map(result => result.status).sort()).toEqual([200, 401])
          expect(await db.userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(1)
        }
      })

      it('ending the current device works, and a token from before sessions per device can still end all', async () => {
        const org = await company(), user = await member(org, 'STAFF'), token = await session(user), other = await session(user), jwt = app.get(JwtService, { strict: false })
        const { sid, iat: _iat, exp: _exp, ...claims } = jwt.decode(token) as any
        await http().delete(`/auth/sessions/${sid}`).auth(token, { type: 'bearer' }).expect(200)
        await http().get('/auth/sessions').auth(token, { type: 'bearer' }).expect(401)
        await http().post('/auth/sessions/revoke-all').auth(jwt.sign(claims), { type: 'bearer' }).expect(201)
        await http().get('/auth/sessions').auth(other, { type: 'bearer' }).expect(401)
      })

      it('changing the password is proven by the current password, not by the session', async () => {
        const org = await company(), user = await member(org, 'STAFF'), token = await session(user)
        const result: any = await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
          async () => http().post('/auth/change-password').auth(token, { type: 'bearer' }).send({ currentPassword: PASSWORD, newPassword: 'Senha-nova-R31' }),
          tx => tx.userSession.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } }))
        expect(result.value.status).toBe(201)
        await http().post('/auth/login').send({ email: user.email, password: 'Senha-nova-R31' }).expect(201)
      })
    })

    it('replays a failed delivery once, only to an active address and for a verified administrator', async () => {
      const org = await company('PRO'), admin = await member(org, 'ADMIN'), unverified = await member(org, 'ADMIN', { emailVerifiedAt: null })
      const hook = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'], active: false } })
      const delivery = await db.webhookDelivery.create({ data: { endpointId: hook.id, eventType: 'X', payload: {}, status: 'FAILED' } })
      const path = `/webhooks/deliveries/${delivery.id}/replay`
      queue.addJob.mockReset().mockResolvedValue({ id: 'job' })
      expect((await (await as(admin))('post', path)).status).toBe(409)
      await db.webhookEndpoint.update({ where: { id: hook.id }, data: { active: true } })
      expect((await (await as(unverified))('post', path)).body.code).toBe('EMAIL_VERIFICATION_REQUIRED')
      expect(queue.addJob).not.toHaveBeenCalled()
      const call = await as(admin)
      const results = await Promise.all([call('post', path), call('post', path)])
      expect(results.filter(result => result.status === 201)).toHaveLength(1)
      expect(queue.addJob).toHaveBeenCalledTimes(1)
      expect(await audits(org, 'WEBHOOK_REPLAY_REQUESTED', hook.id)).toHaveLength(1)
    })

    it('records who created, changed and removed a webhook without the address path or the secret', async () => {
      const org = await company(), admin = await member(org, 'ADMIN'), call = await as(admin)
      const id = (await call('post', '/webhooks').send({ url: 'https://example.com/hook?token=segredo', events: ['X'] }).expect(201)).body.data.id
      await call('put', `/webhooks/${id}`).send({ events: ['Y'] }).expect(200)
      await call('delete', `/webhooks/${id}`).expect(200)
      const events = await db.auditEvent.findMany({ where: { orgId: org, entityId: id }, orderBy: { createdAt: 'asc' } })
      expect(events.map(event => event.action)).toEqual(['WEBHOOK_CREATED', 'WEBHOOK_UPDATED', 'WEBHOOK_DELETED'])
      expect(events.every(event => event.actorUserId === admin.id)).toBe(true)
      expect(JSON.stringify(events)).not.toContain('segredo')
    })

    it('lists earlier access and webhooks for review, removes nothing and stays inside the company', async () => {
      const org = await company('PRO'), foreign = await company('PRO')
      const earlier = new Date(Date.now() - 86_400_000)
      const second = await member(org, 'ADMIN', { createdAt: earlier })
      await member(foreign, 'ADMIN', { createdAt: earlier })
      const hook = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://usuario:senha-ficticia@example.com/hook?token=marcador-ficticio', secret: 's', events: ['X'], createdAt: earlier } })
      const owner = await member(org, 'ADMIN', { createdAt: earlier })
      await member(org, 'STAFF', { createdAt: new Date(Date.now() + 1000) })
      const call = await as(owner)
      const review = (await call('get', '/auth/organization/access-review').expect(200)).body
      expect(review).toMatchObject({ required: true, accesses: [{ id: second.id, grantedByUserId: null }], webhooks: [{ id: hook.id, origin: 'https://example.com', createdByUserId: null }] })
      expect(JSON.stringify(review)).not.toMatch(/secret|password|inviteToken|ficticia|ficticio/)
      const complete = (snapshot: string) => call('post', '/auth/organization/access-review/complete').send({ snapshot })
      await complete('sem-lista').expect(400)
      // Um item mudou depois de exibido: não dá para reconhecer o que não foi visto.
      await db.webhookEndpoint.update({ where: { id: hook.id }, data: { url: 'https://outro.example/hook' } })
      expect((await complete(review.snapshot).expect(409)).body.code).toBe('ACCESS_REVIEW_OUTDATED')
      const current = (await call('get', '/auth/organization/access-review').expect(200)).body
      expect(current.webhooks[0].origin).toBe('https://outro.example')
      await complete(current.snapshot).expect(201)
      expect((await call('get', '/auth/organization/access-review')).body.required).toBe(false)
      expect(await fresh(second.id)).toMatchObject({ active: true })
      expect((await db.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } })).active).toBe(true)
    })
  })

  describe('settings and automations', () => {
    it('does not undo what another administrator saved, and accepts changes to different fields', async () => {
      const org = await company(), call = await as(await member(org, 'ADMIN'))
      const read = { name: 'CFG', timezone: 'America/Sao_Paulo', currency: 'BRL' }
      await call('patch', '/organization-settings').send({ timezone: 'America/Manaus', expected: read }).expect(200)
      await call('patch', '/organization-settings').send({ name: 'Novo nome', expected: read }).expect(200)
      expect((await call('patch', '/organization-settings').send({ timezone: 'UTC' }).expect(409)).body.code).toBe('SETTINGS_PRECONDITION_REQUIRED')
      const conflict = await call('patch', '/organization-settings').send({ timezone: 'UTC', expected: read }).expect(409)
      expect(conflict.body.code).toBe('SETTINGS_CONCURRENT_MODIFICATION')
      expect(await db.organization.findUniqueOrThrow({ where: { id: org } })).toMatchObject({ name: 'Novo nome', timezone: 'America/Manaus' })
    })

    it('combines automation switches changed at the same time and records the author', async () => {
      const org = await company(), admin = await member(org, 'ADMIN'), call = await as(admin)
      const keys = ['allowAutomaticCharge', 'allowWhatsAppAuto', 'allowOverdueReminderAuto', 'allowRiskReviewEscalation']
      const results = await Promise.all(keys.map(key => call('post', '/executions/mode').send({ policy: { [key]: false } })))
      expect(results.every(result => result.status === 201)).toBe(true)
      const { policy } = await db.organizationExecutionConfig.findUniqueOrThrow({ where: { orgId: org } })
      expect(policy).toEqual(Object.fromEntries(keys.map(key => [key, false])))
      const recorded = await audits(org, 'EXECUTION_CONFIG_UPDATED')
      expect(recorded).toHaveLength(4)
      expect(recorded.every(event => event.actorUserId === admin.id)).toBe(true)
    })

    it('an automation disabled in one replica is not reserved by another with a warm cache', async () => {
      const org = await company()
      const replicaA = new ExecutionConfigService(db), replicaB = new ExecutionConfigService(db)
      const actor = { actor: actorOf(await member(org, 'ADMIN')) }
      await replicaA.updateConfigForOrg({ orgId: org, ...actor, mode: 'automatic' })
      expect(await replicaB.getExecutionMode({ orgId: org })).toBe('automatic')
      expect((await replicaB.getPolicyConfig({ orgId: org })).allowAutomaticCharge).toBe(true)
      await replicaA.updateConfigForOrg({ orgId: org, ...actor, policy: { allowAutomaticCharge: false } })
      // O cache da réplica B ainda diz "ligada".
      expect(EXECUTION_CONFIG_CACHE_MS).toBeGreaterThan(0)
      expect((await replicaB.getPolicyConfig({ orgId: org })).allowAutomaticCharge).toBe(true)

      const recordEventInTransaction = jest.fn()
      const runner = new ExecutionRunner(db, {} as any, replicaB, {} as any, { recordEventInTransaction } as any, {} as any, { enforceLimit: jest.fn() } as any, {} as any, {} as any)
      const reserved = await (runner as any).reserveExecutionStart({
        candidate: { orgId: org, actionId: 'action-generate-charge', decisionId: 'd', entityType: 'serviceOrder', entityId: 'e', priority: 'high', intent: 'i' },
        executionKey: randomUUID(), mode: 'automatic', executionContext: { intent: 'i', priority: 'high', correlationId: 'c' }, throttleWindowMs: 60_000, policySnapshot: {},
      })
      expect(reserved).toMatchObject({ status: 'config_changed', reason: 'policy_automatic_charge_disabled' })
      expect(recordEventInTransaction).not.toHaveBeenCalled()
    })
  })

  describe('turning automations off versus reserving an action', () => {
    const reserve = (org: string, recordEventInTransaction: jest.Mock) => {
      const runner = new ExecutionRunner(db, {} as any, new ExecutionConfigService(db), {} as any,
        { recordEventInTransaction, dispatchRecordedEventWebhook: async () => undefined } as any, {} as any,
        { enforceLimit: async () => ({ allowed: true }) } as any, { assertMeterInTransaction: async () => undefined } as any, {} as any)
      return (runner as any).reserveExecutionStart({
        candidate: { orgId: org, actionId: 'action-generate-charge', decisionId: 'd', entityType: 'serviceOrder', entityId: 'e', priority: 'high', intent: 'i' },
        executionKey: randomUUID(), mode: 'automatic', executionContext: { intent: 'i', priority: 'high', correlationId: 'c' }, throttleWindowMs: 60_000, policySnapshot: {},
      })
    }
    it.each([true, false])('the switch confirmed first wins: nothing is reserved (company with saved configuration: %s)', async saved => {
      const org = await company(), actor = { actor: actorOf(await member(org, 'ADMIN')) }
      const config = new ExecutionConfigService(db), record = jest.fn().mockResolvedValue({ id: 'event' })
      if (saved) await config.updateConfigForOrg({ orgId: org, ...actor, mode: 'automatic' })
      let reservation!: Promise<any>
      // O desligamento já tem a trava da configuração e espera a da empresa; a reserva chega depois e espera por ele.
      await holding(`SELECT id FROM "Organization" WHERE id = '${org}' FOR UPDATE`,
        () => config.updateConfigForOrg({ orgId: org, ...actor, mode: 'automatic', policy: { allowAutomaticCharge: false } }),
        async (_tx, pid) => { reservation = reserve(org, record); await waitForWaiters(pid, 2) })
      expect(await reservation).toMatchObject({ status: 'config_changed', reason: 'policy_automatic_charge_disabled' })
      expect(record).not.toHaveBeenCalled()
    })

    it('the reservation confirmed first stands, and the switch waits for it instead of slipping in between', async () => {
      const org = await company(), actor = { actor: actorOf(await member(org, 'ADMIN')) }
      const config = new ExecutionConfigService(db)
      await config.updateConfigForOrg({ orgId: org, ...actor, mode: 'automatic' })
      const order: string[] = []
      let entered!: (pid: number) => void, release!: () => void
      const inside = new Promise<number>(resolve => { entered = resolve }), gate = new Promise<void>(resolve => { release = resolve })
      // A reserva já leu "ligada" e ainda não confirmou.
      const reservation = reserve(org, jest.fn(async (_org: string, _payload: unknown, tx: any) => { entered(await backendPid(tx)); await gate; return { id: 'event' } })).then((value: any) => { order.push('reserved'); return value })
      const pid = await inside
      const off = config.updateConfigForOrg({ orgId: org, ...actor, policy: { allowAutomaticCharge: false } }).then(() => { order.push('off') })
      await waitForWaiters(pid, 1)
      release()
      expect(await reservation).toMatchObject({ status: 'reserved' })
      await off
      expect(order).toEqual(['reserved', 'off'])
      expect(await reserve(org, jest.fn())).toMatchObject({ status: 'config_changed' })
    })
  })

  describe('roles over HTTP', () => {
    const ALL: UserRole[] = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'], ADMIN: UserRole[] = ['ADMIN'], MANAGERS: UserRole[] = ['ADMIN', 'MANAGER'], INTERNAL = ALL.slice(0, 4)
    const id = randomUUID()
    /** Quem pode recebe exatamente este status com este corpo; quem não pode recebe 403. 400 = corpo recusado; 404 = id inexistente. */
    const routes: Array<['get' | 'post' | 'patch' | 'put' | 'delete', string, UserRole[], number, object?]> = [
      ['post', '/auth/invite', ADMIN, 400], ['get', '/auth/organization/members', ADMIN, 200],
      ['post', `/auth/invites/${id}/resend`, ADMIN, 404], ['post', `/auth/invites/${id}/revoke`, ADMIN, 404],
      ['patch', `/auth/organization/members/${id}`, ADMIN, 400],
      ['get', '/auth/organization/access-review', ADMIN, 200], ['post', '/auth/organization/access-review/complete', ADMIN, 400],
      ['get', '/organization-settings', ADMIN, 200], ['get', '/organization-settings/administrative-summary', ADMIN, 200], ['patch', '/organization-settings', ADMIN, 200],
      ['get', '/organization-settings/display-preferences', ALL, 200],
      ['get', '/webhooks', MANAGERS, 200], ['post', '/webhooks', MANAGERS, 201, { url: 'https://example.com/hook', events: ['X'] }],
      ['put', `/webhooks/${id}`, MANAGERS, 404], ['delete', `/webhooks/${id}`, MANAGERS, 404],
      ['get', '/webhooks/deliveries', MANAGERS, 200], ['post', `/webhooks/deliveries/${id}/replay`, ADMIN, 404],
      ['get', '/executions/mode', INTERNAL, 200], ['get', '/executions/mode-history', INTERNAL, 200], ['post', '/executions/mode', ADMIN, 201, { policy: { allowAutomaticCharge: false } }],
      ['get', '/automation/rules', MANAGERS, 200], ['post', '/automation/rules', ADMIN, 503, { name: 'Regra', trigger: 'SERVICE_ORDER_DONE', actionSet: [{ type: 'CREATE_CHARGE' }] }],
      ['patch', `/automation/rules/${id}`, ADMIN, 404], ['post', '/automation/execute', MANAGERS, 503, { ruleId: id, trigger: 'SERVICE_ORDER_DONE' }],
      ['get', '/people', ADMIN, 200], ['post', '/people', ADMIN, 201, { name: ' Ana ', role: ' Técnica ' }],
      ['post', '/people', ADMIN, 400, { name: 'Ana', role: 'admin' }], ['patch', `/people/${id}`, ADMIN, 404],
      ['get', '/auth/sessions', ALL, 200], ['delete', `/auth/sessions/${id}`, ALL, 404],
      ['post', '/auth/change-password', ALL, 201, { currentPassword: PASSWORD, newPassword: 'Senha-da-matriz-1' }],
      ['post', '/auth/logout', ALL, 201], ['post', '/auth/sessions/revoke-all', ALL, 201],
    ]
    it.each(ALL)('%s gets the declared answer on every route of this front, and a refusal leaves no trace', async role => {
      for (const [method, path, allowed, status, body = {}] of routes) {
        const org = await company('PRO'), call = await as(await member(org, role))
        const response = await call(method, path).send(method === 'get' ? undefined : body)
        expect({ path, method, status: response.status }).toEqual({ path, method, status: allowed.includes(role) ? status : 403 })
        if (!allowed.includes(role)) expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(0)
      }
    })

    it('configurable automation rules stay unavailable: nothing is written and nothing runs', async () => {
      const org = await company('BUSINESS'), call = await as(await member(org, 'ADMIN'))
      queue.addJob.mockReset()
      const rule = { name: 'Regra', trigger: 'SERVICE_ORDER_DONE', actionSet: [{ type: 'CREATE_CHARGE' }] }
      expect((await call('post', '/automation/rules').send(rule).expect(503)).text).toContain('Nada foi gravado')
      await call('patch', `/automation/rules/${randomUUID()}`).send({ active: true }).expect(404)
      expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(0)
      expect(await db.timelineEvent.count({ where: { orgId: org } })).toBe(0)
      expect(queue.addJob).not.toHaveBeenCalled()
      // Se um dia houver tabela para regras, este teste falha: antes de ligar, as rotas precisam do portão com sessão.
      expect((db as any).automationRule).toBeUndefined()
    })

    it('every route refuses requests without a session', async () => {
      for (const [method, path] of routes) await http()[method](path).expect(401)
    })

    it('an administrator cannot reach members, invitations or webhooks of another company', async () => {
      const mine = await member(await company('PRO'), 'ADMIN'), org = await company('PRO'), victim = await member(org, 'STAFF')
      const hook = await db.webhookEndpoint.create({ data: { orgId: org, url: 'https://example.com/hook', secret: 's', events: ['X'] } })
      const call = await as(mine)
      await call('patch', `/people/${victim.person!.id}`).send({ name: 'Outro', expectedUpdatedAt: victim.person!.updatedAt.toISOString() }).expect(404)
      await call('patch', `/auth/organization/members/${victim.id}`).send({ active: false, expectedUpdatedAt: victim.updatedAt.toISOString() }).expect(404)
      await call('put', `/webhooks/${hook.id}`).send({ active: false }).expect(404)
      await call('delete', `/webhooks/${hook.id}`).expect(404)
      expect(JSON.stringify((await call('get', '/auth/organization/members').expect(200)).body)).not.toContain(victim.email)
      expect((await fresh(victim.id)).active).toBe(true)
    })
  })

  /**
   * Corrida com ordem controlada: `lock` segura a linha, `work` começa e fica comprovadamente esperando no PostgreSQL,
   * `change` altera os dados e só então a trava é solta. Não depende de tempo de espera fixo.
   */
  async function holding<T>(lock: string, work: () => Promise<T>, change: (tx: Prisma.TransactionClient, pid: number) => Promise<unknown>, waiters = 1) {
    let pending!: Promise<PromiseSettledResult<T>>
    await db.$transaction(async tx => {
      const pid = await backendPid(tx)
      await tx.$queryRawUnsafe(lock)
      pending = work().then(value => ({ status: 'fulfilled' as const, value }), reason => ({ status: 'rejected' as const, reason }))
      await waitForWaiters(pid, waiters)
      await change(tx, pid)
    }, { timeout: 20_000 })
    return pending
  }
  const backendPid = async (tx: Pick<Prisma.TransactionClient, '$queryRaw'>) => (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0].pid
  /** Conta só quem está bloqueado por esta conexão, direta ou indiretamente: outra espera no banco não vale como prova. */
  async function waitForWaiters(blocker: number, expected: number) {
    for (let attempt = 0; attempt < 400; attempt++) {
      const [{ waiting }] = await db.$queryRaw<Array<{ waiting: number }>>`
        WITH RECURSIVE edges AS (
          SELECT a.pid AS waiter, b.pid AS blocker FROM pg_stat_activity a CROSS JOIN LATERAL unnest(pg_blocking_pids(a.pid)) AS b(pid)
          WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
        ), blocked AS (
          SELECT waiter FROM edges WHERE blocker = ${blocker}
          UNION SELECT e.waiter FROM edges e JOIN blocked b ON e.blocker = b.waiter
        ) SELECT count(*)::int AS waiting FROM blocked`
      if (waiting >= expected) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('A operação concorrente não chegou a esperar a trava desta prova')
  }

  /** Falha real no banco: um gatilho recusa a gravação da Auditoria desta ação enquanto o trecho roda. */
  async function failAudit(action: string, work: () => Promise<void>) {
    const name = `cfg01_fail_${randomUUID().replace(/-/g, '')}`
    await db.$executeRawUnsafe(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'audit unavailable'; END $f$`)
    await db.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON "AuditEvent" FOR EACH ROW WHEN (NEW.action = '${action}') EXECUTE FUNCTION ${name}()`)
    try { await work() } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER ${name} ON "AuditEvent"`)
      await db.$executeRawUnsafe(`DROP FUNCTION ${name}()`)
    }
  }
})
