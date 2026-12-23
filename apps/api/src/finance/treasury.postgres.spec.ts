import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { TreasuryService } from './treasury.service'

/**
 * F2 · Lote 7.1 — validação da tesouraria com PostgreSQL isolado, no serviço (a escrita HTTP segue fechada pelo
 * portão de liberação versionado). Entradas, saídas, saldos, baixas parciais, estornos, idempotência, papéis,
 * isolamento entre empresas e a visão geral usada pelo Financeiro.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.TREASURY_TEST_DATABASE_URL === url ? describe : describe.skip)('Treasury with isolated PostgreSQL (F2 · Lote 7.1)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const service = new TreasuryService(db as any)
  const org = uuid(), foreign = uuid(), admin = uuid(), manager = uuid(), staff = uuid(), foreignAdmin = uuid()
  const A = { orgId: org, actorUserId: admin }, M = { orgId: org, actorUserId: manager }
  const key = () => 'k-' + uuid()
  let cash: any, bank: any

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Tesouraria', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    await db.user.createMany({ data: ([[admin, org, 'ADMIN'], [manager, org, 'MANAGER'], [staff, org, 'STAFF'], [foreignAdmin, foreign, 'ADMIN']] as const)
      .map(([id, orgId, role]) => ({ id, orgId, role: role as any, active: true, email: `u-${id}@exemplo.invalid` })) })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['auditEvent', 'treasuryReversal', 'treasuryMovement', 'treasuryPayable', 'treasuryAccount', 'user'])
      await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('creates accounts idempotently and moves money between them', async () => {
    const k = key()
    cash = await service.createAccount(A, { entryKey: k, name: 'Caixa', currency: 'BRL', openingBalanceCents: 100000 })
    expect((await service.createAccount(A, { entryKey: k, name: 'Caixa', currency: 'BRL', openingBalanceCents: 100000 })).id).toBe(cash.id)
    await expect(service.createAccount(A, { entryKey: k, name: 'Outro', currency: 'BRL', openingBalanceCents: 1 })).rejects.toThrow(/outros dados/)
    bank = await service.createAccount(M, { entryKey: key(), name: 'Banco', currency: 'BRL', openingBalanceCents: 0 })
    await service.transfer(M, { entryKey: key(), fromAccountId: cash.id, toAccountId: bank.id, currency: 'BRL', amountCents: 30000, reference: 'Depósito' })
    expect(await service.getAccountBalance(A, cash.id, 'BRL')).toBe(70000)
    expect(await service.getAccountBalance(A, bank.id, 'BRL')).toBe(30000)
    await expect(service.transfer(M, { entryKey: key(), fromAccountId: bank.id, toAccountId: cash.id, currency: 'BRL', amountCents: 30001, reference: 'Saque' })).rejects.toThrow(/Saldo insuficiente/)
  })

  it('pays payables in parts, never above the balance, and reverses once', async () => {
    const [first, second] = await service.createPayables(M, { entryKey: key(), title: 'Aluguel', currency: 'BRL', totalCents: 10001, dueDates: ['2027-01-10', '2027-02-10'] })
    expect([first.amountCents, second.amountCents]).toEqual([5001, 5000])
    const part = await service.payPayable(M, { entryKey: key(), fromAccountId: bank.id, payableId: first.id, currency: 'BRL', amountCents: 2000, reference: 'Pix 1' })
    expect(await service.getPayableBalance(A, first.id, 'BRL')).toBe(3001)
    await expect(service.payPayable(M, { entryKey: key(), fromAccountId: bank.id, payableId: first.id, currency: 'BRL', amountCents: 3002, reference: 'Pix 2' })).rejects.toThrow(/superior ao saldo/)
    // Estorno só pelo ADMIN, uma única vez, e devolve saldo à conta e à obrigação.
    await expect(service.reverseMovement(M, { entryKey: key(), movementId: part.id, reason: 'Lançado na conta errada', reference: 'Extrato' })).rejects.toThrow(/não autorizada/)
    await service.reverseMovement(A, { entryKey: key(), movementId: part.id, reason: 'Lançado na conta errada', reference: 'Extrato' })
    expect(await service.getPayableBalance(A, first.id, 'BRL')).toBe(5001)
    expect(await service.getAccountBalance(A, bank.id, 'BRL')).toBe(30000)
    await expect(service.reverseMovement(A, { entryKey: key(), movementId: part.id, reason: 'Lançado na conta errada', reference: 'Extrato' })).rejects.toThrow(/já estornada/)
  })

  it('keeps every write audited, staff out and companies apart', async () => {
    await expect(service.createAccount({ orgId: org, actorUserId: staff }, { entryKey: key(), name: 'X', currency: 'BRL', openingBalanceCents: 0 })).rejects.toThrow(/não autorizada/)
    await expect(service.getAccountBalance({ orgId: foreign, actorUserId: foreignAdmin }, cash.id, 'BRL')).rejects.toThrow(/não encontrada/)
    await expect(service.transfer({ orgId: org, actorUserId: foreignAdmin }, { entryKey: key(), fromAccountId: cash.id, toAccountId: bank.id, currency: 'BRL', amountCents: 1, reference: 'x' })).rejects.toThrow(/não autorizada/)
    const foreignView: any = await service.overview({ orgId: foreign, actorUserId: foreignAdmin }, { accountPage: 1, payablePage: 1, movementPage: 1 })
    expect(foreignView.accounts.total ?? foreignView.accounts.items?.length ?? 0).toBe(0)
    const actions = (await db.auditEvent.findMany({ where: { orgId: org }, select: { action: true } })).map(a => a.action)
    expect(actions).toEqual(expect.arrayContaining(['TREASURY_ACCOUNT_CREATED', 'TREASURY_TRANSFER_RECORDED', 'TREASURY_PAYABLES_CREATED', 'TREASURY_PAYABLE_PAID', 'TREASURY_MOVEMENT_REVERSED']))
  })

  it('shows reversal-aware balances in the overview read by the Financeiro', async () => {
    const view: any = await service.overview(A, { accountPage: 1, payablePage: 1, movementPage: 1 })
    const balances = Object.fromEntries((view.accounts.items ?? view.accounts).map((a: any) => [a.name, Number(a.balanceCents ?? a.balance)]))
    expect(balances).toMatchObject({ Caixa: 70000, Banco: 30000 })
  })
})
