import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { PrismaService } from '../../src/prisma/prisma.service'
import { TreasuryService } from '../../src/finance/treasury.service'

const suite = process.env.RUN_REAL_INTEGRATION === 'true' ? describe : describe.skip

suite('Treasury V9 foundation / disposable PostgreSQL', () => {
  const db = new PrismaClient()
  const service = new TreasuryService(db as unknown as PrismaService)
  const otherInstance = new TreasuryService(db as unknown as PrismaService)
  const orgIds: string[] = []

  async function actor(role: 'ADMIN' | 'MANAGER' | 'STAFF' = 'ADMIN') {
    const orgId = randomUUID(), actorUserId = randomUUID()
    orgIds.push(orgId)
    await db.organization.create({data:{id:orgId,name:'Treasury QA',slug:orgId}})
    await db.user.create({data:{id:actorUserId,orgId,email:actorUserId+'@example.invalid',role,active:true}})
    return {orgId,actorUserId}
  }

  async function accounts(a: Awaited<ReturnType<typeof actor>>, cents = 1000) {
    const from = await service.createAccount(a,{entryKey:'from',name:'Banco QA',currency:'BRL',openingBalanceCents:cents})
    const to = await service.createAccount(a,{entryKey:'to',name:'Caixa QA',currency:'BRL',openingBalanceCents:0})
    return {from,to}
  }

  beforeAll(() => db.$connect())
  afterAll(async () => {
    try {
      const where = {orgId:{in:orgIds}}
      await db.treasuryMovement.deleteMany({where})
      await db.treasuryPayable.deleteMany({where})
      await db.treasuryAccount.deleteMany({where})
      await db.auditEvent.deleteMany({where})
      await db.user.deleteMany({where})
      await db.organization.deleteMany({where:{id:{in:orgIds}}})
    } finally { await db.$disconnect() }
  })

  it('replays account creation and a transfer without duplicating an entry or audit', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const opened = await service.createAccount(a,{entryKey:'from',name:'Banco QA',currency:'BRL',openingBalanceCents:1000})
    expect(opened.id).toBe(from.id)
    await expect(service.createAccount(a,{entryKey:'from',name:'Banco QA',currency:'BRL',openingBalanceCents:900})).rejects.toThrow('outros dados')
    const input = {entryKey:'move-1',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:301,reference:'Extrato QA'}
    const results = await Promise.all(Array.from({length:5},(_,i)=>(i%2?service:otherInstance).transfer(a,input)))
    expect(new Set(results.map(x=>x.id)).size).toBe(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(699)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(301)
    expect(await db.treasuryMovement.count({where:{orgId:a.orgId}})).toBe(1)
    expect(await db.auditEvent.count({where:{orgId:a.orgId,action:'TREASURY_TRANSFER_RECORDED'}})).toBe(1)
    await expect(service.transfer(a,{...input,amountCents:302})).rejects.toThrow('outros dados')
  })

  it('serializes concurrent debits across instances without an overdraft', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const input = {fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:700,reference:'QA'}
    const results = await Promise.allSettled([service.transfer(a,{...input,entryKey:'a'}),otherInstance.transfer(a,{...input,entryKey:'b'})])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(300)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(700)
  })

  it('creates exact installments and supports partial payable settlement without overpaying', async () => {
    const a = await actor('MANAGER')
    const {from} = await accounts(a,2000)
    const input = {entryKey:'bill',title:'Fornecedor QA',currency:'BRL',totalCents:1001,dueDates:['2027-01-15','2027-02-15']}
    const rows = await service.createPayables(a,input)
    expect(rows.map(r=>r.amountCents)).toEqual([501,500])
    expect((await otherInstance.createPayables(a,input)).map(r=>r.id)).toEqual(rows.map(r=>r.id))
    const pay = {fromAccountId:from.id,payableId:rows[0].id,currency:'BRL',amountCents:201,reference:'Comprovante QA',entryKey:'partial'}
    await service.payPayable(a,pay)
    await otherInstance.payPayable(a,pay)
    expect(await service.getPayableBalance(a,rows[0].id,'BRL')).toBe(300)
    await expect(service.payPayable(a,{...pay,entryKey:'overpay',amountCents:301})).rejects.toThrow('superior')
    const candidates = await Promise.allSettled([service.payPayable(a,{...pay,entryKey:'remaining-a',amountCents:300}),otherInstance.payPayable(a,{...pay,entryKey:'remaining-b',amountCents:300})])
    expect(candidates.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(await service.getPayableBalance(a,rows[0].id,'BRL')).toBe(0)
    expect(await service.getPayableBalance(a,rows[1].id,'BRL')).toBe(500)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1499)
    // Treasury has not been integrated with expense recognition or receipts yet.
    expect(await db.expense.count({where:{orgId:a.orgId}})).toBe(0)
    expect(await db.financialReceiptEntry.count({where:{orgId:a.orgId}})).toBe(0)
  })

  it('rolls back the movement when its audit fails', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const failing = new TreasuryService(db as unknown as PrismaService)
    const spy = jest.spyOn(failing as any,'audit').mockRejectedValueOnce(new Error('audit unavailable'))
    try {
      await expect(failing.transfer(a,{entryKey:'audit-failure',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:100,reference:'QA'})).rejects.toThrow('audit unavailable')
      expect(await db.treasuryMovement.count({where:{orgId:a.orgId}})).toBe(0)
      expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
      expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(0)
    } finally { spy.mockRestore() }
  })

  it('rejects cross-tenant, cross-currency and unauthorized operations at the service boundary', async () => {
    const a = await actor(), b = await actor(), staff = await actor('STAFF')
    const {from} = await accounts(a), foreign = await accounts(b)
    const usd = await service.createAccount(a,{entryKey:'usd',name:'USD QA',currency:'USD',openingBalanceCents:0})
    const input = {entryKey:'bad',fromAccountId:from.id,currency:'BRL',amountCents:100,reference:'QA'}
    await expect(service.transfer(a,{...input,toAccountId:foreign.to.id})).rejects.toThrow()
    await expect(service.transfer(a,{...input,toAccountId:usd.id})).rejects.toThrow()
    await expect(service.getAccountBalance({orgId:a.orgId,actorUserId:b.actorUserId},from.id,'BRL')).rejects.toThrow('não autorizada')
    await expect(service.createAccount(staff,{entryKey:'staff',name:'QA',currency:'BRL',openingBalanceCents:0})).rejects.toThrow('não autorizada')
    expect(await db.treasuryMovement.count({where:{orgId:a.orgId}})).toBe(0)
  })

  it('returns tenant-scoped paginated balances and linked movement references without leaking internal keys', async () => {
    const a = await actor(), b = await actor()
    const {from,to} = await accounts(a), foreign = await accounts(b)
    const [bill] = await service.createPayables(a,{entryKey:'bill',title:'QA',currency:'BRL',totalCents:500,dueDates:['2027-01-15']})
    await service.transfer(a,{entryKey:'transfer',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:250,reference:'QA'})
    await service.payPayable(a,{entryKey:'payment',fromAccountId:from.id,payableId:bill.id,currency:'BRL',amountCents:100,reference:'QA'})
    const pages = {accountPage:1,payablePage:1,movementPage:1}
    const data = await service.overview(a,pages)
    expect(data.accounts.total).toBe(2)
    expect(data.accounts.items.find(x=>x.id===from.id)).toMatchObject({balanceCents:650,openingBalanceCents:1000,currency:'BRL'})
    expect(data.accounts.items.find(x=>x.id===to.id)).toMatchObject({balanceCents:250})
    expect(data.accounts.items.some(x=>x.id===foreign.from.id)).toBe(false)
    expect(data.payables.items).toMatchObject([{id:bill.id,balanceCents:400,dueDate:'2027-01-15'}])
    expect(data.movements.total).toBe(2)
    expect(data.movements.items.find(x=>x.kind==='TRANSFER')).toMatchObject({fromAccount:{id:from.id},toAccount:{id:to.id},payable:null})
    expect(data.movements.items.find(x=>x.kind==='PAYABLE_PAYMENT')).toMatchObject({fromAccount:{id:from.id},toAccount:null,payable:{id:bill.id}})
    expect(JSON.stringify(data)).not.toMatch(/requestHash|actorUserId|entryKey|orgId/)
    expect((await service.overview(a,{...pages,accountPage:2})).accounts).toMatchObject({items:[],total:2,page:2,pages:1})
    await expect(service.overview({orgId:a.orgId,actorUserId:b.actorUserId},pages)).rejects.toThrow()
  })

  it('enforces database tenant/currency scope, event shape and update immutability', async () => {
    const a = await actor(), b = await actor()
    const {from,to} = await accounts(a), foreign = await accounts(b)
    const data = {orgId:a.orgId,actorUserId:a.actorUserId,kind:'TRANSFER' as const,amountCents:1,currency:'BRL',fromAccountId:from.id,toAccountId:foreign.to.id,entryKey:'db-bad',requestHash:'test',reference:'QA'}
    await expect(db.treasuryMovement.create({data})).rejects.toThrow()
    await expect(db.treasuryMovement.create({data:{...data,toAccountId:from.id}})).rejects.toThrow()
    await expect(db.treasuryMovement.create({data:{...data,toAccountId:to.id,amountCents:0}})).rejects.toThrow()
    const m = await service.transfer(a,{entryKey:'valid',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:5,reference:'QA'})
    await expect(db.treasuryMovement.update({where:{id:m.id},data:{amountCents:6}})).rejects.toThrow()
    await expect(db.treasuryAccount.update({where:{id:from.id},data:{openingBalanceCents:10}})).rejects.toThrow()
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(995)
  })
})
