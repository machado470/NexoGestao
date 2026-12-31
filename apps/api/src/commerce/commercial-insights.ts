import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { zonedMonthBounds } from "../common/zoned-month";
import { percentChange, serializeWindow, todayVsYesterday } from "../common/equivalent-periods";
import { SalesOrdersService } from "./sales-orders";

/** Valor do pedido sem os itens cancelados. Devoluções não entram aqui: elas têm indicador próprio. */
export const keptCents = (order: { totalCents: number; cancellations: Array<{ valueCents: number }> }) =>
  order.cancellations.reduce((cents, item) => cents - item.valueCents, order.totalCents);

/** Civil date (YYYY-MM-DD) of an instant in an IANA timezone. */
export function localDate(instant: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** Days of a civil month (YYYY-MM), as YYYY-MM-DD strings. */
export function monthDays(month: string) {
  const [year, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** Inventory value at cost; raw materials keep quantities in thousandths of the unit. */
export function stockValueCents(quantity: number, costCents: number, rawMaterial: boolean) {
  const value = BigInt(quantity) * BigInt(costCents);
  return Number(rawMaterial ? (value + 500n) / 1000n : value);
}

/**
 * ECOM-16 — Indicadores comerciais do mês civil da empresa, cada um com sua própria data de referência:
 * - registradas: pedidos não cancelados por `createdAt`;
 * - canceladas: por `canceledAt`;
 * - expedidas: pedidos concluídos por `fulfilledAt`; envios (parciais ou totais) à parte por `shippedAt`;
 * - recebidas: pagamentos (`Payment.paidAt`) de cobranças originadas de pedidos de venda, e estornos à parte;
 * - devolvidas: devoluções por `createdAt`, com unidades vendáveis × avariadas;
 * - compras recebidas: recebimentos (`PurchaseReceipt.createdAt`).
 * Estoque é uma fotografia do momento (não do mês). Somente a moeda atual da empresa entra nos totais.
 * Dias ainda não ocorridos do mês corrente vêm como `null` (não zero).
 */
@Injectable()
export class CommercialInsightsService {
  constructor(
    private readonly db: PrismaService,
    private readonly salesOrders: SalesOrdersService,
  ) {}

  async insights(orgId: string, month?: string, now = new Date()) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true, timezone: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    let range: ReturnType<typeof zonedMonthBounds>;
    try {
      range = zonedMonthBounds(org.timezone, month, now);
    } catch {
      throw new BadRequestException("Mês inválido. Use AAAA-MM.");
    }
    const { currency, timezone } = org;
    const period = { gte: range.start, lt: range.end };
    const [registered, canceled, shipped, payments, refunds, returns, receipts, products, otherCurrency, abc, shipmentUnits, shipmentCount] = await Promise.all([
      this.db.salesOrder.findMany({
        where: { orgId, currency, status: { not: "CANCELED" }, createdAt: period },
        select: { createdAt: true, totalCents: true, cancellations: { select: { valueCents: true } } },
      }),
      this.db.salesOrder.aggregate({ where: { orgId, currency, canceledAt: period }, _count: { _all: true }, _sum: { totalCents: true } }),
      this.db.salesOrder.findMany({
        where: { orgId, currency, status: "FULFILLED", fulfilledAt: period },
        select: { fulfilledAt: true, totalCents: true, cancellations: { select: { valueCents: true } }, lines: { select: { quantity: true, canceledQuantity: true } } },
      }),
      this.db.payment.aggregate({
        where: { orgId, paidAt: period, charge: { orgId, currency, salesOrderId: { not: null } } },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      this.db.paymentRefund.aggregate({
        where: { orgId, currency, refundedAt: period, reversedAt: null, payment: { charge: { salesOrderId: { not: null } } } },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      this.db.salesReturn.findMany({
        where: { orgId, currency, createdAt: period },
        select: { creditCents: true, lines: { select: { quantity: true, condition: true } } },
      }),
      this.db.purchaseReceipt.aggregate({
        where: { orgId, createdAt: period, purchaseOrder: { orgId, currency } },
        _count: { _all: true },
        _sum: { valueCents: true },
      }),
      this.db.inventoryProduct.findMany({
        where: { orgId, currency, kind: { in: ["SIMPLE", "VARIANT", "RAW_MATERIAL"] } },
        select: { kind: true, onHand: true, reservedQuantity: true, damagedQuantity: true, minQuantity: true, costCents: true },
      }),
      this.db.salesOrder.count({ where: { orgId, currency: { not: currency }, createdAt: period } }),
      this.salesOrders.abc(orgId, { month: range.month, metric: "revenue" }),
      this.db.shipmentLine.aggregate({
        where: { orgId, shipment: { orgId, shippedAt: period, salesOrder: { orgId, currency } } },
        _sum: { quantity: true },
      }),
      this.db.shipment.count({ where: { orgId, shippedAt: period, salesOrder: { orgId, currency } } }),
    ]);

    // V5: today until now vs. yesterday until the same time of day, in the organization's timezone.
    const todayPeriods = todayVsYesterday(now, timezone);
    const registeredIn = async (window: { from: Date; to: Date }) => {
      const where: Prisma.SalesOrderWhereInput = { orgId, currency, status: { not: "CANCELED" }, createdAt: { gte: window.from, lt: window.to } };
      const [orders, items] = await Promise.all([
        this.db.salesOrder.aggregate({ where, _count: { _all: true }, _sum: { totalCents: true } }),
        this.db.salesOrderCancellation.aggregate({ where: { orgId, salesOrder: where }, _sum: { valueCents: true } }),
      ]);
      return { orders: orders._count._all, cents: (orders._sum.totalCents ?? 0) - (items._sum.valueCents ?? 0) };
    };
    const [{ orders: todayOrders, cents: todayCents }, { orders: previousOrders, cents: previousCents }] =
      await Promise.all([registeredIn(todayPeriods.current), registeredIn(todayPeriods.previous)]);

    const today = localDate(now, timezone);
    const days = monthDays(range.month);
    const series = new Map(days.map((d) => [d, { registeredCents: 0, registeredOrders: 0, shippedCents: 0, shippedOrders: 0 }]));
    for (const o of registered) {
      const day = series.get(localDate(o.createdAt, timezone));
      if (day) { day.registeredCents += keptCents(o); day.registeredOrders += 1; }
    }
    for (const o of shipped) {
      const day = series.get(localDate(o.fulfilledAt!, timezone));
      if (day) { day.shippedCents += keptCents(o); day.shippedOrders += 1; }
    }
    const returnUnits = { sellable: 0, damaged: 0 };
    for (const r of returns) for (const l of r.lines) returnUnits[l.condition === "SELLABLE" ? "sellable" : "damaged"] += l.quantity;

    const stock = { sellableValueCents: 0, damagedValueCents: 0, reservedUnits: 0, damagedUnits: 0, belowMinimum: 0, products: products.length };
    for (const p of products) {
      const raw = p.kind === "RAW_MATERIAL";
      stock.sellableValueCents += stockValueCents(p.onHand, p.costCents, raw);
      stock.damagedValueCents += stockValueCents(p.damagedQuantity, p.costCents, raw);
      if (!raw) { stock.reservedUnits += p.reservedQuantity; stock.damagedUnits += p.damagedQuantity; }
      if (p.minQuantity > 0 && p.onHand - p.reservedQuantity < p.minQuantity) stock.belowMinimum += 1;
    }
    const classes = { A: 0, B: 0, C: 0 };
    for (const row of abc.rows) if (row.abcClass) classes[row.abcClass] += 1;

    return {
      month: range.month,
      timezone,
      currency,
      generatedAt: now.toISOString(),
      definitions: {
        registered: "Pedidos não cancelados pela data de registro",
        shipped: "Pedidos expedidos pela data de expedição",
        shipments: "Envios (parciais ou totais) pela data do envio; um pedido pode ter vários envios",
        received: "Pagamentos de cobranças de pedidos de venda pela data do pagamento",
        returned: "Devoluções pela data de registro; crédito sugerido, sem movimentação financeira automática",
        stock: "Fotografia atual do estoque ao custo registrado, fora do recorte do mês",
      },
      registered: { orders: registered.length, totalCents: registered.reduce((s, o) => s + keptCents(o), 0) },
      canceled: { orders: canceled._count._all, totalCents: canceled._sum.totalCents ?? 0 },
      shipped: {
        orders: shipped.length,
        totalCents: shipped.reduce((s, o) => s + keptCents(o), 0),
        units: shipped.reduce((s, o) => s + o.lines.reduce((u, l) => u + l.quantity - l.canceledQuantity, 0), 0),
      },
      shipments: { shipments: shipmentCount, units: shipmentUnits._sum.quantity ?? 0 },
      received: {
        payments: payments._count._all,
        totalCents: payments._sum.amountCents ?? 0,
        refunds: refunds._count._all,
        refundedCents: refunds._sum.amountCents ?? 0,
      },
      returned: {
        returns: returns.length,
        creditCents: returns.reduce((s, r) => s + r.creditCents, 0),
        sellableUnits: returnUnits.sellable,
        damagedUnits: returnUnits.damaged,
      },
      purchasesReceived: { receipts: receipts._count._all, valueCents: receipts._sum.valueCents ?? 0 },
      daily: days.map((date) => {
        const value = series.get(date)!;
        const future = date > today;
        return {
          date,
          registeredCents: future ? null : value.registeredCents,
          registeredOrders: future ? null : value.registeredOrders,
          shippedCents: future ? null : value.shippedCents,
          shippedOrders: future ? null : value.shippedOrders,
        };
      }),
      stock,
      today: {
        basis: "today_until_now_vs_yesterday_same_time",
        ...serializeWindow(todayPeriods.current),
        orders: todayOrders,
        totalCents: todayCents,
        previous: { ...serializeWindow(todayPeriods.previous), orders: previousOrders, totalCents: previousCents },
        ordersChangePct: percentChange(todayOrders, previousOrders),
        totalChangePct: percentChange(todayCents, previousCents),
      },
      abc: { metric: abc.metric, totalCents: abc.total, classes, top: abc.rows.slice(0, 5).filter((r) => r.abcClass) },
      excludedOtherCurrencyOrders: otherCurrency,
      unavailable: ["canais externos", "metas", "visitantes e conversão"],
    };
  }
}

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class CommercialInsightsController {
  constructor(private readonly service: CommercialInsightsService) {}
  @Get("insights") insights(@Org() org: string, @Query("month") month?: string) {
    if (month !== undefined && !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException("Mês inválido. Use AAAA-MM.");
    }
    return this.service.insights(org, month);
  }
}
