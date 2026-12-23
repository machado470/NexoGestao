import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { CustomersService } from './customers.service'
import { PurchasesService } from '../commerce/purchases'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { redactCustomerWorkspace } from '../auth/financial-redaction'
import { CustomerMergeService } from './customer-merge.service'
import { maskCustomerDocument, presentCustomerForRole } from './customer-document'

/**
 * F2 · Lote 10 — clientes, fornecedores e relacionamento com PostgreSQL isolado: CPF/CNPJ e telefone válidos e sem
 * duplicar, relatório de possíveis duplicados, histórico consolidado com vendas e pendências (valores restritos fora do
 * Financeiro), edição de fornecedor com concorrência, inativação que bloqueia compras e isolamento entre empresas.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.RELATIONSHIP_TEST_DATABASE_URL === url ? describe : describe.skip)('Customers, suppliers and relationship with isolated PostgreSQL (F2 · Lote 10)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const ctx = { requestId: 'l10', correlationId: 'l10' } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const customers = new CustomersService(db as any, timeline, new AuditService(db as any), { createNotification: async () => {} } as any, { completeOnboardingStep: async () => {} } as any, { track: async () => {} } as any, new IdempotencyService(db as any, ctx, { increment: () => {} } as any))
  const purchases = new PurchasesService(db as any)
  const merges = new CustomerMergeService(db as any, timeline, new AuditService(db as any))
  const org = uuid(), foreign = uuid()
  const create = (orgId: string, body: any) => customers.create({ orgId, createdBy: null, personId: null, idempotencyKey: 'c-' + uuid(), ...body })

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Relacionamento', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['idempotencyRecord', 'timelineEvent', 'auditEvent', 'whatsAppMessage', 'whatsAppConversation', 'salesOrderLine', 'charge', 'salesOrder', 'serviceOrder', 'appointment', 'purchaseOrderLine', 'purchaseOrder', 'supplier', 'customer', 'inventoryProduct'])
      await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('keeps documents and phones valid and unique, and reports legacy duplicates', async () => {
    const maria: any = await create(org, { name: 'Maria Souza', phone: '(11) 98888-1000', cpfCnpj: '529.982.247-25' })
    expect(maria).toMatchObject({ phone: '11988881000', cpfCnpj: '52998224725' })
    await expect(create(org, { name: 'Outra', phone: '11977770000', cpfCnpj: '52998224725' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_DOCUMENT_DUPLICATE' }) })
    await expect(create(org, { name: 'Inválido', phone: '11966660000', cpfCnpj: '111.111.111-11' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_DOCUMENT_INVALID' }) })
    await expect(create(org, { name: 'Curto', phone: '123' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_PHONE_INVALID' }) })
    await expect(create(foreign, { name: 'Mesma pessoa em outra empresa', phone: '11988881000', cpfCnpj: '52998224725' })).resolves.toBeTruthy()
    const joao: any = await create(org, { name: 'João', phone: '11955554444' })
    // Complemento: telefone compartilhado exige confirmação (família, sócios) em vez de ser proibido.
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: joao.id, data: { phone: '11 98888-1000', expectedUpdatedAt: joao.updatedAt.toISOString() } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_PHONE_SHARED', details: { customers: [expect.objectContaining({ id: maria.id, name: 'Maria Souza' })] } }) })
    await expect(create(org, { name: 'Filho da Maria', phone: '11988881000' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_PHONE_SHARED' }) })
    const filho: any = await create(org, { name: 'Filho da Maria', phone: '11988881000', allowSharedPhone: true })
    expect(filho.phone).toBe('11988881000')
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: joao.id, data: { cpfCnpj: '52998224725', expectedUpdatedAt: joao.updatedAt.toISOString() } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_DOCUMENT_DUPLICATE' }) })
    // Cadastros antigos (gravados antes da validação) e nomes iguais aparecem para revisão.
    await db.customer.create({ data: { orgId: org, name: 'Maria  Souza', phone: '11933332222', cpfCnpj: '52998224725' } })
    await db.customer.create({ data: { orgId: org, name: 'MARÍA SOUZA', phone: '11922221111' } })
    const report: any = await customers.duplicates(org)
    const byDocument = report.groups.find((g: any) => g.reason === 'DOCUMENT')
    const byName = report.groups.find((g: any) => g.reason === 'NAME')
    expect(byDocument.customers).toHaveLength(2)
    expect(byName.customers).toHaveLength(3)
    expect(JSON.stringify(report)).not.toContain('52998224725') // o relatório não expõe documentos nem telefones completos
    expect((await customers.duplicates(foreign) as any).groups).toEqual([])
  })

  it('consolidates sales, services, schedule and charges with actionable pending items', async () => {
    const ana: any = await create(org, { name: 'Ana Relacionamento', phone: '11944443333' })
    const product = await db.inventoryProduct.create({ data: { orgId: org, sku: 'L1', name: 'Lâmpada', currency: 'BRL', kind: 'SIMPLE' } })
    await db.salesOrder.create({ data: { orgId: org, customerId: ana.id, status: 'OPEN', currency: 'BRL', subtotalCents: 4000, totalCents: 4000, entryKey: uuid(), actorUserId: uuid() } })
    await db.salesOrder.create({ data: { orgId: org, customerId: ana.id, status: 'FULFILLED', fulfilledAt: new Date(), fulfilledByUserId: uuid(), currency: 'BRL', subtotalCents: 2000, totalCents: 2000, entryKey: uuid(), actorUserId: uuid() } })
    await db.serviceOrder.create({ data: { orgId: org, customerId: ana.id, title: 'Sem responsável', status: 'OPEN' } })
    await db.charge.create({ data: { orgId: org, customerId: ana.id, amountCents: 9900, status: 'PENDING', dueDate: new Date(Date.now() - 3 * 86400000) } })
    const ws: any = await customers.workspace(org, ana.id)
    expect(ws.pending).toMatchObject({ overdueCharges: 1, overdueAmountCents: 9900, openServiceOrders: 1, serviceOrdersWithoutResponsible: 1 })
    expect(ws.salesOrders.map((o: any) => o.status).sort()).toEqual(['FULFILLED', 'OPEN'])
    expect(ws.pending).toMatchObject({ salesAwaitingFulfillment: 1, salesWithoutCharge: 1 })
    const restricted: any = redactCustomerWorkspace(ws)
    expect(restricted.pending.overdueAmountCents).toBeNull()
    expect(restricted.pending.overdueCharges).toBe(1)
    expect(restricted.charges).toEqual([])
    await expect(customers.workspace(foreign, ana.id)).rejects.toMatchObject({ status: 404 })
    expect(product.id).toBeTruthy()
  })

  it('edits suppliers with optimistic locking, validates documents and blocks purchases when inactive', async () => {
    const alfa: any = await purchases.createSupplier(org, { name: 'Alfa', document: '11222333000181', phone: '(11) 3000-1000', email: 'Compras@Alfa.invalid' })
    expect(alfa).toMatchObject({ phone: '1130001000', email: 'compras@alfa.invalid' })
    await expect(purchases.createSupplier(org, { name: 'Inválido', document: '11111111111111' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SUPPLIER_DOCUMENT_INVALID' }) })
    const stamp = alfa.updatedAt.toISOString()
    const edited: any = await purchases.updateSupplier(org, alfa.id, { notes: 'Entrega às terças', expectedUpdatedAt: stamp } as any)
    expect(edited.notes).toBe('Entrega às terças')
    await expect(purchases.updateSupplier(org, alfa.id, { notes: 'Concorrente', expectedUpdatedAt: stamp } as any)).rejects.toMatchObject({ status: 409 })
    await expect(purchases.updateSupplier(org, alfa.id, { document: '06990590000123', expectedUpdatedAt: edited.updatedAt.toISOString() } as any)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SUPPLIER_DOCUMENT_LOCKED' }) })
    const inactive: any = await purchases.updateSupplier(org, alfa.id, { active: false, expectedUpdatedAt: edited.updatedAt.toISOString() } as any)
    expect(inactive.active).toBe(false)
    const product = await db.inventoryProduct.create({ data: { orgId: org, sku: 'S1', name: 'Peça', currency: 'BRL', kind: 'SIMPLE' } })
    await expect(purchases.create(org, uuid(), { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: alfa.id, lines: [{ productId: product.id, quantity: 1, unitCostCents: 100 }] } as any)).rejects.toThrow('inativo')
    const detail: any = await purchases.supplierDetail(org, alfa.id)
    expect(detail).toMatchObject({ openPurchaseOrders: 0, purchaseOrders: [] })
    await expect(purchases.supplierDetail(foreign, alfa.id)).rejects.toMatchObject({ status: 404 })
    await expect(purchases.updateSupplier(foreign, alfa.id, { notes: 'x', expectedUpdatedAt: inactive.updatedAt.toISOString() } as any)).rejects.toMatchObject({ status: 404 })
  })

  it('restricts CPF/CNPJ by role and keeps legacy records editable', async () => {
    const legacy = await db.customer.create({ data: { orgId: org, name: 'Cadastro antigo', phone: '11912345678', cpfCnpj: '12345678901' } })
    expect(presentCustomerForRole(legacy, 'STAFF').cpfCnpj).toBe('***.***.***-01')
    expect(presentCustomerForRole(legacy, 'VIEWER').cpfCnpj).toBe(maskCustomerDocument('12345678901'))
    expect(presentCustomerForRole(legacy, 'MANAGER').cpfCnpj).toBe('12345678901')
    expect(maskCustomerDocument('11222333000181')).toBe('**.***.***/****-81')
    // Reenviar o documento antigo (inválido pela regra nova) não bloqueia a edição de outros campos.
    const renamed = await customers.update({ orgId: org, updatedBy: null, personId: null, id: legacy.id, actorRole: 'ADMIN', data: { name: 'Cadastro antigo revisto', cpfCnpj: '123.456.789-01', expectedUpdatedAt: legacy.updatedAt.toISOString() } })
    expect(renamed).toMatchObject({ name: 'Cadastro antigo revisto', cpfCnpj: '12345678901' })
    // Operador não troca nem apaga um documento existente, mas pode informar um quando o cadastro não tem.
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: legacy.id, actorRole: 'STAFF', data: { cpfCnpj: null, expectedUpdatedAt: renamed.updatedAt.toISOString() } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_DOCUMENT_FORBIDDEN' }) })
    const blank = await db.customer.create({ data: { orgId: org, name: 'Sem documento', phone: '11923456789' } })
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: blank.id, actorRole: 'STAFF', data: { cpfCnpj: '111.444.777-35', expectedUpdatedAt: blank.updatedAt.toISOString() } })).resolves.toMatchObject({ cpfCnpj: '11144477735' })
    // A auditoria registra quais campos mudaram, nunca o documento.
    const audits = await db.auditEvent.findMany({ where: { orgId: org, entityId: { in: [legacy.id, blank.id] } } })
    expect(JSON.stringify(audits)).not.toContain('11144477735')
    expect(JSON.stringify(audits)).not.toContain('12345678901')
  })

  it('merges duplicates with preview, preserves every link and history, and cannot be undone by reactivation', async () => {
    const target: any = await create(org, { name: 'Carlos Principal', phone: '11931313131', email: 'carlos@exemplo.invalid' })
    const source: any = await create(org, { name: 'Carlos Duplicado', phone: '11932323232', cpfCnpj: '390.533.447-05', address: 'Rua do teste, 10' })
    await db.serviceOrder.create({ data: { orgId: org, customerId: source.id, title: 'O.S. do duplicado', status: 'OPEN' } })
    await db.appointment.create({ data: { orgId: org, customerId: source.id, startsAt: new Date(Date.now() + 86400000), endsAt: new Date(Date.now() + 90000000), status: 'SCHEDULED' } })
    await db.charge.create({ data: { orgId: org, customerId: source.id, amountCents: 5000, status: 'PENDING', dueDate: new Date(Date.now() + 86400000) } })
    await db.salesOrder.create({ data: { orgId: org, customerId: source.id, status: 'OPEN', currency: 'BRL', subtotalCents: 100, totalCents: 100, entryKey: uuid(), actorUserId: uuid() } })
    const conversation = await db.whatsAppConversation.create({ data: { orgId: org, customerId: source.id, phone: '+5511932323232' } })
    await db.whatsAppMessage.create({ data: { orgId: org, conversationId: conversation.id, customerId: source.id, direction: 'INBOUND', entityType: 'GENERAL', entityId: conversation.id, messageType: 'MANUAL', toPhone: '+5511900000000', fromPhone: '+5511932323232', renderedText: 'Olá', content: 'Olá', status: 'DELIVERED', provider: 'mock' } as any })

    const preview: any = await merges.preview(org, target.id, source.id)
    expect(preview.blockers).toEqual([])
    expect(preview.moves).toMatchObject({ serviceOrders: 1, appointments: 1, charges: 1, salesOrders: 1, whatsAppConversations: 1, whatsAppMessages: 1 })
    expect(preview.moves.timelineEvents).toBeGreaterThan(0)
    expect(preview.fill.sort()).toEqual(['address', 'cpfCnpj'])
    expect(JSON.stringify(preview)).not.toContain('39053344705')

    // Prévia desatualizada: alguém mexeu no duplicado depois da prévia.
    await expect(merges.merge({ orgId: org, targetId: target.id, sourceId: source.id, expectedTargetUpdatedAt: target.updatedAt.toISOString(), expectedSourceUpdatedAt: new Date(0).toISOString(), actorUserId: null, actorPersonId: null })).rejects.toMatchObject({ status: 409 })
    // Outra empresa não enxerga nenhum dos dois.
    await expect(merges.preview(foreign, target.id, source.id)).rejects.toMatchObject({ status: 404 })

    const done: any = await merges.merge({ orgId: org, targetId: target.id, sourceId: source.id, expectedTargetUpdatedAt: target.updatedAt.toISOString(), expectedSourceUpdatedAt: source.updatedAt.toISOString(), actorUserId: null, actorPersonId: null })
    expect(done).toMatchObject({ merged: true, replay: false, moved: { serviceOrders: 1, appointments: 1, charges: 1, salesOrders: 1, whatsAppMessages: 1 } })
    expect(done.target).toMatchObject({ email: 'carlos@exemplo.invalid', cpfCnpj: '39053344705', address: 'Rua do teste, 10' })
    expect(done.target.notes).toContain('Carlos Duplicado')
    for (const model of ['serviceOrder', 'appointment', 'charge', 'salesOrder', 'whatsAppConversation', 'whatsAppMessage', 'timelineEvent'])
      expect(await (db as any)[model].count({ where: { orgId: org, customerId: source.id } })).toBe(0)
    const ws: any = await customers.workspace(org, target.id)
    expect(ws.serviceOrders.map((o: any) => o.title)).toContain('O.S. do duplicado')
    expect(ws.timeline.some((e: any) => e.action === 'CUSTOMER_MERGED')).toBe(true)
    const merged = await db.customer.findUniqueOrThrow({ where: { id: source.id } })
    expect(merged).toMatchObject({ active: false, mergedIntoId: target.id, cpfCnpj: null })

    // Repetir não refaz nada; reativar o duplicado é recusado na aplicação e no banco.
    expect(await merges.merge({ orgId: org, targetId: target.id, sourceId: source.id, expectedTargetUpdatedAt: target.updatedAt.toISOString(), expectedSourceUpdatedAt: source.updatedAt.toISOString(), actorUserId: null, actorPersonId: null })).toMatchObject({ replay: true })
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: source.id, data: { active: true, expectedUpdatedAt: merged.updatedAt.toISOString() } })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_MERGED' }) })
    await expect(db.customer.update({ where: { id: source.id }, data: { active: true } })).rejects.toThrow()
    expect((await customers.duplicates(org) as any).groups.flatMap((g: any) => g.customers.map((c: any) => c.id))).not.toContain(source.id)
    const audit = await db.auditEvent.findFirst({ where: { orgId: org, action: 'CUSTOMER_MERGED', entityId: target.id } })
    expect(audit).toBeTruthy()
    expect(JSON.stringify(audit)).not.toContain('39053344705')
  })

  it('blocks merges of different people and serializes crossed merges', async () => {
    const a: any = await create(org, { name: 'Pessoa A', phone: '11941414141', cpfCnpj: '714.602.380-01' })
    const b: any = await create(org, { name: 'Pessoa B', phone: '11942424242', cpfCnpj: '863.193.110-10' })
    expect((await merges.preview(org, a.id, b.id) as any).blockers.map((x: any) => x.code)).toEqual(['DOCUMENT_MISMATCH'])
    await expect(merges.merge({ orgId: org, targetId: a.id, sourceId: b.id, expectedTargetUpdatedAt: a.updatedAt.toISOString(), expectedSourceUpdatedAt: b.updatedAt.toISOString(), actorUserId: null, actorPersonId: null })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CUSTOMER_MERGE_BLOCKED' }) })
    const c: any = await create(org, { name: 'Pessoa C', phone: '11943434343' })
    const d: any = await create(org, { name: 'Pessoa D', phone: '11944444444' })
    const run = (t: any, s2: any) => merges.merge({ orgId: org, targetId: t.id, sourceId: s2.id, expectedTargetUpdatedAt: t.updatedAt.toISOString(), expectedSourceUpdatedAt: s2.updatedAt.toISOString(), actorUserId: null, actorPersonId: null })
    const outcomes = await Promise.allSettled([run(c, d), run(d, c)])
    expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1)
    const rows = await db.customer.findMany({ where: { id: { in: [c.id, d.id] } } })
    expect(rows.filter(r => r.mergedIntoId)).toHaveLength(1)
  })
})
