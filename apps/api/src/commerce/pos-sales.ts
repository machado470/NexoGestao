import { Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { Org } from "../auth/decorators/org.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { User } from "../auth/decorators/user.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { localParts, safeTimeZone, zonedMidnight } from "../common/finance/receipt-ledger";
import { PrismaService } from "../prisma/prisma.service";
import { METHODS, type Viewer, isSupervisor, operatorNames, posOperators, posViewer, receiptNumber } from "./pos";
import { pagesOf } from "./purchases";
import { orderIdentifier } from "./sales-orders";

const PAGE_SIZE = 8;
export const POS_PERIODS = ["today", "yesterday", "7", "30", "all"] as const;
export const POS_SITUATIONS = ["returned", "pending"] as const;

export class PosSalesQueryDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(POS_PERIODS) period: (typeof POS_PERIODS)[number] = "today";
  @IsOptional() @IsIn(POS_SITUATIONS) situation?: (typeof POS_SITUATIONS)[number];
  @IsOptional() @IsUUID() operatorUserId?: string;
  /** Vendas de um caixa: vale para o caixa inteiro, em qualquer data. */
  @IsOptional() @IsUUID() sessionId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}

/** Meia-noite local de `days` dias atrás (no fuso da empresa, com horário de verão). */
export function localDayStart(now: Date, timeZone: string, days: number) {
  const { year, month, day } = localParts(now, timeZone);
  return zonedMidnight(year, month, day - days, timeZone);
}

const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
const utc = (instant: Date) => Prisma.sql`(${instant}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * Comercial · Lote 7 — as vendas do PDV, somente leitura. O operador vê as dos próprios caixas; o supervisor, as da
 * equipe. Reembolso a confirmar aparece separado e nunca como dinheiro devolvido.
 */
@Injectable()
export class PosSalesService {
  constructor(private readonly db: PrismaService) {}

  async list(orgId: string, viewer: Viewer, query: PosSalesQueryDto) {
    const supervisor = isSupervisor(viewer.role);
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true, timezone: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const zone = safeTimeZone(org.timezone), now = new Date();
    const operator = supervisor ? query.operatorUserId : viewer.userId;
    const text = query.q?.trim() ?? "", id = orderIdentifier(text);
    const scope = Prisma.join([
      Prisma.sql`o."orgId" = ${orgId} AND o.channel = 'POS' AND o.currency = ${org.currency}`,
      ...(query.sessionId ? [Prisma.sql`o."cashSessionId" = ${query.sessionId}`]
        : query.period === "all" ? []
        : query.period === "yesterday" ? [Prisma.sql`o."createdAt" >= ${utc(localDayStart(now, zone, 1))} AND o."createdAt" < ${utc(localDayStart(now, zone, 0))}`]
        : [Prisma.sql`o."createdAt" >= ${utc(localDayStart(now, zone, query.period === "today" ? 0 : Number(query.period) - 1))}`]),
      ...(operator ? [Prisma.sql`EXISTS (SELECT 1 FROM "CashRegisterSession" s WHERE s.id = o."cashSessionId" AND s."orgId" = o."orgId" AND s."operatorUserId" = ${operator})`] : []),
      // OFFSET 0 mantém a leitura pelos itens de cada venda do período; sem ele, o banco pode ler os itens da empresa inteira.
      ...(text ? [Prisma.sql`(${id ? Prisma.sql`o.id LIKE ${`${id}%`} OR` : Prisma.empty}
        EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = o."customerId" AND c."orgId" = o."orgId" AND c.name ILIKE ${like(text)} OFFSET 0)
        OR EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."salesOrderId" = o.id AND l."orgId" = o."orgId" AND (l.name ILIKE ${like(text)} OR l.sku ILIKE ${like(text)}) OFFSET 0))`] : []),
    ], " AND ");
    // Devoluções e reembolsos são poucos perto das vendas: os totais partem deles, e a página só confere as suas oito linhas.
    const returned = Prisma.sql`SELECT 1 FROM "SalesReturn" r WHERE r."orgId" = o."orgId" AND r."salesOrderId" = o.id`;
    const waiting = Prisma.sql`SELECT 1 FROM "PosRefund" w WHERE w."orgId" = o."orgId" AND w."salesOrderId" = o.id AND w.status = 'PENDING_CONFIRMATION'`;
    const only = query.situation ? Prisma.sql`AND EXISTS (${query.situation === "returned" ? returned : waiting})` : Prisma.empty;
    type Sum = { count: bigint; cents: bigint };
    const [[all], [back], [pending], rows, operators] = await Promise.all([
      this.db.$queryRaw<Sum[]>`SELECT count(*) AS count, coalesce(sum(o."totalCents"), 0)::bigint AS cents FROM "SalesOrder" o WHERE ${scope}`,
      this.db.$queryRaw<Sum[]>`
        SELECT count(DISTINCT x."salesOrderId") AS count, coalesce(sum(x."creditCents"), 0)::bigint AS cents
        FROM "SalesReturn" x JOIN "SalesOrder" o ON o.id = x."salesOrderId" AND o."orgId" = x."orgId" WHERE x."orgId" = ${orgId} AND ${scope}`,
      this.db.$queryRaw<Sum[]>`
        SELECT count(DISTINCT x."salesOrderId") AS count, coalesce(sum(x."amountCents"), 0)::bigint AS cents
        FROM "PosRefund" x JOIN "SalesOrder" o ON o.id = x."salesOrderId" AND o."orgId" = x."orgId" WHERE x."orgId" = ${orgId} AND x.status = 'PENDING_CONFIRMATION' AND ${scope}`,
      this.db.$queryRaw<Array<{ id: string; createdAt: Date; totalCents: number; customer: string | null; operatorUserId: string; open: boolean; returned: boolean; pending: boolean; methods: string[] | null }>>`
        SELECT o.id, o."createdAt", o."totalCents", c.name AS customer, s."operatorUserId", s.status = 'OPEN' AS open, EXISTS (${returned}) AS returned, EXISTS (${waiting}) AS pending,
               (SELECT array_agg(p.method::text) FROM "PosPayment" p WHERE p."salesOrderId" = o.id AND p."orgId" = o."orgId") AS methods
        FROM (SELECT o.id, o."orgId", o."createdAt", o."totalCents", o."customerId", o."cashSessionId" FROM "SalesOrder" o WHERE ${scope} ${only}
              ORDER BY o."createdAt" DESC, o.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(query.page - 1) * PAGE_SIZE}) o
        JOIN "CashRegisterSession" s ON s.id = o."cashSessionId" AND s."orgId" = o."orgId"
        LEFT JOIN "Customer" c ON c.id = o."customerId" AND c."orgId" = o."orgId"
        ORDER BY o."createdAt" DESC, o.id DESC`,
      supervisor ? posOperators(this.db, orgId) : [],
    ]);
    const names = await operatorNames(this.db, orgId, [...new Set(rows.map((row) => row.operatorUserId))]);
    const read = ({ count, cents }: Sum) => ({ count: Number(count), cents: Number(cents) });
    const totals = { all: read(all), returned: read(back), pending: read(pending) };
    const total = totals[query.situation ?? "all"].count;
    return {
      currency: org.currency, totals, total, page: query.page, pages: pagesOf(total, PAGE_SIZE), operators,
      items: rows.map((row) => ({
        id: row.id, receiptNumber: receiptNumber(row.id), createdAt: row.createdAt.toISOString(), totalCents: row.totalCents,
        customerName: row.customer, operatorName: names.get(row.operatorUserId) ?? null, returned: row.returned, pending: row.pending,
        // Fechamento cego: com o caixa aberto, o operador não recebe a forma de cada venda na lista.
        methods: supervisor || !row.open ? METHODS.filter((method) => row.methods?.includes(method)) : null,
      })),
    };
  }

  /** Uma venda com tudo que aconteceu com ela. O que ainda falta reembolsar vem calculado. */
  async detail(orgId: string, viewer: Viewer, id: string) {
    const supervisor = isSupervisor(viewer.role);
    const order = await this.db.salesOrder.findFirst({
      where: { id, orgId, channel: "POS", ...(supervisor ? {} : { cashSession: { operatorUserId: viewer.userId } }) },
      select: {
        id: true, createdAt: true, currency: true, subtotalCents: true, discountCents: true, totalCents: true,
        customer: { select: { name: true } }, cashSession: { select: { operatorUserId: true } },
        lines: { orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, sku: true, name: true, quantity: true, returnedQuantity: true, unitPriceCents: true } },
        posPayments: { select: { method: true, amountCents: true, tenderedCents: true, changeCents: true } },
        returns: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, createdAt: true, reason: true, creditCents: true, lines: { select: { orderLineId: true, quantity: true, condition: true } } } },
        posRefunds: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, salesReturnId: true, method: true, amountCents: true, status: true, createdAt: true, confirmedAt: true, confirmationRef: true, canceledAt: true, cancelReason: true } },
      },
    });
    if (!order?.cashSession) throw new NotFoundException("Venda do PDV não encontrada.");
    const names = await operatorNames(this.db, orgId, [order.cashSession.operatorUserId]);
    const nameOf = new Map(order.lines.map((l) => [l.id, l.name]));
    const refunded = (returnId: string) => order.posRefunds.filter((r) => r.salesReturnId === returnId && r.status !== "CANCELED").reduce((n, r) => n + r.amountCents, 0);
    return {
      id: order.id, receiptNumber: receiptNumber(order.id), createdAt: order.createdAt.toISOString(), currency: order.currency,
      customerName: order.customer?.name ?? null, operatorName: names.get(order.cashSession.operatorUserId) ?? null,
      subtotalCents: order.subtotalCents, discountCents: order.discountCents, totalCents: order.totalCents,
      lines: order.lines,
      payments: METHODS.flatMap((method) => order.posPayments.filter((p) => p.method === method)),
      returns: order.returns.map((r) => ({
        id: r.id, createdAt: r.createdAt.toISOString(), reason: r.reason, creditCents: r.creditCents,
        lines: r.lines.map((l) => ({ name: nameOf.get(l.orderLineId) ?? "", quantity: l.quantity, damaged: l.condition === "DAMAGED" })),
      })),
      // Os reembolsos de uma devolução têm o mesmo instante; a forma desempata, para a lista não mudar de ordem.
      refunds: [...order.posRefunds].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || METHODS.indexOf(a.method) - METHODS.indexOf(b.method)).map((r) => ({
        id: r.id, method: r.method, amountCents: r.amountCents, status: r.status, createdAt: r.createdAt.toISOString(),
        confirmedAt: r.confirmedAt?.toISOString() ?? null, confirmationRef: r.confirmationRef, canceledAt: r.canceledAt?.toISOString() ?? null, cancelReason: r.cancelReason,
      })),
      /** Devolvido e sem reembolso registrado: reembolso cancelado ou devolução anterior ao Lote 7. */
      unrefundedCents: order.returns.reduce((n, r) => n + Math.max(0, r.creditCents - refunded(r.id)), 0),
    };
  }
}

@Controller("commerce/pos/sales")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN", "MANAGER", "STAFF")
export class PosSalesController {
  constructor(private readonly service: PosSalesService) {}
  @Get() list(@Org() org: string, @User() user: any, @Query() query: PosSalesQueryDto) {
    return this.service.list(org, posViewer(user), query);
  }
  @Get(":id") detail(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.detail(org, posViewer(user), id);
  }
}
