import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'
import type { Period } from './receipt-ledger'

/**
 * ADR 0006 (opção B, aprovada pelo proprietário na §34) — taxas de recebimento pela data da liquidação, com anulação
 * como lançamento inverso no mês da anulação. Uma liquidação conta (+) no mês da sua data de liquidação, qualquer que
 * seja o estado atual, e a anulação conta (−) no mês em que foi feita: anular depois nunca muda um mês passado. Sem
 * período as duas parcelas se anulam e os totais são os das liquidações ATIVAS. Fonte única do resumo do razão
 * (`GET /finance/ledger/summary`) e do resultado mensal (`GET /expenses/monthly-result`).
 */
type Db = Pick<PrismaService, '$queryRaw'>
export const FEES_BASIS = 'SETTLEMENT_DATE_WITH_VOID_REVERSAL' as const
export type SettlementFeeRow = {
  origin: 'CHARGES' | 'POS'
  currency: string
  /** Taxas do mês: liquidadas no mês − anuladas no mês (pode ser negativa). */
  feesCents: number
  settlementFeesCents: number
  settlementsCount: number
  settledNetCents: number
  voidedFeesCents: number
  voidedNetCents: number
  voidedSettlementsCount: number
}

const safe = (value: bigint | number | null | undefined) => {
  const n = Number(value ?? 0)
  if (!Number.isSafeInteger(n)) throw new Error('Totais de taxas acima do limite seguro.')
  return n
}

export async function settlementFees(db: Db, orgId: string, period?: Period): Promise<SettlementFeeRow[]> {
  const p = (col: Prisma.Sql) => (period ? Prisma.sql`AND ${col} >= ${period.gte} AND ${col} < ${period.lt}` : Prisma.empty)
  const rows = await db.$queryRaw<Array<{ origin: 'CHARGES' | 'POS'; currency: string; fees: bigint; settled: bigint; count: bigint; voidedFees: bigint; voidedNet: bigint; voidedCount: bigint }>>(Prisma.sql`
    SELECT x.origin, x.currency,
           COALESCE(SUM(x.fee) FILTER (WHERE x.sign = 1), 0)::bigint AS fees,
           COALESCE(SUM(x.net) FILTER (WHERE x.sign = 1), 0)::bigint AS settled,
           COUNT(*) FILTER (WHERE x.sign = 1) AS count,
           COALESCE(SUM(x.fee) FILTER (WHERE x.sign = -1), 0)::bigint AS "voidedFees",
           COALESCE(SUM(x.net) FILTER (WHERE x.sign = -1), 0)::bigint AS "voidedNet",
           COUNT(*) FILTER (WHERE x.sign = -1) AS "voidedCount"
    FROM (
      SELECT e.origin::text AS origin, e.currency, s."feeCents" AS fee, s."netCents" AS net, 1 AS sign
      FROM "ReceiptSettlement" s JOIN "FinancialReceiptEntry" e ON e.id = s."entryId" AND e."orgId" = s."orgId"
      WHERE s."orgId" = ${orgId} ${p(Prisma.sql`s."settledAt"`)}
      UNION ALL
      SELECT e.origin::text, e.currency, s."feeCents", s."netCents", -1
      FROM "ReceiptSettlement" s JOIN "FinancialReceiptEntry" e ON e.id = s."entryId" AND e."orgId" = s."orgId"
      WHERE s."orgId" = ${orgId} AND s.status = 'VOIDED' ${p(Prisma.sql`s."voidedAt"`)}
    ) x GROUP BY 1, 2 ORDER BY 1, 2`)
  // Só linhas no formato esperado (mesma defesa de `receiptsAuthority` contra respostas inesperadas do banco).
  return (Array.isArray(rows) ? rows : []).filter((r) => (r?.origin === 'CHARGES' || r?.origin === 'POS') && typeof r.currency === 'string').map((r) => {
    const settlementFeesCents = safe(r.fees)
    const voidedFeesCents = safe(r.voidedFees)
    return {
      origin: r.origin, currency: r.currency,
      feesCents: settlementFeesCents - voidedFeesCents,
      settlementFeesCents, settlementsCount: safe(r.count), settledNetCents: safe(r.settled),
      voidedFeesCents, voidedNetCents: safe(r.voidedNet), voidedSettlementsCount: safe(r.voidedCount),
    }
  })
}

type OriginFees = { feesCents: number; settlementFeesCents: number; voidedFeesCents: number; settlementsCount: number; voidedSettlementsCount: number }
const zero = (): OriginFees => ({ feesCents: 0, settlementFeesCents: 0, voidedFeesCents: 0, settlementsCount: 0, voidedSettlementsCount: 0 })

/** Taxas do período na moeda da empresa, por origem, e as de outras moedas à parte (sem conversão, como o resultado). */
export async function settlementFeesInCurrency(db: Db, orgId: string, currency: string, period?: Period) {
  const rows = await settlementFees(db, orgId, period)
  const byOrigin = { charges: zero(), pos: zero() }
  const others = new Map<string, { currency: string; feesCents: number }>()
  for (const r of rows) {
    const cur = r.currency.trim().toUpperCase()
    if (cur === currency) {
      const t = byOrigin[r.origin === 'POS' ? 'pos' : 'charges']
      t.feesCents += r.feesCents; t.settlementFeesCents += r.settlementFeesCents; t.voidedFeesCents += r.voidedFeesCents
      t.settlementsCount += r.settlementsCount; t.voidedSettlementsCount += r.voidedSettlementsCount
    } else {
      const o = others.get(cur) ?? { currency: cur, feesCents: 0 }
      o.feesCents += r.feesCents
      others.set(cur, o)
    }
  }
  return {
    feesCents: byOrigin.charges.feesCents + byOrigin.pos.feesCents,
    settlementFeesCents: byOrigin.charges.settlementFeesCents + byOrigin.pos.settlementFeesCents,
    voidedFeesCents: byOrigin.charges.voidedFeesCents + byOrigin.pos.voidedFeesCents,
    byOrigin,
    otherCurrencies: [...others.values()].filter((o) => o.feesCents !== 0).sort((a, b) => a.currency.localeCompare(b.currency)),
  }
}
