import { FEES_BASIS, settlementFeesInCurrency } from '../common/finance/settlement-fees'
import { posReceiptTotals } from '../common/finance/pos-receipts'
import { organizationCurrency, receiptsAuthority } from '../common/finance/receipts-authority'
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common'
import { ExpenseRecurrence, ExpenseType } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import {
  CreateExpenseDto,
  ExpenseCategory,
  ExpenseRecurrenceDto,
  ExpenseTypeDto,
} from './dto/create-expense.dto'
import { ExpensesQueryDto } from './dto/expenses-query.dto'
import { TimelineService } from '../timeline/timeline.service'
import { zonedMonthBounds } from '../common/zoned-month'
import { expenseCurrency, recurringExpenseInMonth } from './expense-period'

const VALID_CATEGORIES = Object.values(ExpenseCategory)

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timeline: TimelineService,
  ) {}

  async list(orgId: string, query: ExpensesQueryDto) {
    const page = Number(query.page ?? 1)
    const limit = Math.min(Number(query.limit ?? 20), 100)
    const skip = (page - 1) * limit

    const where: any = { orgId }

    if (query.category) where.category = query.category
    if (query.type) where.type = query.type
    if (query.recurrence) where.recurrence = query.recurrence

    if (query.from || query.to) {
      where.occurredAt = {}
      if (query.from) where.occurredAt.gte = new Date(query.from)
      if (query.to) where.occurredAt.lte = new Date(query.to)
    }

    const [items, total] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.expense.count({ where }),
    ])

    return {
      data: items,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    }
  }

  private async monthlyRange(orgId: string, month?: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId }, select: { timezone: true },
    })
    try {
      return zonedMonthBounds(organization?.timezone as string, month)
    } catch {
      throw new BadRequestException('Mês ou fuso da organização inválido. Use YYYY-MM e um fuso IANA válido.')
    }
  }

  async summary(orgId: string, month?: string) {
    return this.summarizeRange(orgId, await this.monthlyRange(orgId, month))
  }

  private async summarizeRange(orgId: string, range: ReturnType<typeof zonedMonthBounds>) {
    const { start, end } = range

    const monthlyOneOff = {
      orgId,
      recurrence: ExpenseRecurrence.NONE,
      occurredAt: { gte: start, lt: end },
    }
    const recurringActive = { orgId, ...recurringExpenseInMonth(range) }

    const [oneOffRows, recurringRows, orgCurrency] = await Promise.all([
      this.prisma.expense.findMany({ where: monthlyOneOff }),
      this.prisma.expense.findMany({ where: recurringActive }),
      organizationCurrency(this.prisma, orgId),
    ])

    const byCategory: Record<string, number> = {}
    let total = 0
    let fixedTotal = 0
    let variableTotal = 0
    // §35 (R2): despesas classificadas em outra moeda ficam à parte, nunca somadas ao resultado (sem conversão).
    const others = new Map<string, { currency: string; totalExpenses: number; count: number }>()

    for (const row of [...oneOffRows, ...recurringRows]) {
      const cur = expenseCurrency(row.currency, orgCurrency)
      if (cur !== orgCurrency) {
        const o = others.get(cur) ?? { currency: cur, totalExpenses: 0, count: 0 }
        o.totalExpenses += row.amountCents; o.count += 1
        others.set(cur, o)
        continue
      }
      total += row.amountCents
      byCategory[row.category] = (byCategory[row.category] ?? 0) + row.amountCents
      if (row.type === ExpenseType.FIXED) fixedTotal += row.amountCents
      else variableTotal += row.amountCents
    }


    return {
      month: range.month,
      totalExpenses: total,
      totalFixedExpenses: fixedTotal,
      totalVariableExpenses: variableTotal,
      count: oneOffRows.length + recurringRows.length,
      recurringAppliedCount: recurringRows.length,
      byCategory,
      currency: orgCurrency,
      otherCurrencies: [...others.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    }
  }

  async getMonthlyFinancialResult(orgId: string, month?: string) {
    const range = await this.monthlyRange(orgId, month)
    const { start, end } = range
    const expenses = await this.summarizeRange(orgId, range)

    // §30 (R2): open/at-risk charges only in the organization's currency (no conversion exists).
    const currency = await organizationCurrency(this.prisma, orgId)
    const inCurrency = { currency: { equals: currency, mode: 'insensitive' as const } }
    const riskAgg = await this.prisma.charge.aggregate({
      where: { orgId, status: 'OVERDUE', ...inCurrency },
      _sum: { amountCents: true },
    })

    const openAgg = await this.prisma.charge.aggregate({
      where: { orgId, status: { in: ['PENDING', 'OVERDUE'] }, ...inCurrency },
      _sum: { amountCents: true },
    })

    // ADR 0005 / §30 (R5): received and refunded of the month from the organization's financial authority (documents,
    // or the ledger once an ADMIN switched after a clean reconciliation), in its currency, read in parallel.
    const authority = await receiptsAuthority(this.prisma, orgId, { period: { gte: start, lt: end } })
    const source = authority.source
    const chargeRevenue = authority.byOrigin.CHARGES.receivedCents
    const chargeRefunded = authority.byOrigin.CHARGES.refundedCents
    // ADR 0005 phase 1: pending non-cash POS refunds are reported but only deducted once confirmed.
    const legacyPos = await posReceiptTotals(this.prisma, orgId, { gte: start, lt: end })
    const pos = { ...legacyPos, ...authority.byOrigin.POS }
    const revenue = chargeRevenue + pos.receivedCents
    const refunded = chargeRefunded + pos.refundedCents
    const netRevenue = revenue - refunded
    const net = netRevenue - expenses.totalExpenses
    const committedPercentage = netRevenue > 0 ? (expenses.totalExpenses / netRevenue) * 100 : 0
    // ADR 0006 opção B (aprovada na §34): taxas de recebimento pela data da liquidação, anulação como lançamento inverso
    // no mês da anulação — o mesmo cálculo do resumo do razão. Só a moeda da empresa entra no resultado; as demais ficam
    // à parte. `netMonthlyResult` (antes de taxas) é preservado; o indicador principal passa a ser o depois de taxas.
    const fees = await settlementFeesInCurrency(this.prisma, orgId, authority.currency, { gte: start, lt: end })

    return {
      month: expenses.month,
      totalRevenueMonth: revenue,
      refundedAmountMonth: refunded,
      netRevenueMonth: netRevenue,
      totalExpensesMonth: expenses.totalExpenses,
      totalFixedExpensesMonth: expenses.totalFixedExpenses,
      totalVariableExpensesMonth: expenses.totalVariableExpenses,
      netMonthlyResult: net,
      feesMonth: fees.feesCents,
      feesBreakdown: { settlementFeesCents: fees.settlementFeesCents, voidedFeesCents: fees.voidedFeesCents },
      feesByOrigin: fees.byOrigin,
      feesOtherCurrencies: fees.otherCurrencies,
      feesBasis: FEES_BASIS,
      netMonthlyResultAfterFees: net - fees.feesCents,
      committedPercentage,
      expensesByCategory: expenses.byCategory,
      expensesOtherCurrencies: expenses.otherCurrencies,
      valueInRisk: riskAgg._sum.amountCents ?? 0,
      valueOpen: openAgg._sum.amountCents ?? 0,
      kpiSource: source,
      currency: authority.currency,
      otherCurrencies: authority.otherCurrencies,
      reconciled: authority.reconciled,
      revenueByOrigin: {
        charges: { receivedCents: chargeRevenue, refundedCents: chargeRefunded, netCents: chargeRevenue - chargeRefunded },
        pos: { receivedCents: pos.receivedCents, refundedCents: pos.refundedCents, netCents: pos.netCents, pendingRefundCents: pos.pendingRefundCents, pendingRefundCount: pos.pendingRefundCount },
      },
    }
  }

  async create(orgId: string, userId: string | null, dto: CreateExpenseDto) {
    if (!Number.isInteger(dto.amountCents) || dto.amountCents < 1 || dto.amountCents > 2_147_483_647) throw new BadRequestException('O valor da despesa deve ser inteiro entre 1 e 2147483647 centavos')
    if (!VALID_CATEGORIES.includes(dto.category)) throw new BadRequestException(`Categoria inválida: ${dto.category}`)

    const created = await this.prisma.expense.create({
      data: {
        orgId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        amountCents: dto.amountCents,
        category: dto.category,
        type: dto.type,
        recurrence: dto.recurrence ?? ExpenseRecurrenceDto.NONE,
        occurredAt: new Date(dto.occurredAt),
        dueDay: dto.dueDay,
        isActive: dto.isActive ?? true,
        notes: dto.notes,
        createdByUserId: userId,
      },
    })

    await this.timeline.log({
      orgId,
      action: 'EXPENSE_CREATED',
      description: `Despesa criada: ${created.title}`,
      metadata: {
        actorUserId: userId,
        expenseId: created.id,
        category: created.category,
        type: created.type,
        recurrence: created.recurrence,
        amountCents: created.amountCents,
      },
    })

    return created
  }

  async update(orgId: string, id: string, userId: string | null, dto: Partial<CreateExpenseDto>) {
    const expense = await this.prisma.expense.findFirst({ where: { id, orgId } })
    if (!expense) throw new NotFoundException('Despesa não encontrada')

    if (dto.amountCents !== undefined && (!Number.isInteger(dto.amountCents) || dto.amountCents < 1 || dto.amountCents > 2_147_483_647)) {
      throw new BadRequestException('O valor da despesa deve ser inteiro entre 1 e 2147483647 centavos')
    }
    if (dto.category && !VALID_CATEGORIES.includes(dto.category)) {
      throw new BadRequestException(`Categoria inválida: ${dto.category}`)
    }

    // §35: reativar uma recorrente encerrada reabriria os meses do intervalo (mudaria meses passados).
    if (dto.isActive === true && expense.endedAt) {
      throw new ConflictException('Esta despesa recorrente foi encerrada. Cadastre uma nova despesa recorrente a partir do mês desejado para não alterar os meses anteriores.')
    }
    // Encerramento: a data é gravada uma única vez (condicional no banco, seguro sob concorrência); os meses até o do
    // encerramento continuam a contar a despesa.
    if (expense.recurrence === ExpenseRecurrence.MONTHLY && dto.isActive === false) {
      await this.prisma.expense.updateMany({ where: { id, orgId, endedAt: null, isActive: true }, data: { endedAt: new Date() } })
    }
    const updated = await this.prisma.expense.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        description: dto.description?.trim(),
        amountCents: dto.amountCents,
        category: dto.category,
        type: dto.type,
        recurrence: dto.recurrence,
        occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : undefined,
        dueDay: dto.dueDay,
        isActive: dto.isActive,
        notes: dto.notes,
      },
    })

    await this.timeline.log({
      orgId,
      action: 'EXPENSE_UPDATED',
      description: `Despesa atualizada: ${updated.title}`,
      metadata: { actorUserId: userId, expenseId: updated.id },
    })

    return updated
  }

  async delete(orgId: string, id: string, userId: string | null) {
    const expense = await this.prisma.expense.findFirst({ where: { id, orgId } })
    if (!expense) throw new NotFoundException('Despesa não encontrada')

    if (expense.recurrence === ExpenseRecurrence.MONTHLY) {
      // §35: arquivar encerra a recorrência sem apagá-la dos meses anteriores; idempotente (a data é gravada uma vez).
      await this.prisma.expense.updateMany({ where: { id, orgId, endedAt: null, isActive: true }, data: { isActive: false, endedAt: new Date() } })
      await this.timeline.log({
        orgId,
        action: 'EXPENSE_ARCHIVED',
        description: `Despesa recorrente arquivada: ${expense.title}`,
        metadata: { actorUserId: userId, expenseId: id },
      })
      return { ok: true }
    }

    await this.prisma.expense.delete({ where: { id } })
    await this.timeline.log({
      orgId,
      action: 'EXPENSE_ARCHIVED',
      description: `Despesa removida: ${expense.title}`,
      metadata: { actorUserId: userId, expenseId: id },
    })

    return { ok: true }
  }
}
