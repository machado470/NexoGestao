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
    const amount = Number(row.balance)
    if (!Number.isSafeInteger(amount) || amount < 0) throw new ConflictException('Saldo da conta exige conferência.')
    return amount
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
              WHERE m."orgId" = a."orgId" AND m."currency" = a."currency" AND m."fromAccountId" = a."id" AND NOT EXISTS (SELECT 1 FROM "TreasuryReversal" r WHERE r."movementId" = m."id" AND r."orgId" = m."orgId" AND r."currency" = m."currency")),0))::bigint AS balance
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
