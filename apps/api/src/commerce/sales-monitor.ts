import { Controller, Get, Injectable, NotFoundException, UseGuards } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { zonedDayBounds } from "../common/zoned-day";
import { keptCents } from "./commercial-insights";

export interface MonitorOrder {
  createdAt: Date;
  totalCents: number;
  customerId: string | null;
  units: number;
}

/** Local hour (0–23) of an instant in an IANA timezone. */
export function localHour(instant: Date, timeZone: string) {
  const hour = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" })
    .formatToParts(instant)
    .find((p) => p.type === "hour")!.value;
  return Number(hour) % 24;
}

export function summarize(orders: MonitorOrder[]) {
  const revenueCents = orders.reduce((sum, o) => sum + o.totalCents, 0);
  const identified = new Set(orders.filter((o) => o.customerId).map((o) => o.customerId));
  return {
    revenueCents,
    orders: orders.length,
    units: orders.reduce((sum, o) => sum + o.units, 0),
    identifiedBuyers: identified.size,
    anonymousOrders: orders.filter((o) => !o.customerId).length,
    // Integer cents, rounded half up; null when there is nothing to average (not zero).
    averageTicketCents: orders.length ? Math.floor((revenueCents * 2 + orders.length) / (orders.length * 2)) : null,
  };
}

/** Percent change rounded to one decimal; null without a comparison base (never a fake 0% or 100%). */
export function percentChange(current: number, base: number) {
  if (base <= 0) return null;
  return Math.round(((current - base) / base) * 1000) / 10;
}

/** Cumulative revenue per local hour (24 buckets). */
export function hourlySeries(orders: MonitorOrder[], timeZone: string) {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, revenueCents: 0, orders: 0 }));
  for (const order of orders) {
    const bucket = buckets[localHour(order.createdAt, timeZone)];
    bucket.revenueCents += order.totalCents;
    bucket.orders += 1;
  }
  return buckets;
}

/**
 * ECOM-14 — Monitor de vendas ao vivo (pedidos internos).
 * Origem: pedidos de venda não cancelados criados no dia civil da empresa, na moeda atual.
 * Comparação: ontem até o mesmo horário do dia. Devoluções do dia aparecem à parte (não abatidas).
 * Visitantes, cliques e conversão não existem nesta origem e são informados como indisponíveis.
 */
@Injectable()
export class SalesMonitorService {
  constructor(private readonly db: PrismaService) {}

  private async orders(orgId: string, currency: string, from: Date, to: Date) {
    const rows = await this.db.salesOrder.findMany({
      where: { orgId, currency, status: { not: "CANCELED" }, createdAt: { gte: from, lt: to } },
      select: {
        createdAt: true,
        totalCents: true,
        customerId: true,
        lines: { select: { quantity: true, canceledQuantity: true } },
        cancellations: { select: { valueCents: true } },
      },
    });
    return rows.map(({ lines, cancellations, ...row }) => ({
      ...row, totalCents: keptCents({ ...row, cancellations }), units: lines.reduce((sum, l) => sum + l.quantity - l.canceledQuantity, 0),
    }));
  }

  async monitor(orgId: string, now = new Date()) {
    const org = await this.db.organization.findUnique({
      where: { id: orgId },
      select: { currency: true, timezone: true },
    });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const today = zonedDayBounds(now, org.timezone);
    const yesterday = zonedDayBounds(new Date(today.start.getTime() - 1), org.timezone);
    const elapsed = now.getTime() - today.start.getTime();
    const sameTimeYesterday = new Date(Math.min(yesterday.end.getTime(), yesterday.start.getTime() + elapsed));
    const [todayOrders, yesterdayOrders, topLines, returns, otherCurrencyOrders] = await Promise.all([
      this.orders(orgId, org.currency, today.start, now),
      this.orders(orgId, org.currency, yesterday.start, yesterday.end),
      this.db.$queryRaw<Array<{ productId: string; sku: string; name: string; cents: bigint; units: bigint }>>`
        SELECT l."productId", l.sku, l.name, sum(l."unitPriceCents"::bigint * (l.quantity - l."canceledQuantity"))::bigint AS cents,
               sum(l.quantity - l."canceledQuantity")::bigint AS units
        FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id AND l."orgId" = o."orgId"
        WHERE o."orgId" = ${orgId} AND o.currency = ${org.currency} AND o.status <> 'CANCELED' AND o."createdAt" >= ${today.start} AND o."createdAt" < ${now}
        GROUP BY l."productId", l.sku, l.name
        HAVING sum(l.quantity - l."canceledQuantity") > 0
        ORDER BY cents DESC, l.sku LIMIT 5`,
      this.db.salesReturn.aggregate({
        where: { orgId, currency: org.currency, createdAt: { gte: today.start, lt: now } },
        _sum: { creditCents: true },
        _count: { _all: true },
      }),
      this.db.salesOrder.count({
        where: { orgId, currency: { not: org.currency }, status: { not: "CANCELED" }, createdAt: { gte: today.start, lt: now } },
      }),
    ]);
    const yesterdayUntilNow = yesterdayOrders.filter((o) => o.createdAt < sameTimeYesterday);
    const todaySummary = summarize(todayOrders);
    const yesterdaySummary = summarize(yesterdayUntilNow);
    const todaySeries = hourlySeries(todayOrders, org.timezone);
    const yesterdaySeries = hourlySeries(yesterdayOrders, org.timezone);
    return {
      currency: org.currency,
      timezone: org.timezone,
      generatedAt: now.toISOString(),
      day: { start: today.start.toISOString(), end: today.end.toISOString() },
      source: "Pedidos de venda internos não cancelados, pela data de registro",
      today: todaySummary,
      yesterdayUntilSameTime: yesterdaySummary,
      yesterdayFullDay: summarize(yesterdayOrders),
      comparison: {
        revenuePct: percentChange(todaySummary.revenueCents, yesterdaySummary.revenueCents),
        ordersPct: percentChange(todaySummary.orders, yesterdaySummary.orders),
      },
      hourly: todaySeries.map((bucket, hour) => ({
        hour,
        todayRevenueCents: bucket.revenueCents,
        todayOrders: bucket.orders,
        yesterdayRevenueCents: yesterdaySeries[hour].revenueCents,
        yesterdayOrders: yesterdaySeries[hour].orders,
      })),
      currentHour: localHour(now, org.timezone),
      topProducts: topLines.map((line, index) => ({
        rank: index + 1,
        productId: line.productId,
        sku: line.sku,
        name: line.name,
        revenueCents: Number(line.cents),
        units: Number(line.units),
      })),
      returnsToday: { count: returns._count._all, creditCents: returns._sum.creditCents ?? 0 },
      excludedOtherCurrencyOrders: otherCurrencyOrders,
      unavailable: ["visitantes", "cliques", "conversão"],
    };
  }
}

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class SalesMonitorController {
  constructor(private readonly service: SalesMonitorService) {}
  @Get("sales-monitor") monitor(@Org() org: string) {
    return this.service.monitor(org);
  }
}
