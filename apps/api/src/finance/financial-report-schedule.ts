import {
  BadRequestException, Body, Controller, Get, Inject, Injectable, Logger, OnModuleInit, Optional, Post, Put, UnauthorizedException, UseGuards,
} from '@nestjs/common'
import { CommercialAsyncGate, admitOrProceed } from '../common/commercial/commercial-async-gate'
import { Cron } from '@nestjs/schedule'
import { Prisma, type OperationalOutboxEvent } from '@prisma/client'
import { randomUUID } from 'crypto'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { NotificationsService } from '../notifications/notifications.service'
import { OutboxHandlerRegistry } from '../outbox/outbox-handlers'
import { localParts, safeTimeZone, zonedAt, zonedMidnight } from '../common/finance/receipt-ledger'
import { receiptsAuthority } from '../common/finance/receipts-authority'
import { FinancialReportsService } from './financial-reports'
import { FinancialDiagnosticsService } from './financial-diagnostics'
import { FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT } from './financial-report-events'

export { FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT }

/**
 * §32 (AUD-24) — scheduled financial reports and alerts, delivered through the existing Outbox and the internal
 * notifications (no external webhook, no e-mail provider):
 *
 * 1. A scheduler (every 10 min) finds, per organization, the latest due slot in the organization's timezone and
 *    enqueues ONE Outbox event per period (`financial-report:<periodKey>`, unique per organization → instances racing
 *    or repeated ticks never duplicate it). Slots due before the schedule was (re)activated are never sent.
 * 2. The Outbox worker hands the event to the internal handler (never to tenant webhooks). The handler freezes the
 *    report content once per period (`FinancialReportRun`, unique) — retries and concurrent workers deliver exactly the
 *    same text — and records one `FinancialReportDelivery` per recipient and channel (unique).
 * 3. Recipients must be active ADMIN/MANAGER users of the organization, re-checked at delivery time. In-app
 *    notifications are idempotent per (run, user). E-mail is a port whose only adapter here is DISABLED: nothing is
 *    sent and no address is read (status `EMAIL_DISABLED`).
 *
 * Ledger monitor transitions (OK ↔ DIVERGED/RECORDING_DISABLED) are delivered immediately to recipients who keep
 * "alertas imediatos". Content is aggregated (totals per currency, counts, check names): no customer, document or
 * personal data. Nothing here writes to financial documents, ledger entries or settlements.
 */

export const FINANCIAL_REPORT_MAILER = Symbol('FINANCIAL_REPORT_MAILER')
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const
type Frequency = (typeof FREQUENCIES)[number]
const ELIGIBLE_ROLES = ['ADMIN', 'MANAGER'] as const
const MAX_RECIPIENTS = 20

export type ScheduleShape = { frequency: Frequency; hourLocal: number; weekday?: number | null; monthDay?: number | null }
export type ReportSlot = { kind: Frequency; periodKey: string; dueAt: Date; start: Date; end: Date; label: string }

const ymd = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}
const iso = (p: { y: number; m: number; d: number }) => `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
const br = (p: { y: number; m: number; d: number }) => `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y}`

/** The slot (local day + hour) of a schedule on or before/after a reference local date, and the period it covers. */
function slotFor(s: ScheduleShape, tz: string, date: { y: number; m: number; d: number }): ReportSlot {
  const dueAt = zonedAt(date.y, date.m, date.d, s.hourLocal, tz)
  if (s.frequency === 'DAILY') {
    const day = ymd(date.y, date.m, date.d - 1)
    return { kind: 'DAILY', periodKey: `DAILY:${iso(day)}`, dueAt, start: zonedMidnight(day.y, day.m, day.d, tz), end: zonedMidnight(date.y, date.m, date.d, tz), label: br(day) }
  }
  if (s.frequency === 'WEEKLY') {
    const first = ymd(date.y, date.m, date.d - 7)
    const last = ymd(date.y, date.m, date.d - 1)
    return { kind: 'WEEKLY', periodKey: `WEEKLY:${iso(first)}`, dueAt, start: zonedMidnight(first.y, first.m, first.d, tz), end: zonedMidnight(date.y, date.m, date.d, tz), label: `${br(first)} a ${br(last)}` }
  }
  const month = ymd(date.y, date.m - 1, 1)
  return {
    kind: 'MONTHLY', periodKey: `MONTHLY:${iso(month).slice(0, 7)}`, dueAt,
    start: zonedMidnight(month.y, month.m, 1, tz), end: zonedMidnight(date.y, date.m, 1, tz), label: `${String(month.m).padStart(2, '0')}/${month.y}`,
  }
}

/** §32 — latest slot due at or before `now` in the timezone (pure, tested; DST-safe). */
export function latestSlot(now: Date, timeZone: string, s: ScheduleShape): ReportSlot {
  const tz = safeTimeZone(timeZone)
  const p = localParts(now, tz)
  const pick = (candidate: { y: number; m: number; d: number }, previous: () => { y: number; m: number; d: number }) => {
    const slot = slotFor(s, tz, candidate)
    return slot.dueAt.getTime() <= now.getTime() ? slot : slotFor(s, tz, previous())
  }
  if (s.frequency === 'DAILY') return pick(ymd(p.year, p.month, p.day), () => ymd(p.year, p.month, p.day - 1))
  if (s.frequency === 'WEEKLY') {
    const back = (p.weekday - (s.weekday ?? 0) + 7) % 7
    const c = ymd(p.year, p.month, p.day - back)
    return pick(c, () => ymd(c.y, c.m, c.d - 7))
  }
  const c = ymd(p.year, p.month, s.monthDay ?? 1)
  return pick(c, () => ymd(p.year, p.month - 1, s.monthDay ?? 1))
}

/** §32 — next slot strictly after `now` (pure, tested). */
export function nextSlot(now: Date, timeZone: string, s: ScheduleShape): ReportSlot {
  const tz = safeTimeZone(timeZone)
  const p = localParts(now, tz)
  const after = (candidate: { y: number; m: number; d: number }, following: () => { y: number; m: number; d: number }) => {
    const slot = slotFor(s, tz, candidate)
    return slot.dueAt.getTime() > now.getTime() ? slot : slotFor(s, tz, following())
  }
  if (s.frequency === 'DAILY') return after(ymd(p.year, p.month, p.day), () => ymd(p.year, p.month, p.day + 1))
  if (s.frequency === 'WEEKLY') {
    const forward = ((s.weekday ?? 0) - p.weekday + 7) % 7
    const c = ymd(p.year, p.month, p.day + forward)
    return after(c, () => ymd(c.y, c.m, c.d + 7))
  }
  return after(ymd(p.year, p.month, s.monthDay ?? 1), () => ymd(p.year, p.month + 1, s.monthDay ?? 1))
}

export class ReportRecipientDto {
  @IsUUID() userId!: string
  @IsBoolean() inApp!: boolean
  @IsBoolean() email!: boolean
  @IsBoolean() immediateAlerts!: boolean
}

export class ReportScheduleDto {
  @IsBoolean() enabled!: boolean
  @IsIn(FREQUENCIES as unknown as string[]) frequency!: Frequency
  @IsInt() @Min(0) @Max(23) hourLocal!: number
  @IsOptional() @IsInt() @Min(0) @Max(6) weekday?: number
  @IsOptional() @IsInt() @Min(1) @Max(28) monthDay?: number
  @IsBoolean() includeSummary!: boolean
  @IsBoolean() includeAlerts!: boolean
  @IsBoolean() includeDiagnostics!: boolean
  @IsBoolean() skipWhenEmpty!: boolean
  @ValidateNested({ each: true }) @Type(() => ReportRecipientDto) @ArrayMaxSize(MAX_RECIPIENTS) recipients!: ReportRecipientDto[]
}

/** Outbound e-mail port. The only adapter in this lot is disabled: external e-mail stays off (AUD-24, §32). */
export interface FinancialReportMailer {
  readonly enabled: boolean
  send(message: { orgId: string; userId: string; subject: string; text: string }): Promise<{ delivered: boolean }>
}

@Injectable()
export class DisabledFinancialReportMailer implements FinancialReportMailer {
  readonly enabled = false
  async send() {
    return { delivered: false }
  }
}

type ReportContent = {
  version: 1
  kind: Frequency | 'LEDGER_MONITOR'
  periodKey: string
  label: string
  timeZone: string
  period: { start: string; end: string } | null
  summary: null | {
    source: 'LEGACY' | 'LEDGER'
    currency: string
    receivedCents: number
    refundedCents: number
    netCents: number
    byOrigin: Record<'CHARGES' | 'POS', { receivedCents: number; refundedCents: number; netCents: number }>
    otherCurrencies: Array<{ currency: string; receivedCents: number; refundedCents: number; netCents: number }>
    reconciled: boolean | null
  }
  alerts: null | {
    settlementOverdueDays: number
    pendingRefundDays: number
    overdueSettlements: { count: number; byCurrency: Array<{ currency: string; count: number; amountCents: number }> }
    pendingRefunds: { count: number; byCurrency: Array<{ currency: string; count: number; amountCents: number }> }
  }
  diagnostics: null | { ledgerState: string | null; kpiSource: string | null; findings: Array<{ code: string; severity: string; count: number }> }
  monitor: null | { state: string; previous: string; issues: number }
  attention: boolean
  empty: boolean
}

const money = (cents: number, currency: string) => {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}
const KIND_LABEL = { DAILY: 'diário', WEEKLY: 'semanal', MONTHLY: 'mensal' } as const
const STATE_LABEL: Record<string, string> = { OK: 'normalizado', DIVERGED: 'divergência entre documentos e razão', RECORDING_DISABLED: 'gravação do razão desativada' }

/** Deterministic notification text from the frozen content (pure, tested): aggregated figures only. */
export function reportMessage(c: ReportContent) {
  if (c.kind === 'LEDGER_MONITOR' && c.monitor) {
    return {
      title: c.monitor.state === 'OK' ? 'Razão de recebimentos normalizado' : 'Alerta do razão de recebimentos',
      message: `Monitoramento: ${STATE_LABEL[c.monitor.state] ?? c.monitor.state} (antes: ${STATE_LABEL[c.monitor.previous] ?? c.monitor.previous}). ${c.monitor.issues} diferença(s) na conciliação. Nenhum registro foi alterado.`,
      severity: c.monitor.state === 'OK' ? 'INFO' : 'CRITICAL',
    }
  }
  const parts: string[] = []
  if (c.summary) {
    const s = c.summary
    parts.push(`Líquido recebido ${money(s.netCents, s.currency)} (recebido ${money(s.receivedCents, s.currency)}, reembolsos ${money(s.refundedCents, s.currency)}; fonte: ${s.source === 'LEDGER' ? 'razão' : 'documentos'}${s.reconciled === false ? ', fontes divergentes' : ''}).`)
    if (s.otherCurrencies.length) parts.push(`Outras moedas, sem conversão: ${s.otherCurrencies.map((o) => money(o.netCents, o.currency)).join(' + ')}.`)
  }
  if (c.alerts) {
    const a = c.alerts
    const amounts = (rows: Array<{ currency: string; amountCents: number }>) => rows.map((r) => money(r.amountCents, r.currency)).join(' + ')
    parts.push(a.overdueSettlements.count ? `${a.overdueSettlements.count} recebimento(s) sem liquidação há mais de ${a.settlementOverdueDays} dia(s) (${amounts(a.overdueSettlements.byCurrency)}).` : 'Nenhum recebimento com liquidação atrasada.')
    parts.push(a.pendingRefunds.count ? `${a.pendingRefunds.count} reembolso(s) do PDV pendente(s) há mais de ${a.pendingRefundDays} dia(s) (${amounts(a.pendingRefunds.byCurrency)}).` : 'Nenhum reembolso pendente antigo.')
  }
  if (c.diagnostics) {
    const ledger = c.diagnostics.findings.filter((f) => f.code.startsWith('LEDGER_') || f.code === 'FINANCIAL_DIAGNOSTICS_UNAVAILABLE')
    parts.push(ledger.length ? `Razão: ${ledger.map((f) => f.code).join(', ')}.` : 'Razão: gravação ativa e conciliado.')
  }
  return {
    title: `Relatório financeiro ${KIND_LABEL[c.kind as Frequency]} — ${c.label}`,
    message: parts.join(' ').slice(0, 1900),
    severity: c.attention ? 'WARNING' : 'INFO',
  }
}

@Injectable()
export class FinancialReportScheduleService implements OnModuleInit {
  private readonly logger = new Logger('FinancialReports')

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: FinancialReportsService,
    private readonly diagnostics: FinancialDiagnosticsService,
    private readonly notifications: NotificationsService,
    private readonly handlers: OutboxHandlerRegistry,
    @Inject(FINANCIAL_REPORT_MAILER) private readonly mailer: FinancialReportMailer,
    // Lote K (I-2): porta comercial da agenda. Opcional só para serviços criados com `new` em testes.
    @Optional() private readonly commercialGate?: CommercialAsyncGate,
  ) {}

  onModuleInit() {
    this.handlers.register(FINANCIAL_REPORT_EVENT, async (event) => { await this.handle(event) })
    this.handlers.register(LEDGER_MONITOR_EVENT, async (event) => { await this.handle(event) })
  }

  // ---------- configuration ----------

  private async timeZone(orgId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
    return safeTimeZone(org?.timezone)
  }

  /** Active ADMIN/MANAGER users of the organization (the only possible recipients). */
  async eligibleUsers(orgId: string) {
    const users = await this.prisma.user.findMany({
      where: { orgId, active: true, role: { in: [...ELIGIBLE_ROLES] } },
      select: { id: true, role: true, person: { select: { name: true } } },
      orderBy: { id: 'asc' },
    })
    return users.map((u) => ({ userId: u.id, role: u.role, name: u.person?.name ?? null }))
  }

  async get(orgId: string, now = new Date()) {
    const [row, timeZone, options] = await Promise.all([
      this.prisma.financialReportSchedule.findUnique({ where: { orgId }, include: { recipients: { orderBy: { createdAt: 'asc' } } } }),
      this.timeZone(orgId),
      this.eligibleUsers(orgId),
    ])
    const shape: ScheduleShape = row
      ? { frequency: row.frequency as Frequency, hourLocal: row.hourLocal, weekday: row.weekday, monthDay: row.monthDay }
      : { frequency: 'WEEKLY', hourLocal: 8, weekday: 1, monthDay: null }
    const eligible = new Set(options.map((o) => o.userId))
    return {
      configured: Boolean(row),
      enabled: row?.enabled ?? false,
      ...shape,
      weekday: shape.weekday ?? null,
      monthDay: shape.monthDay ?? null,
      includeSummary: row?.includeSummary ?? true,
      includeAlerts: row?.includeAlerts ?? true,
      includeDiagnostics: row?.includeDiagnostics ?? true,
      skipWhenEmpty: row?.skipWhenEmpty ?? false,
      activeSince: row?.activeSince?.toISOString() ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      timeZone,
      nextDueAt: row?.enabled ? nextSlot(now, timeZone, shape).dueAt.toISOString() : null,
      recipients: (row?.recipients ?? []).map((r) => ({ userId: r.userId, inApp: r.inApp, email: r.email, immediateAlerts: r.immediateAlerts, eligible: eligible.has(r.userId) })),
      options,
      emailDelivery: this.mailer.enabled ? 'ENABLED' : 'DISABLED',
    }
  }

  async update(orgId: string, actorUserId: string, input: ReportScheduleDto, now = new Date()) {
    if (input.frequency === 'WEEKLY' && input.weekday === undefined) throw new BadRequestException('Informe o dia da semana do relatório semanal.')
    if (input.frequency === 'MONTHLY' && input.monthDay === undefined) throw new BadRequestException('Informe o dia do mês do relatório mensal (1 a 28).')
    const ids = input.recipients.map((r) => r.userId)
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Destinatário repetido.')
    if (input.enabled && !input.recipients.some((r) => r.inApp || r.email)) throw new BadRequestException('Escolha ao menos um destinatário com um canal ativo.')
    const eligible = new Set((await this.eligibleUsers(orgId)).map((u) => u.userId))
    if (ids.some((id) => !eligible.has(id))) throw new BadRequestException('Destinatários devem ser administradores ou gerentes ativos da empresa.')
    const before = await this.get(orgId, now)
    const timingChanged = !before.configured || before.frequency !== input.frequency || before.hourLocal !== input.hourLocal
      || (before.weekday ?? null) !== (input.frequency === 'WEEKLY' ? input.weekday ?? null : null)
      || (before.monthDay ?? null) !== (input.frequency === 'MONTHLY' ? input.monthDay ?? null : null)
    // Slots due before (re)activation or a timing change are never sent: enabling never floods past periods.
    const activeSince = input.enabled ? (!before.enabled || timingChanged ? now : before.activeSince ? new Date(before.activeSince) : now) : null
    const data = {
      enabled: input.enabled, frequency: input.frequency, hourLocal: input.hourLocal,
      weekday: input.frequency === 'WEEKLY' ? input.weekday ?? null : null,
      monthDay: input.frequency === 'MONTHLY' ? input.monthDay ?? null : null,
      includeSummary: input.includeSummary, includeAlerts: input.includeAlerts, includeDiagnostics: input.includeDiagnostics,
      skipWhenEmpty: input.skipWhenEmpty, activeSince, updatedByUserId: actorUserId,
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.financialReportSchedule.upsert({ where: { orgId }, create: { orgId, ...data }, update: data })
      await tx.financialReportRecipient.deleteMany({ where: { orgId } })
      if (input.recipients.length) {
        await tx.financialReportRecipient.createMany({ data: input.recipients.map((r) => ({ orgId, userId: r.userId, inApp: r.inApp, email: r.email, immediateAlerts: r.immediateAlerts })) })
      }
      const strip = (s: typeof before) => ({ enabled: s.enabled, frequency: s.frequency, hourLocal: s.hourLocal, weekday: s.weekday, monthDay: s.monthDay, includeSummary: s.includeSummary, includeAlerts: s.includeAlerts, includeDiagnostics: s.includeDiagnostics, skipWhenEmpty: s.skipWhenEmpty, recipients: s.recipients.map(({ eligible: _e, ...r }) => r) })
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, action: 'FINANCIAL_REPORT_SCHEDULE_CHANGED', entityType: 'FinancialReportSchedule', entityId: orgId,
          context: `Relatório financeiro ${input.enabled ? 'ativo' : 'desativado'} (${input.frequency})`,
          metadata: JSON.parse(JSON.stringify({ before: before.configured ? strip(before) : null, after: { ...data, activeSince: undefined, updatedByUserId: undefined, recipients: input.recipients } })),
        },
      })
    })
    return this.get(orgId, now)
  }

  // ---------- scheduling ----------

  /** Enqueues the due report of every enabled schedule (idempotent per organization and period). */
  async enqueueDue(now = new Date()) {
    const schedules = await this.prisma.financialReportSchedule.findMany({
      where: { enabled: true, recipients: { some: {} } },
      select: { orgId: true, frequency: true, hourLocal: true, weekday: true, monthDay: true, activeSince: true, org: { select: { timezone: true } } },
    })
    const result = { checked: schedules.length, enqueued: 0, notDue: 0, commercialSkipped: 0 }
    for (const s of schedules) {
      const tz = safeTimeZone(s.org.timezone)
      const slot = latestSlot(now, tz, { frequency: s.frequency as Frequency, hourLocal: s.hourLocal, weekday: s.weekday, monthDay: s.monthDay })
      if (!s.activeSince || slot.dueAt < s.activeSince) {
        result.notDue++
        continue
      }
      // Lote K (I-2): ponto `financeiro.report_schedule` — só para agendas vencidas. Uma agenda criada antes
      // de um downgrade não enfileira sem o Financeiro (`enforce`); nada é alterado nela, e o período volta
      // a ser enfileirado quando o módulo voltar (chave idempotente por período). `off`: sem consulta.
      const admission = await admitOrProceed(this.commercialGate, 'financeiro.report_schedule', s.orgId)
      if (!admission.proceed) {
        result.commercialSkipped++
        continue
      }
      const created = await this.prisma.operationalOutboxEvent.createMany({
        data: [{
          orgId: s.orgId, eventType: FINANCIAL_REPORT_EVENT, aggregateType: 'FinancialReportSchedule', aggregateId: s.orgId,
          correlationId: randomUUID(), idempotencyKey: `financial-report:${slot.periodKey}`,
          payload: { kind: slot.kind, periodKey: slot.periodKey, start: slot.start.toISOString(), end: slot.end.toISOString(), label: slot.label, timeZone: tz },
          occurredAt: slot.dueAt,
        }],
        skipDuplicates: true,
      })
      result.enqueued += created.count
    }
    return result
  }

  // ---------- delivery ----------

  /** Builds the report content for a period from the canonical authority, alerts and diagnostics (read-only). */
  async buildContent(orgId: string, slot: Pick<ReportSlot, 'kind' | 'periodKey' | 'label' | 'start' | 'end'>, timeZone: string, options: { includeSummary: boolean; includeAlerts: boolean; includeDiagnostics: boolean }, now = new Date()): Promise<ReportContent> {
    const [summary, alerts, diagnostics] = await Promise.all([
      options.includeSummary ? receiptsAuthority(this.prisma, orgId, { period: { gte: slot.start, lt: slot.end } }) : null,
      options.includeAlerts ? this.reports.alerts(orgId, now) : null,
      options.includeDiagnostics ? this.diagnostics.run(orgId, { fresh: true }) : null,
    ])
    const content: ReportContent = {
      version: 1, kind: slot.kind, periodKey: slot.periodKey, label: slot.label, timeZone,
      period: { start: slot.start.toISOString(), end: slot.end.toISOString() },
      summary: summary && {
        source: summary.source, currency: summary.currency, receivedCents: summary.receivedCents, refundedCents: summary.refundedCents, netCents: summary.netCents,
        byOrigin: summary.byOrigin, otherCurrencies: summary.otherCurrencies, reconciled: summary.reconciled,
      },
      alerts: alerts && {
        settlementOverdueDays: alerts.settings.settlementOverdueDays, pendingRefundDays: alerts.settings.pendingRefundDays,
        overdueSettlements: { count: alerts.overdueSettlements.count, byCurrency: alerts.overdueSettlements.byCurrency },
        pendingRefunds: { count: alerts.pendingRefunds.count, byCurrency: alerts.pendingRefunds.byCurrency },
      },
      diagnostics: diagnostics && { ledgerState: diagnostics.ledgerState, kpiSource: diagnostics.kpiSource, findings: diagnostics.findings.map((f) => ({ code: f.code, severity: f.severity, count: f.count })) },
      monitor: null,
      attention: false,
      empty: false,
    }
    content.attention = Boolean((content.alerts && (content.alerts.overdueSettlements.count || content.alerts.pendingRefunds.count)) || content.diagnostics?.findings.length || content.summary?.reconciled === false)
    content.empty = !content.attention && (!content.summary || (content.summary.receivedCents === 0 && content.summary.refundedCents === 0 && content.summary.otherCurrencies.length === 0))
    return content
  }

  /** Report content for the latest due period of the current schedule, without storing or delivering anything. */
  async preview(orgId: string, now = new Date()) {
    const s = await this.get(orgId, now)
    const slot = latestSlot(now, s.timeZone, s)
    const content = await this.buildContent(orgId, slot, s.timeZone, s, now)
    return { content, notification: reportMessage(content) }
  }

  /** Freezes the content of a period once; concurrent or repeated deliveries read the same row. */
  private async run(orgId: string, periodKey: string, kind: string, period: { start: Date; end: Date } | null, build: () => Promise<ReportContent>) {
    const existing = await this.prisma.financialReportRun.findUnique({ where: { orgId_periodKey: { orgId, periodKey } } })
    if (existing) return existing
    const content = await build()
    try {
      return await this.prisma.financialReportRun.create({
        data: { orgId, periodKey, kind, periodStart: period?.start ?? null, periodEnd: period?.end ?? null, content: JSON.parse(JSON.stringify(content)) },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.financialReportRun.findUniqueOrThrow({ where: { orgId_periodKey: { orgId, periodKey } } })
      }
      throw error
    }
  }

  /** Outbox handler (both event types). Idempotent; throws only on transient failures so the worker retries. */
  async handle(event: Pick<OperationalOutboxEvent, 'orgId' | 'eventType' | 'payload'>) {
    const orgId = event.orgId
    const p = event.payload as Record<string, any>
    const schedule = await this.prisma.financialReportSchedule.findUnique({ where: { orgId }, include: { recipients: true } })
    if (!schedule) return { status: 'NO_SCHEDULE' as const }
    const monitor = event.eventType === LEDGER_MONITOR_EVENT
    if (!monitor && !schedule.enabled) return { status: 'SCHEDULE_DISABLED' as const }
    // Lote K (I-2): os alertas imediatos do monitor chegam aos destinatários da agenda sem passar por
    // `enqueueDue`; o mesmo ponto vale para eles. Recusa não lança (não há o que tentar de novo).
    if (monitor && !(await admitOrProceed(this.commercialGate, 'financeiro.report_schedule', orgId)).proceed) {
      return { status: 'COMMERCIAL_SKIPPED' as const }
    }
    const recipients = schedule.recipients.filter((r) => (monitor ? r.immediateAlerts && (r.inApp || r.email) : r.inApp || r.email))
    if (!recipients.length) return { status: 'NO_RECIPIENTS' as const }
    const timeZone = typeof p.timeZone === 'string' ? safeTimeZone(p.timeZone) : await this.timeZone(orgId)
    const period = monitor ? null : { start: new Date(p.start), end: new Date(p.end) }
    const run = await this.run(orgId, String(p.periodKey), String(p.kind), period, async () =>
      monitor
        ? {
          version: 1, kind: 'LEDGER_MONITOR', periodKey: String(p.periodKey), label: '', timeZone, period: null, summary: null, alerts: null, diagnostics: null,
          monitor: { state: String(p.state), previous: String(p.previous), issues: Number(p.issues) || 0 }, attention: p.state !== 'OK', empty: false,
        }
        : this.buildContent(orgId, { kind: p.kind, periodKey: p.periodKey, label: p.label, start: period!.start, end: period!.end }, timeZone, schedule),
    )
    const content = run.content as unknown as ReportContent
    const text = reportMessage(content)
    const done = new Set((await this.prisma.financialReportDelivery.findMany({ where: { runId: run.id }, select: { userId: true, channel: true } })).map((d) => `${d.userId}:${d.channel}`))
    const eligible = new Set((await this.eligibleUsers(orgId)).map((u) => u.userId))
    const record = (userId: string, channel: 'IN_APP' | 'EMAIL', status: string, notificationId: string | null = null) =>
      this.prisma.financialReportDelivery.createMany({ data: [{ orgId, runId: run.id, userId, channel, status, notificationId }], skipDuplicates: true })
    const counts: Record<string, number> = {}
    const count = (status: string) => (counts[status] = (counts[status] ?? 0) + 1)
    for (const r of recipients) {
      for (const channel of ['IN_APP', 'EMAIL'] as const) {
        if (channel === 'IN_APP' ? !r.inApp : !r.email) continue
        if (done.has(`${r.userId}:${channel}`)) continue
        if (!eligible.has(r.userId)) {
          await record(r.userId, channel, 'NOT_ELIGIBLE')
          count('NOT_ELIGIBLE')
          continue
        }
        if (!monitor && content.empty && schedule.skipWhenEmpty) {
          await record(r.userId, channel, 'SKIPPED_EMPTY')
          count('SKIPPED_EMPTY')
          continue
        }
        if (channel === 'IN_APP') {
          const notification = await this.notifications.createNotificationNow({
            orgId, eventKey: `financial-report:${run.id}:${r.userId}`, type: monitor ? 'FINANCIAL_LEDGER_ALERT' : 'FINANCIAL_REPORT',
            title: text.title, message: text.message, severity: text.severity, source: 'FINANCE', audience: { kind: 'user', userId: r.userId },
            entityType: 'FinancialReportRun', entityId: run.id, routeHint: '/financial-ledger',
            metadata: { runId: run.id, kind: content.kind, periodKey: content.periodKey, attention: content.attention },
            occurredAt: run.createdAt,
          })
          await record(r.userId, channel, 'SENT', notification.id)
          count('SENT')
        } else {
          const sent = await this.mailer.send({ orgId, userId: r.userId, subject: text.title, text: text.message })
          await record(r.userId, channel, sent.delivered ? 'SENT' : 'EMAIL_DISABLED')
          count(sent.delivered ? 'SENT' : 'EMAIL_DISABLED')
        }
      }
    }
    this.logger.log(`financial_report orgId=${orgId} period=${content.periodKey} ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ') || 'nothing_new'}`)
    return { status: 'DELIVERED' as const, runId: run.id, counts }
  }

  /** Recent reports with delivery counts and the Outbox state of their event (retries/failures visible). */
  async runs(orgId: string) {
    const runs = await this.prisma.financialReportRun.findMany({
      where: { orgId }, orderBy: { createdAt: 'desc' }, take: 20,
      select: { id: true, periodKey: true, kind: true, periodStart: true, periodEnd: true, createdAt: true, content: true, deliveries: { select: { channel: true, status: true } } },
    })
    const events = await this.prisma.operationalOutboxEvent.findMany({
      where: { orgId, eventType: { in: [FINANCIAL_REPORT_EVENT, LEDGER_MONITOR_EVENT] } }, orderBy: { createdAt: 'desc' }, take: 50,
      select: { idempotencyKey: true, eventType: true, status: true, attempts: true, createdAt: true, payload: true },
    })
    const statusOf = new Map(events.map((e) => [String((e.payload as any)?.periodKey ?? ''), e]))
    return {
      runs: runs.map((r) => {
        const c = r.content as unknown as ReportContent
        const ev = statusOf.get(r.periodKey)
        return {
          id: r.id, periodKey: r.periodKey, kind: r.kind, label: c.label, createdAt: r.createdAt.toISOString(), attention: c.attention,
          title: reportMessage(c).title,
          deliveries: r.deliveries.reduce<Record<string, number>>((m, d) => ((m[`${d.channel}:${d.status}`] = (m[`${d.channel}:${d.status}`] ?? 0) + 1), m), {}),
          outbox: ev ? { status: ev.status, attempts: ev.attempts } : null,
        }
      }),
      // Events not yet turned into a report (pending, retrying or failed) — never the payload.
      pending: events
        .filter((e) => e.status !== 'PROCESSED' && !runs.some((r) => r.periodKey === String((e.payload as any)?.periodKey)))
        .map((e) => ({ eventType: e.eventType, periodKey: String((e.payload as any)?.periodKey ?? ''), status: e.status, attempts: e.attempts, createdAt: e.createdAt.toISOString() })),
    }
  }
}

function envBool(name: string) {
  return ['1', 'true', 'yes', 'on'].includes((process.env[name] ?? '').trim().toLowerCase())
}

@Injectable()
export class FinancialReportScheduler {
  private readonly logger = new Logger('FinancialReportScheduler')
  private running = false
  constructor(private readonly service: FinancialReportScheduleService) {}

  @Cron('*/10 * * * *')
  async tick() {
    if (envBool('DISABLE_FINANCIAL_REPORT_SCHEDULE') || process.env.NODE_ENV === 'test' || this.running) return
    this.running = true
    try {
      const r = await this.service.enqueueDue()
      if (r.enqueued) this.logger.log(`financial_report_schedule checked=${r.checked} enqueued=${r.enqueued}`)
    } catch (error) {
      this.logger.error(`financial_report_schedule_failed error=${error instanceof Error ? error.name : 'unknown'}`)
    } finally {
      this.running = false
    }
  }
}

@Controller('finance/ledger/report-schedule')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
export class FinancialReportScheduleController {
  constructor(private readonly service: FinancialReportScheduleService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub
    if (!id) throw new UnauthorizedException()
    return String(id)
  }
  @Get() get(@Org() org: string) {
    return this.service.get(org)
  }
  @Put() @Roles('ADMIN') update(@Org() org: string, @User() user: any, @Body() body: ReportScheduleDto) {
    return this.service.update(org, this.actor(user), body)
  }
  @Post('preview') preview(@Org() org: string) {
    return this.service.preview(org)
  }
  @Get('runs') runs(@Org() org: string) {
    return this.service.runs(org)
  }
}
