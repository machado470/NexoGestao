import { BadRequestException, Controller, Get, Injectable, ParseUUIDPipe, Query, UnauthorizedException, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { csvRow } from "../common/csv";
import { localDateRange, localDateTime, safeTimeZone } from "../common/finance/receipt-ledger";

export const CASH_REPORT_MAX_DAYS = 92;
export const CASH_REPORT_PAGE = 50;
const CSV_MAX_SESSIONS = 5_000;
const METHODS = ["CASH", "PIX", "CARD", "TRANSFER", "OTHER"] as const;
const METHOD_LABEL: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };
const decimal = (cents: number) => Number(`${cents < 0 ? "-" : ""}${Math.trunc(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`);

type SessionRow = {
  id: string; operatorUserId: string; status: string; currency: string; openedAt: Date; closedAt: Date | null;
  openingCashCents: number; expectedCashCents: number | null; countedCashCents: number | null; differenceCents: number | null;
};
type Totals = {
  sessions: number; openSessions: number; salesCount: number; totalSoldCents: number;
  receivedByMethod: Record<string, number>; changeGivenCents: number;
  suppliesCents: number; withdrawalsCents: number; reversedSuppliesCents: number; reversedWithdrawalsCents: number; reversalsCount: number;
  cashRefundsCents: number; refundsOnSales: { confirmedCents: number; pendingCents: number; canceledCount: number };
  closedSessions: number; expectedCents: number; countedCents: number; differenceCents: number; sessionsWithDifference: number;
};
const emptyTotals = (): Totals => ({
  sessions: 0, openSessions: 0, salesCount: 0, totalSoldCents: 0, receivedByMethod: Object.fromEntries(METHODS.map((m) => [m, 0])), changeGivenCents: 0,
  suppliesCents: 0, withdrawalsCents: 0, reversedSuppliesCents: 0, reversedWithdrawalsCents: 0, reversalsCount: 0,
  cashRefundsCents: 0, refundsOnSales: { confirmedCents: 0, pendingCents: 0, canceledCount: 0 },
  closedSessions: 0, expectedCents: 0, countedCents: 0, differenceCents: 0, sessionsWithDifference: 0,
});

/**
 * §31 — cash register report by operator and period (sessions OPENED in the period, organization timezone): sales,
 * receipts by method, supplies, withdrawals, reversals (compensating entries, never edits), cash refunds that left the
 * drawer, refunds on the sessions' sales (any method) and the immutable closing figures (expected, counted, difference).
 * Read-only. Each figure is per currency (sessions keep their own); nothing is converted. A parallel check compares the
 * POS payments of the sessions with their entries in the receipts ledger.
 */
@Injectable()
export class PosReportsService {
  constructor(private readonly db: PrismaService) {}

  private async range(orgId: string, from?: string, to?: string) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
    const timeZone = safeTimeZone(org?.timezone);
    if (!from || !to) throw new BadRequestException("Informe as datas inicial e final (AAAA-MM-DD).");
    const r = localDateRange(from, to, timeZone);
    if (!r) throw new BadRequestException("Intervalo de datas inválido.");
    if (r.days > CASH_REPORT_MAX_DAYS) throw new BadRequestException(`O intervalo máximo é de ${CASH_REPORT_MAX_DAYS} dias.`);
    return { timeZone, gte: r.start, lt: r.end, from, to };
  }

  private async sessions(orgId: string, gte: Date, lt: Date, operatorUserId?: string) {
    return this.db.$queryRaw<SessionRow[]>`
      SELECT id, "operatorUserId", status::text AS status, currency, "openedAt", "closedAt", "openingCashCents", "expectedCashCents", "countedCashCents", "differenceCents"
      FROM "CashRegisterSession"
      WHERE "orgId" = ${orgId} AND "openedAt" >= ${gte} AND "openedAt" < ${lt} ${operatorUserId ? Prisma.sql`AND "operatorUserId" = ${operatorUserId}` : Prisma.empty}
      ORDER BY "openedAt" DESC, id DESC`;
  }

  /** Aggregates of every session in one grouped query per document type (no query per session). */
  private async figures(orgId: string, ids: string[]) {
    const none = { sales: [], payments: [], movements: [], cashRefunds: [], refundsOnSales: [], expected: [], ledger: [] };
    if (!ids.length) return none;
    const [sales, payments, movements, cashRefunds, refundsOnSales, expected, ledger] = await Promise.all([
      this.db.$queryRaw<Array<{ sid: string; count: bigint; total: bigint }>>`
        SELECT "cashSessionId" AS sid, COUNT(*) AS count, COALESCE(SUM("totalCents"), 0)::bigint AS total FROM "SalesOrder"
        WHERE "orgId" = ${orgId} AND "cashSessionId" = ANY(${ids}::text[]) GROUP BY 1`,
      this.db.$queryRaw<Array<{ sid: string; method: string; amount: bigint; change: bigint }>>`
        SELECT "sessionId" AS sid, method::text AS method, COALESCE(SUM("amountCents"), 0)::bigint AS amount, COALESCE(SUM("changeCents"), 0)::bigint AS change
        FROM "PosPayment" WHERE "orgId" = ${orgId} AND "sessionId" = ANY(${ids}::text[]) GROUP BY 1, 2`,
      this.db.$queryRaw<Array<{ sid: string; kind: string; target: string | null; count: bigint; amount: bigint }>>`
        SELECT m."sessionId" AS sid, m.kind::text AS kind, t.kind::text AS target, COUNT(*) AS count, COALESCE(SUM(m."amountCents"), 0)::bigint AS amount
        FROM "CashMovement" m LEFT JOIN "CashMovement" t ON t.id = m."reversesMovementId" AND t."orgId" = m."orgId"
        WHERE m."orgId" = ${orgId} AND m."sessionId" = ANY(${ids}::text[]) GROUP BY 1, 2, 3`,
      this.db.$queryRaw<Array<{ sid: string; amount: bigint }>>`
        SELECT "sessionId" AS sid, COALESCE(SUM("amountCents"), 0)::bigint AS amount FROM "PosRefund"
        WHERE "orgId" = ${orgId} AND method = 'CASH' AND status <> 'CANCELED' AND "sessionId" = ANY(${ids}::text[]) GROUP BY 1`,
      this.db.$queryRaw<Array<{ sid: string; status: string; count: bigint; amount: bigint }>>`
        SELECT o."cashSessionId" AS sid, r.status::text AS status, COUNT(*) AS count, COALESCE(SUM(r."amountCents"), 0)::bigint AS amount
        FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND o."cashSessionId" = ANY(${ids}::text[]) GROUP BY 1, 2`,
      // Open sessions: expected cash computed by the database (the same function the close uses).
      this.db.$queryRaw<Array<{ sid: string; expected: bigint }>>`
        SELECT id AS sid, "nexo_cash_expected"(id) AS expected FROM "CashRegisterSession"
        WHERE "orgId" = ${orgId} AND id = ANY(${ids}::text[]) AND status = 'OPEN'`,
      this.db.$queryRaw<Array<{ sid: string; amount: bigint }>>`
        SELECT p."sessionId" AS sid, COALESCE(SUM(e."amountCents"), 0)::bigint AS amount
        FROM "FinancialReceiptEntry" e JOIN "PosPayment" p ON p.id = e."sourceId" AND p."orgId" = e."orgId"
        WHERE e."orgId" = ${orgId} AND e."sourceType" = 'POS_PAYMENT' AND p."sessionId" = ANY(${ids}::text[]) GROUP BY 1`,
    ]);
    return { sales, payments, movements, cashRefunds, refundsOnSales, expected, ledger };
  }

  private sessionTotals(s: SessionRow, f: Awaited<ReturnType<PosReportsService["figures"]>>): Totals & { expectedNowCents: number | null } {
    const t = emptyTotals();
    const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
    t.sessions = 1;
    t.openSessions = s.status === "OPEN" ? 1 : 0;
    const sale = f.sales.find((x) => x.sid === s.id);
    t.salesCount = n(sale?.count);
    t.totalSoldCents = n(sale?.total);
    for (const p of f.payments.filter((x) => x.sid === s.id)) {
      t.receivedByMethod[p.method] = (t.receivedByMethod[p.method] ?? 0) + n(p.amount);
      t.changeGivenCents += n(p.change);
    }
    for (const m of f.movements.filter((x) => x.sid === s.id)) {
      if (m.kind === "SUPPLY") t.suppliesCents += n(m.amount);
      else if (m.kind === "WITHDRAWAL") t.withdrawalsCents += n(m.amount);
      else {
        t.reversalsCount += n(m.count);
        if (m.target === "SUPPLY") t.reversedSuppliesCents += n(m.amount);
        else t.reversedWithdrawalsCents += n(m.amount);
      }
    }
    t.cashRefundsCents = n(f.cashRefunds.find((x) => x.sid === s.id)?.amount);
    for (const r of f.refundsOnSales.filter((x) => x.sid === s.id)) {
      if (r.status === "CONFIRMED") t.refundsOnSales.confirmedCents += n(r.amount);
      else if (r.status === "PENDING_CONFIRMATION") t.refundsOnSales.pendingCents += n(r.amount);
      else t.refundsOnSales.canceledCount += n(r.count);
    }
    if (s.status === "CLOSED") {
      t.closedSessions = 1;
      t.expectedCents = s.expectedCashCents ?? 0;
      t.countedCents = s.countedCashCents ?? 0;
      t.differenceCents = s.differenceCents ?? 0;
      t.sessionsWithDifference = s.differenceCents ? 1 : 0;
    }
    const open = f.expected.find((x) => x.sid === s.id);
    return { ...t, expectedNowCents: open ? n(open.expected) : null };
  }

  private add(into: Totals, t: Totals) {
    for (const k of ["sessions", "openSessions", "salesCount", "totalSoldCents", "changeGivenCents", "suppliesCents", "withdrawalsCents", "reversedSuppliesCents",
      "reversedWithdrawalsCents", "reversalsCount", "cashRefundsCents", "closedSessions", "expectedCents", "countedCents", "differenceCents", "sessionsWithDifference"] as const) into[k] += t[k];
    for (const m of METHODS) into.receivedByMethod[m] += t.receivedByMethod[m] ?? 0;
    into.refundsOnSales.confirmedCents += t.refundsOnSales.confirmedCents;
    into.refundsOnSales.pendingCents += t.refundsOnSales.pendingCents;
    into.refundsOnSales.canceledCount += t.refundsOnSales.canceledCount;
  }

  private async names(orgId: string, userIds: string[]) {
    const people = userIds.length ? await this.db.person.findMany({ where: { orgId, userId: { in: userIds } }, select: { userId: true, name: true } }) : [];
    return new Map(people.map((p) => [p.userId!, p.name]));
  }

  private async build(orgId: string, q: { from?: string; to?: string; operatorUserId?: string }) {
    const r = await this.range(orgId, q.from, q.to);
    const sessions = await this.sessions(orgId, r.gte, r.lt, q.operatorUserId);
    const f = await this.figures(orgId, sessions.map((s) => s.id));
    const names = await this.names(orgId, [...new Set(sessions.map((s) => s.operatorUserId))]);
    const rows = sessions.map((s) => ({ session: s, totals: this.sessionTotals(s, f) }));
    const byOperator = new Map<string, { operatorUserId: string; operatorName: string | null; currency: string; totals: Totals }>();
    const byCurrency = new Map<string, Totals>();
    for (const { session: s, totals } of rows) {
      const key = `${s.operatorUserId}|${s.currency}`;
      if (!byOperator.has(key)) byOperator.set(key, { operatorUserId: s.operatorUserId, operatorName: names.get(s.operatorUserId) ?? null, currency: s.currency, totals: emptyTotals() });
      this.add(byOperator.get(key)!.totals, totals);
      if (!byCurrency.has(s.currency)) byCurrency.set(s.currency, emptyTotals());
      this.add(byCurrency.get(s.currency)!, totals);
    }
    const paymentsCents = f.payments.reduce((n, p) => n + Number(p.amount), 0);
    const ledgerCents = f.ledger.reduce((n, p) => n + Number(p.amount), 0);
    return { r, rows, names, byOperator, byCurrency, ledgerCheck: { paymentsCents, ledgerCents, matches: paymentsCents === ledgerCents } };
  }

  async cash(orgId: string, q: { from?: string; to?: string; operatorUserId?: string; page?: number }) {
    const { r, rows, names, byOperator, byCurrency, ledgerCheck } = await this.build(orgId, q);
    const page = Math.max(1, Math.trunc(Number(q.page) || 1));
    const pages = Math.max(1, Math.ceil(rows.length / CASH_REPORT_PAGE));
    return {
      scope: { from: r.from, to: r.to, timeZone: r.timeZone, operatorUserId: q.operatorUserId ?? null, basis: "Sessões abertas no período (fuso da empresa)." },
      totalsByCurrency: [...byCurrency.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, totals]) => ({ currency, ...totals })),
      operators: [...byOperator.values()]
        .sort((a, b) => (a.operatorName ?? a.operatorUserId).localeCompare(b.operatorName ?? b.operatorUserId) || a.currency.localeCompare(b.currency))
        .map((o) => ({ operatorUserId: o.operatorUserId, operatorName: o.operatorName, currency: o.currency, ...o.totals })),
      sessions: {
        page, pages, total: rows.length,
        items: rows.slice((page - 1) * CASH_REPORT_PAGE, page * CASH_REPORT_PAGE).map(({ session: s, totals }) => ({
          id: s.id, operatorUserId: s.operatorUserId, operatorName: names.get(s.operatorUserId) ?? null, status: s.status, currency: s.currency,
          openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null, openingCents: s.openingCashCents, ...totals,
        })),
      },
      ledgerCheck,
      definitions: {
        expected: "Esperado em dinheiro = abertura + vendas em dinheiro + suprimentos − sangrias − estornos de suprimento + estornos de sangria − reembolsos em dinheiro (calculado pelo banco no fechamento).",
        difference: "Diferença = contado − esperado, gravada no fechamento e imutável.",
        refundsOnSales: "Reembolsos (qualquer forma) das vendas feitas nas sessões; os em dinheiro saem da gaveta da sessão aberta em que foram pagos.",
        ledgerCheck: "Pagamentos do PDV das sessões × entradas correspondentes no razão de recebimentos.",
      },
    };
  }

  async cashCsv(orgId: string, actorUserId: string, q: { from?: string; to?: string; operatorUserId?: string }) {
    const { r, rows, names } = await this.build(orgId, q);
    if (rows.length > CSV_MAX_SESSIONS) throw new BadRequestException(`O período tem ${rows.length} sessões; o limite por arquivo é ${CSV_MAX_SESSIONS}. Reduza o intervalo.`);
    const lines = [csvRow([
      "Operador", "Moeda", "Situação", "Abertura (fuso da empresa)", "Fechamento", "Vendas", "Total vendido", ...METHODS.map((m) => `Recebido ${METHOD_LABEL[m]}`),
      "Troco", "Fundo de abertura", "Suprimentos", "Sangrias", "Estornos de suprimento", "Estornos de sangria", "Reembolsos em dinheiro",
      "Reembolsos confirmados das vendas", "Reembolsos pendentes das vendas", "Esperado", "Contado", "Diferença", "Sessão ID",
    ])];
    for (const { session: s, totals: t } of rows) {
      lines.push(csvRow([
        names.get(s.operatorUserId) ?? s.operatorUserId, s.currency, s.status === "OPEN" ? "Aberta" : "Fechada", localDateTime(s.openedAt, r.timeZone),
        s.closedAt ? localDateTime(s.closedAt, r.timeZone) : "", t.salesCount, decimal(t.totalSoldCents), ...METHODS.map((m) => decimal(t.receivedByMethod[m] ?? 0)),
        decimal(t.changeGivenCents), decimal(s.openingCashCents), decimal(t.suppliesCents), decimal(t.withdrawalsCents), decimal(t.reversedSuppliesCents),
        decimal(t.reversedWithdrawalsCents), decimal(t.cashRefundsCents), decimal(t.refundsOnSales.confirmedCents), decimal(t.refundsOnSales.pendingCents),
        s.status === "CLOSED" ? decimal(t.expectedCents) : "", s.status === "CLOSED" ? decimal(t.countedCents) : "", s.status === "CLOSED" ? decimal(t.differenceCents) : "", s.id,
      ]));
    }
    await this.db.auditEvent.create({
      data: { orgId, actorUserId, action: "CASH_REPORT_EXPORTED", entityType: "CashRegisterSession", entityId: orgId, context: `${r.from} a ${r.to}`, metadata: { rows: rows.length, operatorUserId: q.operatorUserId ?? null, format: "csv" } },
    });
    return { filename: `caixa-${r.from}_a_${r.to}.csv`, rows: rows.length, csv: "﻿" + lines.join("\r\n") + "\r\n" };
  }
}

@Controller("commerce/pos/reports")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN", "MANAGER")
export class PosReportsController {
  constructor(private readonly reports: PosReportsService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  private operator(value?: string) {
    if (!value) return undefined;
    return new ParseUUIDPipe().transform(value, { type: "query" }) as Promise<string>;
  }
  @Get("cash") async cash(@Org() org: string, @Query("from") from?: string, @Query("to") to?: string, @Query("operatorUserId") operatorUserId?: string, @Query("page") page?: string) {
    return this.reports.cash(org, { from, to, operatorUserId: await this.operator(operatorUserId), page: page ? Number(page) : 1 });
  }
  @Get("cash/export") async cashCsv(@Org() org: string, @User() user: any, @Query("from") from?: string, @Query("to") to?: string, @Query("operatorUserId") operatorUserId?: string) {
    return this.reports.cashCsv(org, this.actor(user), { from, to, operatorUserId: await this.operator(operatorUserId) });
  }
}
