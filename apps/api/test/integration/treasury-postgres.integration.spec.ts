import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { PrismaService } from '../../src/prisma/prisma.service'
import { TreasuryService } from '../../src/finance/treasury.service'
import { FinancialLedgerService } from '../../src/finance/financial-ledger'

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
      await db.treasuryReceiptCompensation.deleteMany({where})
      await db.treasuryReceiptCredit.deleteMany({where})
      await db.treasuryExpenseLink.deleteMany({where})
      await db.treasuryReversal.deleteMany({where})
      await db.treasuryMovement.deleteMany({where})
      await db.treasuryPayable.deleteMany({where})
      await db.treasuryAccount.deleteMany({where})
      await db.auditEvent.deleteMany({where})
      await db.receiptSettlement.deleteMany({where})
      await db.financialReceiptEntry.deleteMany({where})
      await db.paymentRefund.deleteMany({where})
      await db.payment.deleteMany({where})
      await db.charge.deleteMany({where})
      await db.customer.deleteMany({where})
      await db.expense.deleteMany({where})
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

  it('reverses a transfer exactly once, preserving the original and conserving total balance', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const original = await service.transfer(a,{entryKey:'t',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:300,reference:'QA'})
    const input = {entryKey:'reversal',movementId:original.id,reason:'Correção de lançamento',reference:'Comprovante QA'}
    const result = await Promise.all([service.reverseMovement(a,input),otherInstance.reverseMovement(a,input)])
    expect(result[0].id).toBe(result[1].id)
    expect(await db.treasuryMovement.findUnique({where:{id:original.id}})).toEqual(original)
    expect(await db.treasuryReversal.count({where:{orgId:a.orgId}})).toBe(1)
    expect(await db.auditEvent.count({where:{orgId:a.orgId,action:'TREASURY_MOVEMENT_REVERSED'}})).toBe(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(0)
    await expect(service.reverseMovement(a,{...input,entryKey:'another'})).rejects.toThrow('já estornada')
    await expect(service.reverseMovement(a,{...input,reason:'Outro motivo de teste'})).rejects.toThrow('outros dados')
    const data = await service.overview(a,{accountPage:1,payablePage:1,movementPage:1})
    expect(data.movements.items).toMatchObject([{id:original.id,amountCents:300,reversal:{id:result[0].id,reason:input.reason,reference:input.reference}}])
    expect(data.accounts.items.find(x=>x.id===from.id)?.balanceCents).toBe(1000)
    expect(data.accounts.items.find(x=>x.id===to.id)?.balanceCents).toBe(0)
    await expect(db.treasuryReversal.update({where:{id:result[0].id},data:{reason:'Alteração indevida'}})).rejects.toThrow()
    await expect(db.treasuryMovement.delete({where:{id:original.id}})).rejects.toThrow()
  })

  it('reopens a partially paid obligation without duplicating the original debit', async () => {
    const a = await actor()
    const {from} = await accounts(a)
    const [bill] = await service.createPayables(a,{entryKey:'bill',title:'QA',currency:'BRL',totalCents:500,dueDates:['2027-01-15']})
    const m = await service.payPayable(a,{entryKey:'payment',fromAccountId:from.id,payableId:bill.id,currency:'BRL',amountCents:200,reference:'QA'})
    await service.reverseMovement(a,{entryKey:'reversal',movementId:m.id,reason:'Pagamento devolvido',reference:'Comprovante QA'})
    expect(await service.getPayableBalance(a,bill.id,'BRL')).toBe(500)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    const data = await service.overview(a,{accountPage:1,payablePage:1,movementPage:1})
    expect(data.payables.items[0].balanceCents).toBe(500)
    expect(data.accounts.items.find(x=>x.id===from.id)?.balanceCents).toBe(1000)
    await service.payPayable(a,{entryKey:'pay-again',fromAccountId:from.id,payableId:bill.id,currency:'BRL',amountCents:500,reference:'QA'})
    expect(await service.getPayableBalance(a,bill.id,'BRL')).toBe(0)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(500)
    expect(await db.expense.count({where:{orgId:a.orgId}})).toBe(0)
    expect(await db.financialReceiptEntry.count({where:{orgId:a.orgId}})).toBe(0)
  })

  it('rejects insufficient destination balance, foreign actors and non-admin reversals', async () => {
    const a = await actor(), b = await actor(), manager = await actor('MANAGER')
    const {from,to} = await accounts(a)
    const original = await service.transfer(a,{entryKey:'t',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:300,reference:'QA'})
    await service.transfer(a,{entryKey:'spent',fromAccountId:to.id,toAccountId:from.id,currency:'BRL',amountCents:100,reference:'QA'})
    const input = {entryKey:'r',movementId:original.id,reason:'Correção de lançamento',reference:'QA'}
    await expect(service.reverseMovement(a,input)).rejects.toThrow('Saldo insuficiente')
    await expect(service.reverseMovement(b,input)).rejects.toThrow('não encontrada')
    await expect(service.reverseMovement(manager,input)).rejects.toThrow('não autorizada')
    expect(() => service.reverseMovement(a,{...input,reason:'curto'})).toThrow('Informe uma justificativa com pelo menos 10 caracteres.')
    expect(await db.treasuryReversal.count({where:{orgId:a.orgId}})).toBe(0)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(800)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(200)
    await expect(db.treasuryReversal.create({data:{orgId:b.orgId,currency:'BRL',movementId:original.id,entryKey:'foreign',requestHash:'qa',actorUserId:b.actorUserId,reason:input.reason,reference:'QA'}})).rejects.toThrow()
  })

  it('rolls back reversal on audit failure and serializes competing reversal keys', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const m = await service.transfer(a,{entryKey:'t',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:300,reference:'QA'})
    const input = {entryKey:'r',movementId:m.id,reason:'Correção de lançamento',reference:'QA'}
    const failing = new TreasuryService(db as unknown as PrismaService)
    const spy = jest.spyOn(failing as any,'audit').mockRejectedValueOnce(new Error('audit unavailable'))
    try {
      await expect(failing.reverseMovement(a,input)).rejects.toThrow('audit unavailable')
      expect(await db.treasuryReversal.count({where:{orgId:a.orgId}})).toBe(0)
      expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(700)
    } finally { spy.mockRestore() }
    const results = await Promise.allSettled([service.reverseMovement(a,input),otherInstance.reverseMovement(a,{...input,entryKey:'r2'})])
    expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(0)
  })

  it('performs admission inside the transaction, skips a replay and rolls back a rejected new event', async () => {
    const a = await actor()
    const {from,to} = await accounts(a)
    const input = {entryKey:'admitted',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:100,reference:'QA'}
    const order: string[] = []
    const admission = {
      lock: jest.fn(async () => { order.push('lock') }),
      assert: jest.fn(async () => { order.push('assert') }),
    }
    const saved = await service.transfer(a,input,admission)
    const replayed = await otherInstance.transfer(a,input,admission)
    expect(saved.id).toBe(replayed.id)
    expect(order).toEqual(['lock','assert','lock'])
    const denied = {lock:admission.lock,assert:jest.fn(async()=>{throw new Error('commercial denied')})}
    await expect(service.transfer(a,{...input,entryKey:'denied'},denied)).rejects.toThrow('commercial denied')
    expect(await db.treasuryMovement.count({where:{orgId:a.orgId}})).toBe(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(900)
    expect(await service.getAccountBalance(a,to.id,'BRL')).toBe(100)
    expect(await db.auditEvent.count({where:{orgId:a.orgId,action:'TREASURY_TRANSFER_RECORDED'}})).toBe(1)
  })

  async function officialSettlement(a: Awaited<ReturnType<typeof actor>>, amountCents = 500) {
    const customer = await db.customer.create({data:{orgId:a.orgId,name:'Cliente QA',phone:'11900000000'}})
    const charge = await db.charge.create({data:{orgId:a.orgId,customerId:customer.id,amountCents,currency:'BRL',status:'PAID',dueDate:new Date(),paidAt:new Date()}})
    const payment = await db.payment.create({data:{orgId:a.orgId,chargeId:charge.id,amountCents,method:'PIX'}})
    const entry = await db.financialReceiptEntry.findFirstOrThrow({where:{orgId:a.orgId,sourceId:payment.id,kind:'RECEIPT'}})
    const ledger = new FinancialLedgerService(db as unknown as PrismaService)
    await ledger.settle(a.orgId,a.actorUserId,entry.id,{entryKey:randomUUID(),feeCents:20,settledAt:new Date().toISOString(),reference:'QA'})
    const settlement = await db.receiptSettlement.findFirstOrThrow({where:{orgId:a.orgId,entryId:entry.id,status:'ACTIVE'}})
    return {entry,settlement,ledger,payment}
  }

  it('credits only the official net after account opening, once per receipt, without a second receipt', async()=>{
    const a=await actor(), b=await actor()
    const {from}=await accounts(a), foreign=await accounts(b)
    const {entry,settlement,ledger}=await officialSettlement(a)
    const input={entryKey:'credit',accountId:from.id,settlementId:settlement.id,reference:'Extrato QA'}
    await expect(service.recordReceiptCredit(b,{...input,accountId:foreign.from.id})).rejects.toThrow()
    const results=await Promise.all([service.recordReceiptCredit(a,input),otherInstance.recordReceiptCredit(a,input)])
    expect(results[0].id).toBe(results[1].id)
    expect(results[0].netCents).toBe(480)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1480)
    await expect(service.recordReceiptCredit(a,{...input,entryKey:'another'})).rejects.toThrow('já vinculado')
    const late=await service.createAccount(a,{entryKey:'late',name:'Outra conta',currency:'BRL',openingBalanceCents:0})
    await expect(service.recordReceiptCredit(a,{...input,entryKey:'late-credit',accountId:late.id})).rejects.toThrow('corte')
    expect(await db.financialReceiptEntry.count({where:{orgId:a.orgId}})).toBe(1)
    const review=await service.sourceReview(a,{receiptPage:1,expensePage:1})
    expect(review.receipts.items).toMatchObject([{id:entry.id,settlement:{netCents:480},credit:{netCents:480,account:{id:from.id},compensation:null}}])
    expect((await service.sourceReview(b,{receiptPage:1,expensePage:1})).receipts.total).toBe(0)
    const compensation={entryKey:'compensate',creditId:results[0].id,reason:'Devolução conferida',reference:'Extrato QA 2'}
    await expect(service.compensateReceiptCredit(a,compensation)).rejects.toThrow('ainda está ativa')
    await ledger.voidSettlement(a.orgId,a.actorUserId,settlement.id,{reason:'Correção QA'})
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1480)
    expect((await service.sourceReview(a,{receiptPage:1,expensePage:1})).receipts.items[0].credit?.settlement.status).toBe('VOIDED')
    const compensated=await Promise.all([service.compensateReceiptCredit(a,compensation),otherInstance.compensateReceiptCredit(a,compensation)])
    expect(compensated[0].id).toBe(compensated[1].id)
    expect(await service.cashFlow(a,{currency:'BRL',historyDays:30,forecastDays:30})).toMatchObject({balanceCents:1000,incomingCents:480,outgoingCents:480})
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    expect((await service.overview(a,{accountPage:1,payablePage:1,movementPage:1})).accounts.items.find(x=>x.id===from.id)?.balanceCents).toBe(1000)
    expect(await db.financialReceiptEntry.count({where:{orgId:a.orgId}})).toBe(1)
    await expect(db.treasuryReceiptCredit.update({where:{id:results[0].id},data:{netCents:1}})).rejects.toThrow()
  })

  it('flags refund history and does not credit a refunded receipt automatically', async()=>{
    const a=await actor()
    const {from}=await accounts(a)
    const {settlement,payment}=await officialSettlement(a)
    await db.paymentRefund.create({data:{orgId:a.orgId,paymentId:payment.id,providerRefundId:'re_'+randomUUID(),providerEventId:'evt_'+randomUUID(),amountCents:100,currency:'brl',refundedAt:new Date()}})
    await expect(service.recordReceiptCredit(a,{entryKey:'credit',accountId:from.id,settlementId:settlement.id,reference:'QA'})).rejects.toThrow('histórico de reembolso')
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    const review=await service.sourceReview(a,{receiptPage:1,expensePage:1})
    expect(review.receipts.items.some(r=>r.kind==='REFUND')).toBe(true)
    expect(review.receipts.items.find(r=>r.kind==='RECEIPT')?.relatedAdjustments).toBe(true)
  })

  it('links an existing one-off expense without recognizing or paying it a second time', async()=>{
    const a=await actor(), b=await actor()
    const {from}=await accounts(a)
    const expense=await db.expense.create({data:{orgId:a.orgId,title:'Despesa QA',amountCents:500,currency:'BRL',category:'OPERATIONS',occurredAt:new Date()}})
    const [payable]=await service.createPayables(a,{entryKey:'bill',title:'Fornecedor QA',currency:'BRL',totalCents:500,dueDates:['2027-01-15']})
    const input={entryKey:'link',expenseId:expense.id,payableId:payable.id,reference:'NF QA'}
    await expect(service.linkExpense(b,input)).rejects.toThrow()
    const link=await service.linkExpense(a,input)
    expect((await otherInstance.linkExpense(a,input)).id).toBe(link.id)
    await expect(service.linkExpense(a,{...input,entryKey:'other'})).rejects.toThrow('já vinculada')
    expect(await db.expense.count({where:{orgId:a.orgId}})).toBe(1)
    expect(await service.getPayableBalance(a,payable.id,'BRL')).toBe(500)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(1000)
    await service.payPayable(a,{entryKey:'pay',fromAccountId:from.id,payableId:payable.id,currency:'BRL',amountCents:200,reference:'QA'})
    expect(await db.expense.count({where:{orgId:a.orgId}})).toBe(1)
    expect(await service.getAccountBalance(a,from.id,'BRL')).toBe(800)
    expect((await service.sourceReview(a,{receiptPage:1,expensePage:1})).expenses.items[0]).toMatchObject({link:{payable:{id:payable.id}},linkNeedsReview:false})
    await db.expense.update({where:{id:expense.id},data:{amountCents:550}})
    expect((await service.sourceReview(a,{receiptPage:1,expensePage:1})).expenses.items[0].linkNeedsReview).toBe(true)
  })

  it('reconciles cash flow, transfer scope, reversal dates and outstanding projection', async()=>{
    const a=await actor(), b=await actor()
    const {from,to}=await accounts(a), foreign=await accounts(b)
    const input={currency:'BRL',historyDays:30,forecastDays:30}
    const initial=await service.cashFlow(a,input)
    const due=new Date(initial.today+'T00:00:00.000Z')
    due.setUTCDate(due.getUTCDate()+1)
    const [bill]=await service.createPayables(a,{entryKey:'bill',title:'QA',currency:'BRL',totalCents:400,dueDates:[due.toISOString().slice(0,10)]})
    await service.transfer(a,{entryKey:'transfer',fromAccountId:from.id,toAccountId:to.id,currency:'BRL',amountCents:200,reference:'QA'})
    const payment=await service.payPayable(a,{entryKey:'payment',fromAccountId:from.id,payableId:bill.id,currency:'BRL',amountCents:100,reference:'QA'})
    await service.reverseMovement(a,{entryKey:'reversal',movementId:payment.id,reason:'Pagamento devolvido',reference:'QA'})
    await service.payPayable(a,{entryKey:'payment2',fromAccountId:from.id,payableId:bill.id,currency:'BRL',amountCents:150,reference:'QA'})
    await service.createAccount(a,{entryKey:'usd',name:'USD',currency:'USD',openingBalanceCents:123})
    const all=await service.cashFlow(a,input)
    expect(all).toMatchObject({accountCount:2,openingCents:1000,balanceCents:850,incomingCents:100,outgoingCents:250,projection:{dueCents:250,overdueCents:0,projectedBalanceCents:600,incomingAssumedCents:0}})
    const one=await service.cashFlow(a,{...input,accountId:from.id})
    expect(one).toMatchObject({accountCount:1,balanceCents:650,incomingCents:100,outgoingCents:450,projection:null})
    expect((await service.cashFlow(a,{...input,currency:'USD'})).balanceCents).toBe(123)
    await expect(service.cashFlow(a,{...input,accountId:foreign.from.id})).rejects.toThrow()
    const empty=await service.cashFlow(a,{...input,currency:'EUR'})
    expect(empty).toMatchObject({accountCount:0,balanceCents:null,projection:{projectedBalanceCents:null}})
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
