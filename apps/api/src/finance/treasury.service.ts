import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, TreasuryAccount, TreasuryPayable } from '@prisma/client'
import { createHash } from 'node:crypto'
import { PrismaService } from '../prisma/prisma.service'
import { treasuryCents, treasuryCurrency, treasuryInstallments, treasuryText } from './treasury-rules'

type Actor = { orgId: string; actorUserId: string }

/** Prepared HTTP admission. Lock precedes the organization lock; assertion is only for a new event. */
export type TreasuryWriteAdmission = {
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>;
  assert: (tx: Prisma.TransactionClient) => Promise<unknown>;
}
type Transfer = { entryKey: string; fromAccountId: string; toAccountId: string; currency: string; amountCents: number; reference: string }
type PayablePayment = { entryKey: string; fromAccountId: string; payableId: string; currency: string; amountCents: number; reference: string }

const hash = (values: readonly unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
function replay(saved: { requestHash: string }, requestHash: string) {
  if (saved.requestHash !== requestHash) throw new ConflictException('Chave de operação já utilizada com outros dados.')
}

/**
 * V9 treasury foundation. Tenant-facing writes remain gated at the controller.
 * Every operation is serialized per organization; audit and money movement commit together.
 * This is treasury only: no automatic postings to expenses, receipts, Stripe, or POS.
 * Explicit source-backed credit and evidence links never mutate source documents or their KPIs.
 * Account balances are derived from explicit opening balances and journal movements.
 */
@Injectable()
export class TreasuryService {
  constructor(private readonly prisma: PrismaService) {}

  private run<T>(actor: Actor, work: (tx: Prisma.TransactionClient) => Promise<T>, adminOnly = false, admission?: TreasuryWriteAdmission): Promise<T> {
    return this.prisma.$transaction(async tx => {
      if (admission) await admission.lock(tx)
      const org = await tx.$queryRaw<Array<{id: string}>>`SELECT "id" FROM "Organization" WHERE "id" = ${actor.orgId} FOR UPDATE`
      if (!org.length) throw new NotFoundException('Organização não encontrada.')
      const user = await tx.user.findFirst({ where: { id: actor.actorUserId, orgId: actor.orgId, active: true, role: { in: adminOnly ? ['ADMIN'] : ['ADMIN', 'MANAGER'] } }, select: { id: true } })
      if (!user) throw new ForbiddenException('Operação financeira não autorizada.')
      return work(tx)
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
  }

  private async audit(tx: Prisma.TransactionClient, actor: Actor, action: string, entityType: string, entityId: string, metadata: Prisma.InputJsonObject) {
    await tx.auditEvent.create({ data: { orgId: actor.orgId, actorUserId: actor.actorUserId, action, entityType, entityId, metadata } })
  }

  private async account(tx: Prisma.TransactionClient, orgId: string, id: string, currency: string) {
    const account = await tx.treasuryAccount.findFirst({ where: { id, orgId, currency } })
    if (!account) throw new NotFoundException('Conta financeira não encontrada nesta organização e moeda.')
    return account
  }

  private async accountBalance(tx: Prisma.TransactionClient, account: TreasuryAccount): Promise<number> {
    // SQL sum uses bigint, preventing overflow of accumulated historical Int movements.
    const [row] = await tx.$queryRaw<Array<{ balance: bigint }>>`
      SELECT (${account.openingBalanceCents}::bigint
        + COALESCE(SUM(CASE WHEN "toAccountId" = ${account.id} THEN "amountCents"::bigint ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN "fromAccountId" = ${account.id} THEN "amountCents"::bigint ELSE 0 END), 0))::bigint AS balance
      FROM "TreasuryMovement" m
      WHERE "orgId" = ${account.orgId} AND "currency" = ${account.currency}
        AND ("fromAccountId" = ${account.id} OR "toAccountId" = ${account.id})
        AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m."id" AND r."orgId" = m."orgId" AND r."currency" = m."currency")
    `
    const legacyBalance = Number(row.balance)
    if (!Number.isSafeInteger(legacyBalance)) throw new ConflictException('Saldo da conta exige conferência.')
    const amount = legacyBalance + await this.activeSourceCredits(tx, account)
    if (!Number.isSafeInteger(amount) || amount < 0) throw new ConflictException('Saldo da conta exige conferência.')
    return amount
  }

  private async activeSourceCredits(tx: Prisma.TransactionClient, account: TreasuryAccount): Promise<number> {
    const [row] = await tx.$queryRaw<Array<{ total: bigint }>>`
      SELECT COALESCE(SUM(c."netCents"::bigint),0)::bigint AS total
      FROM "TreasuryReceiptCredit" c
      WHERE c."orgId" = ${account.orgId} AND c."accountId" = ${account.id} AND c."currency" = ${account.currency}
        AND NOT EXISTS (SELECT 1 FROM "TreasuryReceiptCompensation" r WHERE r."creditId" = c."id" AND r."orgId" = c."orgId" AND r."currency" = c."currency")
    `
    const cents = Number(row.total)
    if (!Number.isSafeInteger(cents) || cents < 0) throw new ConflictException('Créditos da tesouraria exigem conferência.')
    return cents
  }

  private async payableBalance(tx: Prisma.TransactionClient, payable: TreasuryPayable) {
    const paid = await tx.treasuryMovement.aggregate({ where: { orgId: payable.orgId, payableId: payable.id, currency: payable.currency, kind: 'PAYABLE_PAYMENT', reversal: { is: null } }, _sum: { amountCents: true } })
    const amount = payable.amountCents - (paid._sum.amountCents ?? 0)
    if (amount < 0) throw new ConflictException('Saldo da obrigação exige conferência.')
    return amount
  }

  createAccount(actor: Actor, input: { entryKey: string; name: string; currency: string; openingBalanceCents: number }, admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const name = treasuryText(input.name, 'Nome')
    const currency = treasuryCurrency(input.currency)
    const openingBalanceCents = treasuryCents(input.openingBalanceCents, true)
    const requestHash = hash([name, currency, openingBalanceCents])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryAccount.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      if (admission) await admission.assert(tx)
      const account = await tx.treasuryAccount.create({ data: { orgId: actor.orgId, name, currency, openingBalanceCents, entryKey, requestHash, actorUserId: actor.actorUserId } })
      await this.audit(tx, actor, 'TREASURY_ACCOUNT_CREATED', 'TreasuryAccount', account.id, { name, currency, openingBalanceCents, entryKey })
      return account
    }, false, admission)
  }

  createPayables(actor: Actor, input: { entryKey: string; title: string; currency: string; totalCents: number; dueDates: string[] }, admission?: TreasuryWriteAdmission) {
    const batchKey = treasuryText(input.entryKey, 'Chave', 120)
    const title = treasuryText(input.title, 'Descrição')
    const currency = treasuryCurrency(input.currency)
    const installments = treasuryInstallments(input.totalCents, input.dueDates)
    const requestHash = hash([title, currency, input.totalCents, input.dueDates])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryPayable.findMany({ where: { orgId: actor.orgId, batchKey }, orderBy: { installmentNumber: 'asc' } })
      if (saved.length) {
        for (const item of saved) replay(item, requestHash)
        if (saved.length !== installments.length) throw new ConflictException('Parcelamento incompleto; conferência necessária.')
        return saved
      }
      if (admission) await admission.assert(tx)
      const rows: TreasuryPayable[] = []
      for (const installment of installments) rows.push(await tx.treasuryPayable.create({ data: { ...installment, orgId: actor.orgId, currency, title, batchKey, requestHash, actorUserId: actor.actorUserId } }))
      await this.audit(tx, actor, 'TREASURY_PAYABLES_CREATED', 'TreasuryPayable', rows[0].id, { batchKey, title, currency, totalCents: input.totalCents, installmentIds: rows.map(r => r.id) })
      return rows
    }, false, admission)
  }

  transfer(actor: Actor, input: Transfer, admission?: TreasuryWriteAdmission) {
    return this.move(actor, { ...input, kind: 'TRANSFER', payableId: null }, admission)
  }

  payPayable(actor: Actor, input: PayablePayment, admission?: TreasuryWriteAdmission) {
    return this.move(actor, { ...input, kind: 'PAYABLE_PAYMENT', toAccountId: null }, admission)
  }

  private move(actor: Actor, input: (Transfer & { kind: 'TRANSFER'; payableId: null }) | (PayablePayment & { kind: 'PAYABLE_PAYMENT'; toAccountId: null }), admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const currency = treasuryCurrency(input.currency)
    const amountCents = treasuryCents(input.amountCents)
    const fromAccountId = treasuryText(input.fromAccountId, 'Conta de origem', 120)
    const toAccountId = input.kind === 'TRANSFER' ? treasuryText(input.toAccountId, 'Conta de destino', 120) : null
    const payableId = input.kind === 'PAYABLE_PAYMENT' ? treasuryText(input.payableId, 'Obrigação', 120) : null
    const reference = treasuryText(input.reference, 'Referência')
    if (fromAccountId === toAccountId) throw new BadRequestException('Origem e destino devem ser diferentes.')
    const requestHash = hash([input.kind, currency, amountCents, fromAccountId, toAccountId, payableId, reference])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryMovement.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      const from = await this.account(tx, actor.orgId, fromAccountId, currency)
      if (amountCents > await this.accountBalance(tx, from)) throw new ConflictException('Saldo insuficiente.')
      if (toAccountId) {
        const to = await this.account(tx, actor.orgId, toAccountId, currency)
        if (!Number.isSafeInteger(await this.accountBalance(tx, to) + amountCents)) throw new ConflictException('Saldo de destino excede o limite.')
      }
      if (payableId) {
        const payable = await tx.treasuryPayable.findFirst({ where: { id: payableId, orgId: actor.orgId, currency } })
        if (!payable) throw new NotFoundException('Obrigação não encontrada nesta organização e moeda.')
        if (amountCents > await this.payableBalance(tx, payable)) throw new ConflictException('Pagamento superior ao saldo da obrigação.')
      }
      if (admission) await admission.assert(tx)
      const movement = await tx.treasuryMovement.create({ data: { orgId: actor.orgId, kind: input.kind, currency, amountCents, fromAccountId, toAccountId, payableId, entryKey, requestHash, actorUserId: actor.actorUserId, reference } })
      await this.audit(tx, actor, input.kind === 'TRANSFER' ? 'TREASURY_TRANSFER_RECORDED' : 'TREASURY_PAYABLE_PAID', 'TreasuryMovement', movement.id, { currency, amountCents, fromAccountId, toAccountId, payableId, entryKey, reference })
      return movement
    }, false, admission)
  }

  /**
   * Full reversal of an internal record, not a bank refund or a Stripe chargeback.
   * The original is immutable. The compensating event neutralizes its effect once.
   * An actual refund/return of funds must be verified before this internal operation.
   */
  reverseMovement(actor: Actor, input: { entryKey: string; movementId: string; reason: string; reference: string }, admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const movementId = treasuryText(input.movementId, 'Movimentação', 120)
    const reason = treasuryText(input.reason, 'Justificativa')
    const reference = treasuryText(input.reference, 'Comprovante')
    if (reason.length < 10) throw new BadRequestException('Informe uma justificativa com pelo menos 10 caracteres.')
    const requestHash = hash([movementId, reason, reference])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryReversal.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      const original = await tx.treasuryMovement.findFirst({ where: { id: movementId, orgId: actor.orgId }, include: { reversal: true } })
      if (!original) throw new NotFoundException('Movimentação não encontrada nesta organização.')
      if (original.reversal) throw new ConflictException('Movimentação já estornada.')
      const from = await this.account(tx, actor.orgId, original.fromAccountId, original.currency)
      if (!Number.isSafeInteger(await this.accountBalance(tx, from) + original.amountCents)) {
        throw new ConflictException('Saldo de origem excede o limite.')
      }
      if (original.kind === 'TRANSFER') {
        if (!original.toAccountId) throw new ConflictException('Transferência sem destino.')
        const to = await this.account(tx, actor.orgId, original.toAccountId, original.currency)
        if (original.amountCents > await this.accountBalance(tx, to)) throw new ConflictException('Saldo insuficiente na conta de destino para estorno.')
      } else {
        if (!original.payableId) throw new ConflictException('Baixa sem obrigação.')
        const payable = await tx.treasuryPayable.findFirst({ where: { id: original.payableId, orgId: actor.orgId, currency: original.currency } })
        if (!payable || await this.payableBalance(tx, payable) + original.amountCents > payable.amountCents) {
          throw new ConflictException('Saldo da obrigação exige conferência antes do estorno.')
        }
      }
      if (admission) await admission.assert(tx)
      const reversal = await tx.treasuryReversal.create({ data: { orgId: actor.orgId, currency: original.currency, movementId, entryKey, requestHash, actorUserId: actor.actorUserId, reason, reference } })
      await this.audit(tx, actor, 'TREASURY_MOVEMENT_REVERSED', 'TreasuryReversal', reversal.id, {
        movementId, kind: original.kind, currency: original.currency, amountCents: original.amountCents,
        fromAccountId: original.fromAccountId, toAccountId: original.toAccountId, payableId: original.payableId,
        entryKey, reason, reference,
      })
      return reversal
    }, true, admission)
  }

  /**
   * Internal only, no HTTP writer. Explicit verification of a bank credit is mandatory.
   * A receipt is linked once for its lifetime, even after compensation; a replacement
   * settlement needs a subsequent reviewed contract. Source voids never move money by themselves.
   */
  recordReceiptCredit(actor: Actor, input: { entryKey: string; accountId: string; settlementId: string; reference: string }, admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const accountId = treasuryText(input.accountId, 'Conta', 120)
    const settlementId = treasuryText(input.settlementId, 'Liquidação', 120)
    const reference = treasuryText(input.reference, 'Comprovante')
    const requestHash = hash([accountId, settlementId, reference])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryReceiptCredit.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      // NOWAIT avoids waiting for an independent ledger void while holding the organization lock.
      const locked = await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM "ReceiptSettlement" WHERE "id" = ${settlementId} AND "orgId" = ${actor.orgId} FOR UPDATE NOWAIT`
      if (!locked.length) throw new NotFoundException('Liquidação não encontrada nesta organização.')
      const settlement = await tx.receiptSettlement.findFirstOrThrow({ where: { id: settlementId, orgId: actor.orgId }, include: { entry: true } })
      const entry = settlement.entry
      if (settlement.status !== 'ACTIVE' || entry.kind !== 'RECEIPT' || entry.method === 'CASH') throw new ConflictException('Liquidação não elegível para crédito.')
      const currency = treasuryCurrency(entry.currency)
      const netCents = treasuryCents(settlement.netCents)
      if (settlement.grossCents !== entry.amountCents || settlement.feeCents < 0 || netCents !== settlement.grossCents - settlement.feeCents) throw new ConflictException('Valores da liquidação exigem conferência.')
      const account = await this.account(tx, actor.orgId, accountId, currency)
      if (settlement.settledAt <= account.createdAt || settlement.settledAt > new Date()) throw new ConflictException('Liquidação fora do corte de abertura da conta.')
      const previous = await tx.treasuryReceiptCredit.findFirst({ where: { orgId: actor.orgId, entryId: entry.id } })
      if (previous) throw new ConflictException('Recebimento já vinculado à tesouraria.')
      // Do not credit a source with any known refund/reversal on the same document.
      // This conservative check intentionally excludes unrelated payments on a refunded order.
      const related = entry.chargeId ? { chargeId: entry.chargeId } : entry.salesOrderId ? { salesOrderId: entry.salesOrderId } : null
      if (!related) throw new ConflictException('Origem documental exige conferência.')
      const refunds = await tx.financialReceiptEntry.count({ where: { orgId: actor.orgId, ...related, kind: { in: ['REFUND','REFUND_REVERSAL'] } } })
      if (refunds) throw new ConflictException('Recebimento com histórico de reembolso exige conferência.')
      if (!Number.isSafeInteger(await this.accountBalance(tx, account) + netCents)) throw new ConflictException('Saldo de destino excede o limite.')
      if (admission) await admission.assert(tx)
      const credit = await tx.treasuryReceiptCredit.create({ data: { orgId: actor.orgId, currency, accountId, entryId: entry.id, settlementId, netCents, entryKey, requestHash, actorUserId: actor.actorUserId, reference } })
      await this.audit(tx, actor, 'TREASURY_RECEIPT_CREDITED', 'TreasuryReceiptCredit', credit.id, { entryId: entry.id, settlementId, accountId, currency, netCents, reference, entryKey })
      return credit
    }, true, admission)
  }

  /** Independent evidence of returned funds, only after the source settlement was voided. */
  compensateReceiptCredit(actor: Actor, input: { entryKey: string; creditId: string; reason: string; reference: string }, admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const creditId = treasuryText(input.creditId, 'Crédito', 120)
    const reason = treasuryText(input.reason, 'Justificativa')
    const reference = treasuryText(input.reference, 'Comprovante')
    if (reason.length < 10) throw new BadRequestException('Informe uma justificativa com pelo menos 10 caracteres.')
    const requestHash = hash([creditId, reason, reference])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryReceiptCompensation.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      const credit = await tx.treasuryReceiptCredit.findFirst({ where: { id: creditId, orgId: actor.orgId }, include: { compensation: true } })
      if (!credit) throw new NotFoundException('Crédito não encontrado nesta organização.')
      if (credit.compensation) throw new ConflictException('Crédito já compensado.')
      const locked = await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM "ReceiptSettlement" WHERE "id" = ${credit.settlementId} AND "orgId" = ${actor.orgId} FOR UPDATE NOWAIT`
      if (!locked.length) throw new ConflictException('Liquidação de origem indisponível.')
      const source = await tx.receiptSettlement.findFirstOrThrow({ where: { id: credit.settlementId, orgId: actor.orgId } })
      if (source.status !== 'VOIDED') throw new ConflictException('A liquidação de origem ainda está ativa.')
      const account = await this.account(tx, actor.orgId, credit.accountId, credit.currency)
      if (await this.accountBalance(tx, account) < credit.netCents) throw new ConflictException('Saldo insuficiente para compensar o crédito.')
      if (admission) await admission.assert(tx)
      const compensation = await tx.treasuryReceiptCompensation.create({ data: { orgId: actor.orgId, currency: credit.currency, creditId, entryKey, requestHash, actorUserId: actor.actorUserId, reason, reference } })
      await this.audit(tx, actor, 'TREASURY_RECEIPT_COMPENSATED', 'TreasuryReceiptCompensation', compensation.id, { creditId, settlementId: credit.settlementId, accountId: credit.accountId, currency: credit.currency, netCents: credit.netCents, reason, reference, entryKey })
      return compensation
    }, true, admission)
  }

  /** Link an existing one-off expense to an existing single-installment obligation, without another expense or debit. */
  linkExpense(actor: Actor, input: { entryKey: string; expenseId: string; payableId: string; reference: string }, admission?: TreasuryWriteAdmission) {
    const entryKey = treasuryText(input.entryKey, 'Chave', 120)
    const expenseId = treasuryText(input.expenseId, 'Despesa', 120)
    const payableId = treasuryText(input.payableId, 'Obrigação', 120)
    const reference = treasuryText(input.reference, 'Comprovante')
    const requestHash = hash([expenseId, payableId, reference])
    return this.run(actor, async tx => {
      const saved = await tx.treasuryExpenseLink.findFirst({ where: { orgId: actor.orgId, entryKey } })
      if (saved) { replay(saved, requestHash); return saved }
      const locked = await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM "Expense" WHERE "id" = ${expenseId} AND "orgId" = ${actor.orgId} FOR UPDATE NOWAIT`
      if (!locked.length) throw new NotFoundException('Despesa não encontrada nesta organização.')
      const expense = await tx.expense.findFirstOrThrow({ where: { id: expenseId, orgId: actor.orgId } })
      const payable = await tx.treasuryPayable.findFirst({ where: { id: payableId, orgId: actor.orgId } })
      if (!payable) throw new NotFoundException('Obrigação não encontrada nesta organização.')
      if (!expense.isActive || expense.endedAt || expense.recurrence !== 'NONE' || expense.currency !== payable.currency || expense.amountCents !== payable.amountCents || payable.installmentCount !== 1) {
        throw new ConflictException('Despesa e obrigação não são compatíveis para vínculo individual.')
      }
      const previous = await tx.treasuryExpenseLink.findFirst({ where: { orgId: actor.orgId, OR: [{ expenseId }, { payableId }] } })
      if (previous) throw new ConflictException('Despesa ou obrigação já vinculada.')
      if (admission) await admission.assert(tx)
      const link = await tx.treasuryExpenseLink.create({ data: { orgId: actor.orgId, currency: payable.currency, expenseId, payableId, amountCents: payable.amountCents, entryKey, requestHash, actorUserId: actor.actorUserId, reference } })
      await this.audit(tx, actor, 'TREASURY_EXPENSE_LINKED', 'TreasuryExpenseLink', link.id, { expenseId, payableId, currency: link.currency, amountCents: link.amountCents, reference, entryKey })
      return link
    }, true, admission)
  }

  /** Read a bounded, internally consistent slice of the treasury. Never infer legacy balances. */
  overview(actor: Actor, pages: { accountPage: number; payablePage: number; movementPage: number }) {
    const size = 20
    for (const page of Object.values(pages)) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Página inválida.')
    }
    return this.run(actor, async tx => {
      const where = { orgId: actor.orgId }
      const [accountTotal, payableTotal, movementTotal] = await Promise.all([
        tx.treasuryAccount.count({ where }),
        tx.treasuryPayable.count({ where }),
        tx.treasuryMovement.count({ where }),
      ])
      const accounts = await tx.$queryRaw<Array<{id:string; name:string; currency:string; openingBalanceCents:number; balance:bigint; createdAt:Date}>>`
        SELECT a."id", a."name", a."currency", a."openingBalanceCents", a."createdAt",
          (a."openingBalanceCents"::bigint
            + COALESCE((SELECT SUM(m."amountCents"::bigint) FROM "TreasuryMovement" m
              WHERE m."orgId" = a."orgId" AND m."currency" = a."currency" AND m."toAccountId" = a."id" AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m."id" AND r."orgId" = m."orgId" AND r."currency" = m."currency")),0)
            - COALESCE((SELECT SUM(m."amountCents"::bigint) FROM "TreasuryMovement" m
              WHERE m."orgId" = a."orgId" AND m."currency" = a."currency" AND m."fromAccountId" = a."id" AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m."id" AND r."orgId" = m."orgId" AND r."currency" = m."currency")),0)
            + COALESCE((SELECT SUM(c."netCents"::bigint) FROM "TreasuryReceiptCredit" c
              WHERE c."orgId" = a."orgId" AND c."currency" = a."currency" AND c."accountId" = a."id"
                AND NOT EXISTS (SELECT 1 FROM "TreasuryReceiptCompensation" r WHERE r."creditId" = c."id" AND r."orgId" = c."orgId" AND r."currency" = c."currency")),0))::bigint AS balance
        FROM "TreasuryAccount" a WHERE a."orgId" = ${actor.orgId}
        ORDER BY a."createdAt" DESC, a."id" DESC LIMIT ${size} OFFSET ${(pages.accountPage - 1) * size}
      `
      const payables = await tx.$queryRaw<Array<{id:string; title:string; currency:string; amountCents:number; dueDate:Date; installmentNumber:number; installmentCount:number; balance:bigint}>>`
        SELECT p."id", p."title", p."currency", p."amountCents", p."dueDate", p."installmentNumber", p."installmentCount",
          (p."amountCents"::bigint - COALESCE((SELECT SUM(m."amountCents"::bigint) FROM "TreasuryMovement" m
            WHERE m."orgId" = p."orgId" AND m."currency" = p."currency" AND m."payableId" = p."id" AND m."kind" = 'PAYABLE_PAYMENT' AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m."id" AND r."orgId" = m."orgId" AND r."currency" = m."currency")),0))::bigint AS balance
        FROM "TreasuryPayable" p WHERE p."orgId" = ${actor.orgId}
        ORDER BY p."dueDate" ASC, p."id" ASC LIMIT ${size} OFFSET ${(pages.payablePage - 1) * size}
      `
      const movements = await tx.treasuryMovement.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (pages.movementPage - 1) * size, take: size,
        select: { id: true, kind: true, currency: true, amountCents: true, reference: true, createdAt: true,
          fromAccount: { select: { id: true, name: true } }, toAccount: { select: { id: true, name: true } },
          payable: { select: { id: true, title: true, installmentNumber: true, installmentCount: true } },
          reversal: { select: { id: true, reason: true, reference: true, createdAt: true } } },
      })
      const checked = (balance: bigint) => {
        const cents = Number(balance)
        if (!Number.isSafeInteger(cents) || cents < 0) throw new ConflictException('Saldo da tesouraria exige conferência.')
        return cents
      }
      const page = <T>(items: T[], current: number, total: number) => ({ items, page: current, limit: size, total, pages: Math.ceil(total / size) })
      return {
        accounts: page(accounts.map(({ balance, createdAt, ...row }) => ({ ...row, balanceCents: checked(balance), createdAt: createdAt.toISOString() })), pages.accountPage, accountTotal),
        payables: page(payables.map(({ balance, dueDate, ...row }) => ({ ...row, balanceCents: checked(balance), dueDate: dueDate.toISOString().slice(0, 10) })), pages.payablePage, payableTotal),
        movements: page(movements.map(({ createdAt, reversal, ...row }) => ({ ...row, createdAt: createdAt.toISOString(), ...(reversal ? { reversal: { ...reversal, createdAt: reversal.createdAt.toISOString() } } : {}) })), pages.movementPage, movementTotal),
      }
    })
  }

  /** Source review is independent of the treasury overview and never posts money. */
  sourceReview(actor: Actor, pages: { receiptPage: number; expensePage: number }) {
    const size = 20
    for (const page of Object.values(pages)) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Página inválida.')
    }
    return this.run(actor, async tx => {
      const where = { orgId: actor.orgId }
      const [receiptTotal, expenseTotal, receipts, expenses] = await Promise.all([
        tx.financialReceiptEntry.count({ where }),
        tx.expense.count({ where }),
        tx.financialReceiptEntry.findMany({
          where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: (pages.receiptPage - 1) * size, take: size,
          select: {
            id: true, origin: true, kind: true, method: true, amountCents: true, currency: true, occurredAt: true,
            chargeId: true, salesOrderId: true,
            settlements: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { id: true, status: true, grossCents: true, feeCents: true, netCents: true, settledAt: true } },
            treasuryCredit: { select: { id: true, netCents: true, reference: true, createdAt: true, account: { select: { id: true, name: true } }, settlement: { select: { id: true, status: true } }, compensation: { select: { id: true, reason: true, reference: true, createdAt: true } } } },
          },
        }),
        tx.expense.findMany({
          where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: (pages.expensePage - 1) * size, take: size,
          select: { id: true, title: true, amountCents: true, currency: true, occurredAt: true, recurrence: true, isActive: true, endedAt: true,
            treasuryLink: { select: { id: true, currency: true, amountCents: true, reference: true, payable: { select: { id: true, title: true } } } } },
        }),
      ])
      // Related refunds/reversals are warnings, never treated as proof of a bank debit.
      const chargeIds = [...new Set(receipts.flatMap(r => r.chargeId ? [r.chargeId] : []))]
      const orderIds = [...new Set(receipts.flatMap(r => r.salesOrderId ? [r.salesOrderId] : []))]
      const adjustments = await tx.financialReceiptEntry.findMany({
        where: { ...where, kind: { in: ['REFUND','REFUND_REVERSAL'] }, OR: [{ chargeId: { in: chargeIds } }, { salesOrderId: { in: orderIds } }] },
        distinct: ['chargeId','salesOrderId'], select: { chargeId: true, salesOrderId: true },
      })
      const adjustedCharges = new Set(adjustments.flatMap(r=>r.chargeId?[r.chargeId]:[]))
      const adjustedOrders = new Set(adjustments.flatMap(r=>r.salesOrderId?[r.salesOrderId]:[]))
      const page = <T>(items:T[], current:number, total:number) => ({items,page:current,limit:size,total,pages:Math.ceil(total/size)})
      return {
        receipts: page(receipts.map(({ settlements, treasuryCredit, occurredAt, ...row }) => ({
          ...row, occurredAt: occurredAt.toISOString(),
          relatedAdjustments: Boolean((row.chargeId && adjustedCharges.has(row.chargeId)) || (row.salesOrderId && adjustedOrders.has(row.salesOrderId))),
          settlement: settlements[0] ? { ...settlements[0], settledAt: settlements[0].settledAt.toISOString() } : null,
          credit: treasuryCredit ? { ...treasuryCredit, createdAt: treasuryCredit.createdAt.toISOString(), compensation: treasuryCredit.compensation ? { ...treasuryCredit.compensation, createdAt: treasuryCredit.compensation.createdAt.toISOString() } : null } : null,
        })), pages.receiptPage, receiptTotal),
        expenses: page(expenses.map(({ treasuryLink, occurredAt, endedAt, ...row }) => ({
          ...row, occurredAt: occurredAt.toISOString(),
          link: treasuryLink,
          linkNeedsReview: Boolean(treasuryLink && (!row.isActive || endedAt || row.recurrence !== 'NONE' || row.currency !== treasuryLink.currency || row.amountCents !== treasuryLink.amountCents)),
        })), pages.expensePage, expenseTotal),
      }
    })
  }

  /**
   * Registered treasury cash flow, not a bank statement or accounting result.
   * Originals and compensations are dated independently. Internal transfers cancel
   * at consolidated scope. Opening balances are not revenue or operating inflow.
   */
  cashFlow(actor: Actor, input: { currency?: string; accountId?: string; historyDays: number; forecastDays: number }) {
    if (![30,90,180].includes(input.historyDays) || ![30,60,90].includes(input.forecastDays)) throw new BadRequestException('Período inválido.')
    if (input.currency !== undefined) treasuryCurrency(input.currency)
    if (input.accountId !== undefined) treasuryText(input.accountId, 'Conta', 120)
    return this.run(actor, async tx => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: actor.orgId }, select: { currency: true, timezone: true } })
      const currency = treasuryCurrency(input.currency ?? org.currency)
      const accountId = input.accountId ?? null
      if (accountId) await this.account(tx, actor.orgId, accountId, currency)
      const now = new Date()
      let today: string
      try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: org.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
        today = ['year','month','day'].map(type => parts.find(p => p.type === type)?.value).join('-')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('invalid date')
      } catch { throw new ConflictException('Fuso da organização exige conferência.') }
      const shift = (day: string, offset: number) => {
        const date = new Date(day + 'T00:00:00.000Z')
        date.setUTCDate(date.getUTCDate() + offset)
        return date.toISOString().slice(0,10)
      }
      const start = shift(today, 1-input.historyDays)
      const horizon = shift(today, input.forecastDays)
      const accountWhere = { orgId: actor.orgId, currency, ...(accountId ? { id: accountId } : {}) }
      const [opening, accountOptions, availableCurrencies, rows] = await Promise.all([
        tx.$queryRaw<Array<{ opening: bigint; count: bigint }>>`
          SELECT COALESCE(SUM("openingBalanceCents"::bigint),0)::bigint AS opening, COUNT(*)::bigint AS count
          FROM "TreasuryAccount" WHERE "orgId" = ${actor.orgId} AND "currency" = ${currency}
            AND (${accountId}::text IS NULL OR "id" = ${accountId})
            AND "createdAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')
        `,
        tx.treasuryAccount.findMany({ where: { orgId: actor.orgId, currency }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 101, select: { id: true, name: true } }),
        tx.$queryRaw<Array<{currency:string}>>`
          SELECT DISTINCT currency FROM (
            SELECT currency FROM "TreasuryAccount" WHERE "orgId" = ${actor.orgId}
            UNION SELECT currency FROM "TreasuryPayable" WHERE "orgId" = ${actor.orgId}
          ) currencies ORDER BY currency
        `,
        tx.$queryRaw<Array<{day:string; incoming:bigint; outgoing:bigint}>>`
          WITH movement AS (
            SELECT m.* FROM "TreasuryMovement" m WHERE m."orgId" = ${actor.orgId} AND m."currency" = ${currency}
          ), credit AS (
            SELECT c.* FROM "TreasuryReceiptCredit" c WHERE c."orgId" = ${actor.orgId} AND c."currency" = ${currency}
          ), events AS (
            SELECT m."createdAt" AS occurred, m."fromAccountId" AS account, -m."amountCents"::bigint AS delta, m."kind" = 'TRANSFER' AS internal FROM movement m
            UNION ALL SELECT m."createdAt", m."toAccountId", m."amountCents"::bigint, true FROM movement m WHERE m."kind" = 'TRANSFER'
            UNION ALL SELECT r."createdAt", m."fromAccountId", m."amountCents"::bigint, m."kind" = 'TRANSFER'
              FROM movement m JOIN "TreasuryReversal" r ON r."movementId" = m.id AND r."orgId" = m."orgId" AND r.currency = m.currency
            UNION ALL SELECT r."createdAt", m."toAccountId", -m."amountCents"::bigint, true
              FROM movement m JOIN "TreasuryReversal" r ON r."movementId" = m.id AND r."orgId" = m."orgId" AND r.currency = m.currency WHERE m."kind" = 'TRANSFER'
            UNION ALL SELECT c."createdAt", c."accountId", c."netCents"::bigint, false FROM credit c
            UNION ALL SELECT r."createdAt", c."accountId", -c."netCents"::bigint, false
              FROM credit c JOIN "TreasuryReceiptCompensation" r ON r."creditId" = c.id AND r."orgId" = c."orgId" AND r.currency = c.currency
          ), scoped AS (
            SELECT to_char((occurred AT TIME ZONE 'UTC') AT TIME ZONE ${org.timezone}, 'YYYY-MM-DD') AS day, delta
            FROM events WHERE occurred <= (${now}::timestamptz AT TIME ZONE 'UTC')
              AND ((${accountId}::text IS NULL AND NOT internal) OR account = ${accountId})
          )
          SELECT CASE WHEN day < ${start} THEN '' ELSE day END AS day,
            COALESCE(SUM(GREATEST(delta,0)),0)::bigint AS incoming,
            COALESCE(SUM(GREATEST(-delta,0)),0)::bigint AS outgoing
          FROM scoped GROUP BY 1 ORDER BY 1
        `,
      ])
      const safe = (value: bigint) => {
        const result = Number(value)
        if (!Number.isSafeInteger(result)) throw new ConflictException('Valor da tesouraria excede o limite de conferência.')
        return result
      }
      const accountCount = safe(opening[0].count)
      const openingCents = safe(opening[0].opening)
      const current = opening[0].opening + rows.reduce((sum,row)=>sum+row.incoming-row.outgoing,0n)
      if (current < 0n) throw new ConflictException('Saldo da tesouraria exige conferência.')
      const realized = rows.filter(row=>row.day !== '').map(row=>({day:row.day,incomingCents:safe(row.incoming),outgoingCents:safe(row.outgoing)}))
      const incomingCents = safe(rows.filter(row=>row.day !== '').reduce((sum,row)=>sum+row.incoming,0n))
      const outgoingCents = safe(rows.filter(row=>row.day !== '').reduce((sum,row)=>sum+row.outgoing,0n))
      // Payables have no allocated account before a payment. Never subtract every
      // obligation from an individual account or silently assume receipt collection.
      const due = accountId ? [] : await tx.$queryRaw<Array<{day:string; amount:bigint; invalid:boolean}>>`
        WITH remaining AS (
          SELECT p."dueDate", p."amountCents"::bigint - COALESCE((
            SELECT SUM(m."amountCents"::bigint) FROM "TreasuryMovement" m
            WHERE m."orgId" = p."orgId" AND m.currency = p.currency AND m."payableId" = p.id AND m.kind = 'PAYABLE_PAYMENT'
              AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m.id AND r."orgId" = m."orgId" AND r.currency = m.currency)
          ),0) AS balance FROM "TreasuryPayable" p
          WHERE p."orgId" = ${actor.orgId} AND p.currency = ${currency} AND p."dueDate" <= ${horizon}::date
        )
        SELECT CASE WHEN "dueDate" < ${today}::date THEN '' ELSE to_char("dueDate",'YYYY-MM-DD') END AS day,
          COALESCE(SUM(GREATEST(balance,0)),0)::bigint AS amount, BOOL_OR(balance < 0) AS invalid
        FROM remaining GROUP BY 1 ORDER BY 1
      `
      if (due.some(row=>row.invalid)) throw new ConflictException('Saldo das obrigações exige conferência.')
      const overdue = due.find(row=>row.day === '')?.amount ?? 0n
      const future = due.filter(row=>row.day !== '' && row.amount > 0n).map(row=>({day:row.day,amountCents:safe(row.amount)}))
      const dueTotal = due.reduce((sum,row)=>sum+row.amount,0n)
      const selected = accountId && !accountOptions.some(a=>a.id===accountId)
        ? await tx.treasuryAccount.findFirst({where:accountWhere,select:{id:true,name:true}}) : null
      return {
        currency, timezone:org.timezone, today, start, horizon, accountId, accountCount, openingCents,
        balanceCents: accountCount ? safe(current) : null,
        incomingCents, outgoingCents, realized,
        accountOptions: [...accountOptions.slice(0,100), ...(selected ? [selected] : [])],
        accountOptionsLimited: accountOptions.length>100,
        currencies: [...new Set([currency,org.currency,...availableCurrencies.map(r=>r.currency)])],
        projection: accountId ? null : {
          overdueCents:safe(overdue), dueCents:safe(dueTotal-overdue), future,
          projectedBalanceCents:accountCount ? safe(current-dueTotal) : null,
          incomingAssumedCents:0 as const,
        },
      }
    })
  }

  getAccountBalance(actor: Actor, id: string, currency: string) {
    treasuryCurrency(currency)
    return this.run(actor, async tx => this.accountBalance(tx, await this.account(tx, actor.orgId, id, currency)))
  }

  getPayableBalance(actor: Actor, id: string, currency: string) {
    treasuryCurrency(currency)
    return this.run(actor, async tx => {
      const payable = await tx.treasuryPayable.findFirst({ where: { id, orgId: actor.orgId, currency } })
      if (!payable) throw new NotFoundException('Obrigação não encontrada nesta organização e moeda.')
      return this.payableBalance(tx, payable)
    })
  }
}
