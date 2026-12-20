import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { monthIn, safeTimeZone } from '../common/finance/receipt-ledger'

/**
 * §37 — preparação técnica das decisões 1–5 da ADR 0007, que **continua proposta**. Este módulo só tem regras puras e
 * leituras: nenhuma rota de resultado mensal, razão, conciliação, CSV, painel ou Financeiro o chama, e nada aqui grava no
 * banco. Ele existe para medir, em ambiente descartável e nos bancos de teste, o efeito de cada opção antes da decisão, e
 * para fixar o contrato que a implementação deverá seguir depois da aprovação (cada regra ativada exigirá migração,
 * gravação própria e nova fotografia de homologação).
 */
export const ADR0007_RULES_ACTIVE = false as const

// ───────────────────────────── 1. Chargeback — opção C (perda no mês da perda, reversão auditável) ─────────────────────

export type DisputeTransition = { at: Date; status: string; eventId?: string }
export type ChargebackEntry = {
  kind: 'LOSS' | 'LOSS_REVERSAL'
  disputeId: string
  at: string
  month: string
  /** Signed effect on the monthly result: LOSS negative, LOSS_REVERSAL positive (as ADR 0006 B voided fees). */
  amountCents: number
  currency: string
}

/**
 * Entries option C would write for one dispute, from its audited state history: a loss (`lost`) books −amount in the
 * month of the loss; a later win (`won`, e.g. after pre-arbitration) books the inverse entry in the month of the win.
 * Months before the loss never change. Repeated or out-of-order deliveries cannot double an entry (one booked loss at a
 * time). The dispute fee is a separate owner decision (1b) and is only added when `feeCents` is given.
 */
export function chargebackEntries(
  dispute: { id: string; amountCents: number; currency: string },
  transitions: DisputeTransition[],
  timeZone: string,
  feeCents = 0,
): ChargebackEntry[] {
  const tz = safeTimeZone(timeZone)
  const ordered = [...transitions].sort((a, b) => a.at.getTime() - b.at.getTime() || String(a.eventId ?? '').localeCompare(String(b.eventId ?? '')))
  const out: ChargebackEntry[] = []
  let booked = false
  const lossCents = dispute.amountCents + Math.max(0, feeCents)
  for (const t of ordered) {
    if (t.status === 'lost' && !booked) {
      out.push({ kind: 'LOSS', disputeId: dispute.id, at: t.at.toISOString(), month: monthIn(t.at, tz), amountCents: -lossCents, currency: dispute.currency })
      booked = true
    } else if (t.status === 'won' && booked) {
      // The fee is not refunded by the provider when a dispute is won after a loss: only the disputed amount returns.
      out.push({ kind: 'LOSS_REVERSAL', disputeId: dispute.id, at: t.at.toISOString(), month: monthIn(t.at, tz), amountCents: dispute.amountCents, currency: dispute.currency })
      booked = false
    }
  }
  return out
}

/** Audited state history of the organization's disputes (PAYMENT_DISPUTE_OPENED/UPDATED, §36) and the entries option C would book. */
export async function simulateChargebacks(prisma: Pick<PrismaService, 'paymentDispute' | 'auditEvent'>, orgId: string, timeZone: string, feeCents = 0) {
  const disputes = await prisma.paymentDispute.findMany({ where: { orgId }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }] })
  if (!disputes.length) return { entries: [] as ChargebackEntry[], byMonth: [] as Array<{ month: string; currency: string; amountCents: number }> }
  const audits = await prisma.auditEvent.findMany({
    where: { orgId, action: { in: ['PAYMENT_DISPUTE_OPENED', 'PAYMENT_DISPUTE_UPDATED'] } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true, metadata: true },
  })
  const history = new Map<string, DisputeTransition[]>()
  for (const a of audits) {
    const m = (a.metadata ?? {}) as Record<string, unknown>
    if (typeof m.disputeId !== 'string' || typeof m.status !== 'string') continue
    history.set(m.disputeId, [...(history.get(m.disputeId) ?? []), { at: a.createdAt, status: m.status, eventId: a.id }])
  }
  const entries = disputes.flatMap((d) => chargebackEntries(d, history.get(d.id) ?? [], timeZone, feeCents))
  const sums = new Map<string, number>()
  for (const e of entries) sums.set(`${e.month}|${e.currency}`, (sums.get(`${e.month}|${e.currency}`) ?? 0) + e.amountCents)
  return { entries, byMonth: [...sums].map(([k, amountCents]) => { const [month, currency] = k.split('|'); return { month, currency, amountCents } }).sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency)) }
}

// ───────────────────────────── 2. Fechamento — opção B (ajustes no primeiro mês aberto) ────────────────────────────────

export type MonthFigures = Record<string, number>
export type ClosingMonth = { month: string; closed: boolean; figures: MonthFigures; adjustments: Array<{ fromMonth: string; deltas: MonthFigures }> }

const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/**
 * What the monthly figures would show under option B: closed months (up to `closedThrough`) always report the figures
 * frozen at closing; every later change to a closed month is reported, identified by origin month, as an adjustment in
 * the first open month. Totals over the whole period are identical to the live figures (nothing is lost or duplicated).
 *
 * §38: `sourcesAtLastClose` holds the LIVE figures of every closed month as they were when the last month was closed —
 * the changes already absorbed by an earlier adjustment. Without it (a single closing) the baseline is the frozen figure.
 * Measuring deltas against the frozen figures after a second closing re-reported every absorbed change as a pair of
 * spurious adjustments in the next open month (net zero, wrong origin); `closeThrough` produces both records together.
 */
export function closingView(input: {
  months: string[]; closedThrough: string | null; frozen: Record<string, MonthFigures>; current: Record<string, MonthFigures>
  sourcesAtLastClose?: Record<string, MonthFigures>
}): { firstOpenMonth: string | null; months: ClosingMonth[] } {
  const { months, closedThrough, frozen, current, sourcesAtLastClose } = input
  if (!closedThrough) return { firstOpenMonth: months[0] ?? null, months: months.map((month) => ({ month, closed: false, figures: { ...current[month] }, adjustments: [] })) }
  const firstOpen = nextMonth(closedThrough)
  const adjustments: ClosingMonth['adjustments'] = []
  const out: ClosingMonth[] = months.map((month) => {
    if (month > closedThrough) return { month, closed: false, figures: { ...current[month] }, adjustments: [] }
    if (!frozen[month]) throw new Error(`Mês fechado sem fotografia: ${month}`)
    const baseline = sourcesAtLastClose?.[month] ?? frozen[month]
    const deltas: MonthFigures = {}
    for (const key of new Set([...Object.keys(baseline), ...Object.keys(current[month] ?? {})])) {
      const d = (current[month]?.[key] ?? 0) - (baseline[key] ?? 0)
      if (d !== 0) deltas[key] = d
    }
    if (Object.keys(deltas).length) adjustments.push({ fromMonth: month, deltas })
    return { month, closed: true, figures: { ...frozen[month] }, adjustments: [] }
  })
  const open = out.find((m) => m.month === firstOpen)
  if (open) {
    open.adjustments = adjustments
    for (const a of adjustments) for (const [k, d] of Object.entries(a.deltas)) open.figures[k] = (open.figures[k] ?? 0) + d
  }
  return { firstOpenMonth: firstOpen, months: out }
}

/**
 * Closing `month` (the first open month, in order): freezes what the view shows for it (live figures plus the absorbed
 * adjustments) and records the live figures of every closed month as the new baseline. Closing out of order or a month
 * already closed is refused; the same input always produces the same records (reprocessing is idempotent).
 */
export function closeThrough(input: {
  months: string[]; closedThrough: string | null; frozen: Record<string, MonthFigures>; current: Record<string, MonthFigures>
  sourcesAtLastClose?: Record<string, MonthFigures>; month: string
}): { closedThrough: string; frozen: Record<string, MonthFigures>; sourcesAtLastClose: Record<string, MonthFigures> } {
  const view = closingView(input)
  if (input.month !== view.firstOpenMonth) throw new Error(`Fechamento fora de ordem: o próximo mês a fechar é ${view.firstOpenMonth}`)
  const shown = view.months.find((m) => m.month === input.month)
  const frozen = { ...input.frozen, [input.month]: { ...(shown?.figures ?? {}) } }
  const sourcesAtLastClose = Object.fromEntries(input.months.filter((m) => m <= input.month).map((m) => [m, { ...(input.current[m] ?? {}) }]))
  return { closedThrough: input.month, frozen, sourcesAtLastClose }
}

// ───────────────────────────── 2b. Bloqueio de fuso depois do primeiro fechamento ───────────────────────────────────────

/** Contract for the settings write (not wired): once any month is closed, the timezone cannot change (it would move the limits of closed months). */
export function timezoneChangeDecision(input: { closedThrough: string | null; from: string; to: string }): { allowed: boolean; reason: string | null } {
  if (input.from === input.to) return { allowed: true, reason: null }
  if (input.closedThrough) return { allowed: false, reason: `Fuso horário bloqueado: há meses fechados (até ${input.closedThrough}). Reabrir exige decisão do proprietário.` }
  return { allowed: true, reason: null }
}

// ───────────────────────────── 4. Estorno integral anterior à liquidação ────────────────────────────────────────────────

/**
 * Proposed rule (decision 4): a receipt fully refunded by the provider before any settlement leaves the "awaiting
 * settlement" alert — the acquirer will never credit it. Partial refunds, settled receipts and POS (no provider refund) stay.
 */
export function fullRefundClosesPending(item: { refundedCents: number | null; amountCents: number; settled: boolean }) {
  return !item.settled && item.refundedCents !== null && item.refundedCents >= item.amountCents
}

/** Read-only: how many unsettled receipts (all ages) the rule would remove from the settlement alert, per currency. */
export async function simulateFullRefundRule(prisma: Pick<PrismaService, '$queryRaw'>, orgId: string) {
  const rows = await prisma.$queryRaw<Array<{ currency: string; total: bigint; closes: bigint; closesCents: bigint }>>(Prisma.sql`
    WITH unsettled AS (
      SELECT e.id, e.currency, e."amountCents",
        (SELECT COALESCE(SUM(r."amountCents"), 0) FROM "PaymentRefund" r
          WHERE e."sourceType" = 'CHARGE_PAYMENT' AND r."paymentId" = e."sourceId" AND r."orgId" = e."orgId" AND r."reversedAt" IS NULL)::bigint AS refunded
      FROM "FinancialReceiptEntry" e
      WHERE e."orgId" = ${orgId} AND e.kind = 'RECEIPT' AND e.method <> 'CASH'
        AND NOT EXISTS (SELECT 1 FROM "ReceiptSettlement" s WHERE s."entryId" = e.id AND s."orgId" = e."orgId" AND s.status = 'ACTIVE'))
    SELECT currency, COUNT(*) AS total, COUNT(*) FILTER (WHERE refunded >= "amountCents") AS closes,
      COALESCE(SUM("amountCents") FILTER (WHERE refunded >= "amountCents"), 0)::bigint AS "closesCents"
    FROM unsettled GROUP BY currency ORDER BY currency`)
  return rows.map((r) => ({ currency: r.currency, unsettled: Number(r.total), wouldClose: Number(r.closes), wouldCloseCents: Number(r.closesCents) }))
}
