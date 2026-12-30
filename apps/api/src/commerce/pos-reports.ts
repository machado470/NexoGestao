import { BadRequestException, Controller, Get, Injectable, NotFoundException, ParseUUIDPipe, Query, UnauthorizedException, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { csvRow } from "../common/csv";
import { localDateRange, localDateTime, safeTimeZone } from "../common/finance/receipt-ledger";
import { METHODS, operatorNames, posOperators } from "./pos";
import { localDayStart } from "./pos-sales";
import { pagesOf } from "./purchases";

export const CASH_REPORT_MAX_DAYS = 92;
const TEAM_PAGE = 8;
const CSV_MAX_SESSIONS = 5_000;
const METHOD_LABEL: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };
const decimal = (cents: number) => Number(`${cents < 0 ? "-" : ""}${Math.trunc(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`);

export class CashTeamDto {
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90]) days: 7 | 30 | 90 = 7;
  @IsOptional() @IsIn(["open", "difference"]) situation?: "open" | "difference";
  @IsOptional() @IsUUID() operatorUserId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}

type SessionRow = {
  id: string; operatorUserId: string; status: string; currency: string; openedAt: Date; closedAt: Date | null;
  openingCashCents: number; expectedCashCents: number | null; countedCashCents: number | null; differenceCents: number | null;
};
/**
 * Comercial · Lote 7 and §31 — the team's cash registers and their spreadsheet, read-only.
 * - Closing figures (expected, counted, difference) are the immutable ones recorded by the close. For an OPEN register
 *   nothing that reveals the expected cash is returned, to anyone: the count comes first.
 * - Each session keeps its own currency; nothing is converted.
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

  /** Os caixas da equipe: abertos primeiro (inclusive os esquecidos, de qualquer data), depois os do período. */
  async team(orgId: string, query: CashTeamDto) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { timezone: true, currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const zone = safeTimeZone(org.timezone), now = new Date();
    const at = (days: number) => Prisma.sql`(${localDayStart(now, zone, days)}::timestamptz AT TIME ZONE 'UTC')`;
    const mine = query.operatorUserId ? Prisma.sql`AND s."operatorUserId" = ${query.operatorUserId}` : Prisma.empty;
    const scope = Prisma.sql`
      FROM "CashRegisterSession" s
      WHERE s."orgId" = ${orgId} AND s.currency = ${org.currency} AND (s.status = 'OPEN' OR s."openedAt" >= ${at(query.days - 1)}) ${mine}`;
    const only = query.situation === "open" ? Prisma.sql`AND s.status = 'OPEN'` : query.situation === "difference" ? Prisma.sql`AND s."differenceCents" <> 0` : Prisma.empty;
    const [[sum], [sold], [waiting], sessions, operators] = await Promise.all([
      this.db.$queryRaw<Array<Record<"count" | "open" | "stale" | "different" | "difference", bigint>>>`
        SELECT count(*) AS count, count(*) FILTER (WHERE s.status = 'OPEN') AS open, count(*) FILTER (WHERE s.status = 'OPEN' AND s."openedAt" < ${at(0)}) AS stale,
               count(*) FILTER (WHERE s."differenceCents" <> 0) AS different, coalesce(sum(s."differenceCents"), 0)::bigint AS difference ${scope}`,
      this.db.$queryRaw<Array<{ cents: bigint }>>`
        SELECT coalesce(sum(o."totalCents"), 0)::bigint AS cents FROM "SalesOrder" o
        JOIN (SELECT s.id, s."openedAt" ${scope}) x ON x.id = o."cashSessionId"
        WHERE o."orgId" = ${orgId} AND o.channel = 'POS' AND o."createdAt" >= (SELECT min(s."openedAt") - interval '1 minute' ${scope})`,
      this.db.$queryRaw<Array<{ count: bigint; cents: bigint }>>`
        SELECT count(*) AS count, coalesce(sum(r."amountCents"), 0)::bigint AS cents FROM "PosRefund" r
        JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" AND o.currency = ${org.currency}
        WHERE r."orgId" = ${orgId} AND r.status = 'PENDING_CONFIRMATION'`,
      this.db.$queryRaw<Array<SessionRow>>`
        SELECT s.id, s."operatorUserId", s.status::text AS status, s.currency, s."openedAt", s."closedAt", s."openingCashCents", s."expectedCashCents", s."countedCashCents", s."differenceCents"
        ${scope} ${only}
        ORDER BY s.status = 'OPEN' DESC, CASE WHEN s.status = 'OPEN' THEN s."openedAt" END, s."openedAt" DESC, s.id DESC
        LIMIT ${TEAM_PAGE} OFFSET ${(query.page - 1) * TEAM_PAGE}`,
      posOperators(this.db, orgId),
    ]);
    const { sales } = await this.salesOf(orgId, sessions);
    const names = new Map(operators.map((o) => [o.id, o.name]));
    const totals = {
      all: { count: Number(sum.count), soldCents: Number(sold.cents) },
      open: { count: Number(sum.open), stale: Number(sum.stale) },
      difference: { count: Number(sum.different), cents: Number(sum.difference) },
    };
    const total = totals[query.situation ?? "all"].count;
    return {
      currency: org.currency, totals, pendingRefunds: { count: Number(waiting.count), cents: Number(waiting.cents) }, operators,
      total, page: query.page, pages: pagesOf(total, TEAM_PAGE),
      items: sessions.map((s) => {
        const own = sales.find((x) => x.sid === s.id);
        return {
          id: s.id, status: s.status, operatorUserId: s.operatorUserId, operatorName: names.get(s.operatorUserId) ?? null, currency: s.currency,
          openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null, stale: s.status === "OPEN" && s.openedAt < localDayStart(now, zone, 0),
          salesCount: Number(own?.count ?? 0), totalSoldCents: Number(own?.total ?? 0),
          expectedCashCents: s.expectedCashCents, countedCashCents: s.countedCashCents, differenceCents: s.differenceCents,
        };
      }),
    };
  }

  /** Vendas por caixa. A data de abertura limita a leitura às vendas que podem ser daqueles caixas. */
  private async salesOf(orgId: string, sessions: SessionRow[]) {
    if (!sessions.length) return { sales: [] };
    const since = new Date(Math.min(...sessions.map((s) => s.openedAt.getTime())) - 60_000);
    const sales = await this.db.$queryRaw<Array<{ sid: string; count: bigint; total: bigint }>>`
      SELECT "cashSessionId" AS sid, COUNT(*) AS count, COALESCE(SUM("totalCents"), 0)::bigint AS total FROM "SalesOrder"
      WHERE "orgId" = ${orgId} AND "createdAt" >= (${since}::timestamptz AT TIME ZONE 'UTC') AND "cashSessionId" = ANY(${sessions.map((s) => s.id)}::text[]) GROUP BY 1`;
    return { sales };
  }

  /** Everything else of each session, one grouped query per document type (no query per session). */
  private async figures(orgId: string, sessions: SessionRow[]) {
    const ids = sessions.map((s) => s.id);
    if (!ids.length) return { sales: [], payments: [], movements: [], cashRefunds: [], refundsOnSales: [] };
    const [{ sales }, payments, movements, cashRefunds, refundsOnSales] = await Promise.all([
      this.salesOf(orgId, sessions),
      this.db.$queryRaw<Array<{ sid: string; method: string; amount: bigint; change: bigint }>>`
        SELECT "sessionId" AS sid, method::text AS method, COALESCE(SUM("amountCents"), 0)::bigint AS amount, COALESCE(SUM("changeCents"), 0)::bigint AS change
        FROM "PosPayment" WHERE "orgId" = ${orgId} AND "sessionId" = ANY(${ids}::text[]) GROUP BY 1, 2`,
      this.db.$queryRaw<Array<{ sid: string; kind: string; target: string | null; amount: bigint }>>`
        SELECT m."sessionId" AS sid, m.kind::text AS kind, t.kind::text AS target, COALESCE(SUM(m."amountCents"), 0)::bigint AS amount
        FROM "CashMovement" m LEFT JOIN "CashMovement" t ON t.id = m."reversesMovementId" AND t."orgId" = m."orgId"
        WHERE m."orgId" = ${orgId} AND m."sessionId" = ANY(${ids}::text[]) GROUP BY 1, 2, 3`,
      this.db.$queryRaw<Array<{ sid: string; amount: bigint }>>`
        SELECT "sessionId" AS sid, COALESCE(SUM("amountCents"), 0)::bigint AS amount FROM "PosRefund"
        WHERE "orgId" = ${orgId} AND method = 'CASH' AND status <> 'CANCELED' AND "sessionId" = ANY(${ids}::text[]) GROUP BY 1`,
      this.db.$queryRaw<Array<{ sid: string; status: string; amount: bigint }>>`
        SELECT o."cashSessionId" AS sid, r.status::text AS status, COALESCE(SUM(r."amountCents"), 0)::bigint AS amount
        FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND o."cashSessionId" = ANY(${ids}::text[]) GROUP BY 1, 2`,
    ]);
    return { sales, payments, movements, cashRefunds, refundsOnSales };
  }

  /** Planilha dos caixas abertos no período (até 92 dias), registrada na Auditoria. */
  async cashCsv(orgId: string, actorUserId: string, q: { from?: string; to?: string; operatorUserId?: string }) {
    const r = await this.range(orgId, q.from, q.to);
    const rows = await this.sessions(orgId, r.gte, r.lt, q.operatorUserId);
    if (rows.length > CSV_MAX_SESSIONS) throw new BadRequestException(`O período tem ${rows.length} caixas; o limite por arquivo é ${CSV_MAX_SESSIONS}. Reduza o intervalo.`);
    const f = await this.figures(orgId, rows);
    const names = await operatorNames(this.db, orgId, [...new Set(rows.map((s) => s.operatorUserId))]);
    const sum = <T extends { sid: string; amount: bigint }>(list: T[], id: string, match: (row: T) => boolean = () => true) =>
      decimal(list.filter((x) => x.sid === id && match(x)).reduce((n, x) => n + Number(x.amount), 0));
    const lines = [csvRow([
      "Operador", "Moeda", "Situação", "Abertura (fuso da empresa)", "Fechamento", "Vendas", "Total vendido", ...METHODS.map((m) => `Recebido ${METHOD_LABEL[m]}`),
      "Troco", "Fundo de abertura", "Suprimentos", "Sangrias", "Estornos de suprimento", "Estornos de sangria", "Reembolsos em dinheiro",
      "Reembolsos confirmados das vendas", "Reembolsos pendentes das vendas", "Esperado", "Contado", "Diferença", "Sessão ID",
    ])];
    for (const s of rows) {
      // Caixa aberto: o que revelaria o esperado na gaveta fica em branco até o fechamento.
      const closed = s.status === "CLOSED", own = f.sales.find((x) => x.sid === s.id);
      const moved = (kind: string, target?: string) => sum(f.movements, s.id, (m) => m.kind === kind && (target === undefined || m.target === target));
      const refunds = (status: string) => sum(f.refundsOnSales, s.id, (x) => x.status === status);
      lines.push(csvRow([
        names.get(s.operatorUserId) ?? s.operatorUserId, s.currency, closed ? "Fechada" : "Aberta", localDateTime(s.openedAt, r.timeZone),
        s.closedAt ? localDateTime(s.closedAt, r.timeZone) : "", Number(own?.count ?? 0), decimal(Number(own?.total ?? 0)),
        ...METHODS.map((method) => (method === "CASH" && !closed ? "" : sum(f.payments, s.id, (p) => p.method === method))),
        closed ? decimal(f.payments.filter((p) => p.sid === s.id).reduce((n, p) => n + Number(p.change), 0)) : "",
        decimal(s.openingCashCents), moved("SUPPLY"), moved("WITHDRAWAL"), moved("REVERSAL", "SUPPLY"), moved("REVERSAL", "WITHDRAWAL"),
        closed ? sum(f.cashRefunds, s.id) : "", closed ? refunds("CONFIRMED") : "", refunds("PENDING_CONFIRMATION"),
        closed ? decimal(s.expectedCashCents ?? 0) : "", closed ? decimal(s.countedCashCents ?? 0) : "", closed ? decimal(s.differenceCents ?? 0) : "", s.id,
      ]));
    }
    await this.db.auditEvent.create({
      data: { orgId, actorUserId, action: "CASH_REPORT_EXPORTED", entityType: "CashRegisterSession", entityId: orgId, context: `${r.from} a ${r.to}`, metadata: { rows: rows.length, operatorUserId: q.operatorUserId ?? null, format: "csv" } },
    });
    return { filename: `caixa-${r.from}_a_${r.to}.csv`, rows: rows.length, csv: "﻿" + lines.join("\r\n") + "\r\n" };
  }
}

@Controller("commerce/pos")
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
  @Get("sessions") team(@Org() org: string, @Query() query: CashTeamDto) {
    return this.reports.team(org, query);
  }
  @Get("reports/cash/export") async cashCsv(@Org() org: string, @User() user: any, @Query("from") from?: string, @Query("to") to?: string, @Query("operatorUserId") operatorUserId?: string) {
    return this.reports.cashCsv(org, this.actor(user), { from, to, operatorUserId: await this.operator(operatorUserId) });
  }
}
