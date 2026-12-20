import { INestApplication, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { JwtStrategy } from '../auth/jwt.strategy'
import { PLATFORM_ADMIN_USER_IDS_ENV } from '../auth/guards/platform-admin.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'
import { PrismaService } from '../prisma/prisma.service'
import {
  AdminCommercialCatalogController,
  COMMERCIAL_CATALOG_PUBLISHING_ENV,
  commercialCatalogPublishingEnabled,
} from './admin-commercial-catalog.controller'

// MOD-07a: administração do catálogo comercial é superfície da plataforma.
const SECRET = 'mod-07a-commercial-admin-secret'
const jwt = new JwtService({ secret: SECRET })
const HASH = 'a'.repeat(64)

type U = { id: string; orgId: string; role: string; active: boolean; sessionVersion: number; person: { id: string; active: boolean } }
const persisted = (id: string, orgId: string, role = 'ADMIN', active = true): U =>
  ({ id, orgId, role, active, sessionVersion: 0, person: { id: `person-${id}`, active: true } })
const users: Record<string, U> = {
  platform: persisted('platform', 'org-a'),
  orgAdmin: persisted('orgAdmin', 'org-b'),
  manager: persisted('manager', 'org-a', 'MANAGER'),
}
const token = (u: U) => jwt.sign({ sub: u.id, orgId: u.orgId, role: u.role, personId: u.person.id, sessionVersion: 0 })

const published = { version: 'v1', status: 'PUBLISHED', effectiveFrom: new Date('2027-01-01T03:00:00Z'), effectiveUntil: null, publishedAt: new Date(), retiredAt: null }
const catalog = {
  getCurrent: jest.fn(async () => ({ catalog: { version: 'v1' }, status: 'proposal', source: 'database', effectiveFrom: null })),
  listVersions: jest.fn(async () => [{ version: 'v1', status: 'PROPOSAL', contentHash: HASH, integrity: { ok: true } }]),
  getVersionDetail: jest.fn(async (version: string) => ({ version, priceChanges: [] })),
  priceHistory: jest.fn(async () => [{ amountCents: 3990, source: 'CATALOG_VERSION', recordedAt: new Date(), catalogVersion: { version: 'v1' }, id: 'hidden' }]),
  publish: jest.fn(async () => published),
  retire: jest.fn(async () => ({ ...published, status: 'RETIRED', retiredAt: new Date() })),
}

describe('MOD-07a: /admin/commercial/catalog', () => {
  let app: INestApplication
  const saved = {
    allow: process.env[PLATFORM_ADMIN_USER_IDS_ENV],
    publishing: process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV],
    secret: process.env.JWT_SECRET,
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET
    const module = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [AdminCommercialCatalogController],
      providers: [
        JwtStrategy,
        { provide: CommercialCatalogService, useValue: catalog },
        { provide: ConfigService, useValue: { get: (key: string) => ({ JWT_SECRET: SECRET, NODE_ENV: 'test' } as Record<string, string>)[key] } },
        { provide: PrismaService, useValue: { user: {
          findUnique: async ({ where }: any) => users[where.id] ?? null,
          findFirst: async ({ where }: any) => {
            const u = users[where.id]
            return u && u.orgId === where.orgId && u.active === where.active ? { id: u.id } : null
          },
        } } },
      ],
    }).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    for (const [key, value] of [[PLATFORM_ADMIN_USER_IDS_ENV, saved.allow], [COMMERCIAL_CATALOG_PUBLISHING_ENV, saved.publishing], ['JWT_SECRET', saved.secret]] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = 'platform, manager'
    delete process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV]
  })

  const get = (path: string, u?: U) => {
    const req = request(app.getHttpServer()).get(`/admin/commercial/catalog${path}`)
    return u ? req.set('Authorization', `Bearer ${token(u)}`) : req
  }
  const post = (path: string, body: object, u: U = users.platform) =>
    request(app.getHttpServer()).post(`/admin/commercial/catalog${path}`).set('Authorization', `Bearer ${token(u)}`).send(body)
  const future = () => new Date(Date.now() + 86_400_000).toISOString()
  const validPublish = () => ({ contentHash: HASH, reason: 'Aprovação registrada pelo proprietário', effectiveFrom: future() })

  describe('leitura', () => {
    it('operador da plataforma vê a visão geral, com a publicação desligada por padrão', async () => {
      const res = await get('', users.platform).expect(200)
      expect(res.body.data).toMatchObject({ current: { version: 'v1', status: 'proposal', source: 'database' }, publishingEnabled: false })
      expect(res.body.data.versions).toHaveLength(1)
    })

    it('ADMIN de organização, papel não ADMIN e anônimo não acessam', async () => {
      await get('', users.orgAdmin).expect(403)
      await get('', users.manager).expect(403)
      await get('').expect(401)
      expect(catalog.listVersions).not.toHaveBeenCalled()
    })

    it('lista vazia de operadores bloqueia todos', async () => {
      process.env[PLATFORM_ADMIN_USER_IDS_ENV] = ''
      await get('', users.platform).expect(403)
    })

    it('detalhe de versão e histórico de preços (tipo validado, sem ids internos)', async () => {
      await get('/versions/v1', users.platform).expect(200)
      expect(catalog.getVersionDetail).toHaveBeenCalledWith('v1')
      const res = await get('/price-history/module/financeiro', users.platform).expect(200)
      expect(catalog.priceHistory).toHaveBeenCalledWith('MODULE', 'financeiro')
      expect(res.body.data[0]).not.toHaveProperty('id')
      await get('/price-history/subscription/x', users.platform).expect(400)
    })
  })

  describe('publicação e retirada', () => {
    it('desligadas no ambiente: recusa sem tocar no catálogo', async () => {
      await post('/versions/v1/publish', validPublish()).expect(403)
      await post('/versions/v1/retire', { contentHash: HASH, reason: 'Encerramento solicitado' }).expect(403)
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'yes'
      await post('/versions/v1/publish', validPublish()).expect(403)
      expect(catalog.publish).not.toHaveBeenCalled()
      expect(catalog.retire).not.toHaveBeenCalled()
    })

    it('ligadas: publica com hash revisado e decisão do operador autenticado', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      const body = validPublish()
      const res = await post('/versions/v1/publish', body).expect(200)
      expect(res.body.data).toMatchObject({ version: 'v1', status: 'PUBLISHED' })
      expect(catalog.publish).toHaveBeenCalledWith('v1', new Date(body.effectiveFrom), expect.any(Date), {
        expectedContentHash: HASH,
        decision: { orgId: 'org-a', actorUserId: 'platform', actorPersonId: 'person-platform', reason: body.reason },
      })
    })

    it('ligadas: o operador não escolhe a autoria pelo corpo do pedido', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/publish', { ...validPublish(), orgId: 'org-b', actorUserId: 'someone' }).expect(400)
      expect(catalog.publish).not.toHaveBeenCalled()
    })

    it('exige hash, motivo e vigência válidos; não aceita vigência no passado', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/publish', { ...validPublish(), contentHash: 'abc' }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), reason: 'curto' }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), effectiveFrom: 'amanhã' }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), effectiveFrom: new Date(Date.now() - 3_600_000).toISOString() }).expect(400)
      expect(catalog.publish).not.toHaveBeenCalled()
    })

    it('regressão (Codex P2): justificativa só com espaços ou completada com espaços é recusada', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/publish', { ...validPublish(), reason: ' '.repeat(10) }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), reason: '\t\n'.repeat(8) }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), reason: '   ok      ' }).expect(400)
      await post('/versions/v1/publish', { ...validPublish(), reason: 'a  b  c  d  e' }).expect(400)
      await post('/versions/v1/retire', { contentHash: HASH, reason: '          ' }).expect(400)
      await post('/versions/v1/retire', { contentHash: HASH, reason: ' curto    ' }).expect(400)
      expect(catalog.publish).not.toHaveBeenCalled()
      expect(catalog.retire).not.toHaveBeenCalled()
    })

    it('regressão (Codex P2): o motivo auditado é o valor normalizado que passou pela validação', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/publish', { ...validPublish(), reason: '   Aprovado   pelo\n proprietário   ' }).expect(200)
      expect(catalog.publish).toHaveBeenCalledWith('v1', expect.any(Date), expect.any(Date), expect.objectContaining({
        decision: expect.objectContaining({ reason: 'Aprovado pelo proprietário' }),
      }))
      await post('/versions/v1/retire', { contentHash: HASH, reason: 'x'.repeat(505).replace(/^/, '  ') }).expect(400)
    })

    it('ligadas: retira com decisão auditada', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/retire', { contentHash: HASH, reason: 'Encerramento solicitado pelo proprietário' }).expect(200)
      expect(catalog.retire).toHaveBeenCalledWith('v1', expect.any(Date), expect.objectContaining({ expectedContentHash: HASH }))
    })

    it('ADMIN de organização não publica nem com a publicação ligada', async () => {
      process.env[COMMERCIAL_CATALOG_PUBLISHING_ENV] = 'true'
      await post('/versions/v1/publish', validPublish(), users.orgAdmin).expect(403)
      expect(catalog.publish).not.toHaveBeenCalled()
    })
  })

  it('a liberação só aceita "true" (sem diferenciar maiúsculas); qualquer outro valor mantém desligada', () => {
    expect(commercialCatalogPublishingEnabled({})).toBe(false)
    expect(commercialCatalogPublishingEnabled({ [COMMERCIAL_CATALOG_PUBLISHING_ENV]: '1' })).toBe(false)
    expect(commercialCatalogPublishingEnabled({ [COMMERCIAL_CATALOG_PUBLISHING_ENV]: ' TRUE ' })).toBe(true)
  })
})
