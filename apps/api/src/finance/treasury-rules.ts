import { BadRequestException } from '@nestjs/common'

const MAX_CENTS = 2147483647

export function treasuryCents(value: number, allowZero = false): number {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_CENTS) {
    throw new BadRequestException('Valor inválido em centavos.')
  }
  return value
}

export function treasuryCurrency(value: string): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new BadRequestException('Informe a moeda registrada (ISO de três letras).')
  return value
}

export function treasuryText(value: string, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new BadRequestException(label + ' inválido.')
  return value.trim()
}

/** Dates are civil due dates, not timestamps in the user's browser timezone. */
export function treasuryInstallments(total: number, dates: readonly string[]) {
  treasuryCents(total)
  if (!Array.isArray(dates) || dates.length < 1 || dates.length > 60 || total < dates.length) {
    throw new BadRequestException('Quantidade de parcelas inválida.')
  }
  const dueDates = dates.map(date => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('Vencimento inválido.')
    const parsed = new Date(date + 'T00:00:00.000Z')
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date < '2000-01-01') {
      throw new BadRequestException('Vencimento inválido.')
    }
    return parsed
  })
  if (dueDates.some((d, i) => i > 0 && d <= dueDates[i - 1])) throw new BadRequestException('Vencimentos devem estar em ordem crescente.')
  const base = Math.floor(total / dates.length)
  const remainder = total % dates.length
  return dueDates.map((dueDate, i) => ({
    dueDate, amountCents: base + (i < remainder ? 1 : 0), installmentNumber: i + 1, installmentCount: dates.length,
  }))
}
