import { Prisma } from '@prisma/client'

/**
 * §35 — uma despesa recorrente conta num mês quando começou antes do fim do mês e estava ativa nele: ainda ativa, ou
 * encerrada (`endedAt`) a partir do início do mês. Encerrar/arquivar nunca tira a despesa dos meses anteriores. Despesas
 * arquivadas antes da §35 (inativas sem `endedAt`) seguem fora de todos os meses, como antes, até decisão do proprietário.
 * Regra única do resultado mensal (`ExpensesService`) e da saúde financeira (`CommerceService.health`).
 */
export const recurringExpenseInMonth = (range: { start: Date; end: Date }): Prisma.ExpenseWhereInput => ({
  recurrence: 'MONTHLY',
  occurredAt: { lt: range.end },
  OR: [{ isActive: true }, { endedAt: { gte: range.start } }],
})

/** Moeda de uma despesa para o resultado: sem moeda definida = moeda da empresa (comportamento anterior). */
export const expenseCurrency = (currency: string | null | undefined, orgCurrency: string) =>
  currency ? currency.trim().toUpperCase() : orgCurrency
