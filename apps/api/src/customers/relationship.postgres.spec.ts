import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { CustomersService } from './customers.service'
import { PurchasesService } from '../commerce/purchases'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { redactCustomerWorkspace } from '../auth/financial-redaction'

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
  const org = uuid(), foreign = uuid()
  const create = (orgId: string, body: any) => customers.create({ orgId, createdBy: null, personId: null, idempotencyKey: 'c-' + uuid(), ...body })

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Relacionamento', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['idempotencyRecord', 'timelineEvent', 'auditEvent', 'salesOrderLine', 'charge', 'salesOrder', 'serviceOrder', 'appointment', 'purchaseOrderLine', 'purchaseOrder', 'supplier', 'customer', 'inventoryProduct'])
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
    await expect(customers.update({ orgId: org, updatedBy: null, personId: null, id: joao.id, data: { phone: '11 98888-1000', expectedUpdatedAt: joao.updatedAt.toISOString() } })).rejects.toThrow('telefone')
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
})
