import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from "class-validator";
import { Prisma } from "@prisma/client";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { Org } from "../auth/decorators/org.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { percentChange } from "../common/equivalent-periods";
import { zonedMonthBounds } from "../common/zoned-month";
import { PrismaService } from "../prisma/prisma.service";
import { localDate, monthDays } from "./commercial-insights";
import { pagesOf } from "./purchases";

const PAGE_SIZE = 8;
const TOP_PRODUCTS = 5;
export const INDICATORS = ["registered", "shipped", "received", "returned"] as const;
export type Indicator = (typeof INDICATORS)[number];
const CHANNELS = ["orders", "pos"] as const;
const MONTH = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;

export class IndicatorsMonthDto {
  @IsOptional() @Matches(MONTH, { message: "Mês inválido. Use AAAA-MM." }) month?: string;
  @IsOptional() @IsIn(CHANNELS) channel?: (typeof CHANNELS)[number];
}
export class IndicatorRecordsDto extends IndicatorsMonthDto {
  @IsIn(INDICATORS) metric!: Indicator;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(31) day?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}

type Scope = { start: Date; end: Date } | { orderId: string };
type Tenant = { orgId: string; currency: string };
type Entry = {
  metric: Indicator; kind: string; id: string; orderId: string; at: Date; cents: bigint; gross: bigint; units: number | null; method: string | null; chargeId: string | null;
};

const utc = (instant: Date) => Prisma.sql`(${instant}::timestamptz AT TIME ZONE 'UTC')`;
/** Um mês pela data do fato, ou tudo que aconteceu com um pedido. */
const within = (scope: Scope, at: Prisma.Sql, order: Prisma.Sql) =>
  "orderId" in scope ? Prisma.sql`${order} = ${scope.orderId}` : Prisma.sql`${at} >= ${utc(scope.start)} AND ${at} < ${utc(scope.end)}`;
const localDay = (at: Prisma.Sql, timezone: string) => Prisma.sql`to_char((${at} AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;
const ofChannel = (channel: IndicatorsMonthDto["channel"]) =>
  channel === "pos" ? Prisma.sql`AND o.channel = 'POS'` : channel === "orders" ? Prisma.sql`AND o.channel <> 'POS'` : Prisma.empty;

/** Itens cancelados por pedido: quanto saiu do valor e quanto eles valiam pelo preço, antes do desconto. */
const canceled = (orgId: string) => Prisma.sql`
  SELECT c."salesOrderId" AS "orderId", sum(cl."valueCents")::numeric AS cents, sum(cl.quantity::numeric * l."unitPriceCents") AS gross
  FROM "SalesOrderCancellation" c
  JOIN "SalesOrderCancellationLine" cl ON cl."cancellationId" = c.id AND cl."orgId" = c."orgId"
  JOIN "SalesOrderLine" l ON l.id = cl."orderLineId" AND l."orgId" = c."orgId"
  WHERE c."orgId" = ${orgId} GROUP BY c."salesOrderId"`;

/**
 * Peças que saíram, cada uma com a sua parte do valor dos itens (itens − desconto − cancelado). O valor é acumulado na
 * ordem em que as peças saíram e arredondado uma vez por passo: a última recebe os centavos restantes, e a soma fecha.
 * Um pedido concluído sem registro de envio (anterior a 02/12/2026) entra pela data de conclusão, com ele mesmo como origem.
 */
function pieces({ orgId, currency }: Tenant, scope: Scope) {
  return Prisma.sql`
    SELECT q.kind, q.id, q."orderId", q.at, q."productId", q.quantity, q.gross,
           CASE WHEN q.goods > 0
             THEN div(2 * q.net * q.upto + q.goods - 1, 2 * q.goods) - div(2 * q.net * (q.upto - q.gross) + q.goods - 1, 2 * q.goods)
             ELSE 0 END AS cents
    FROM (
      SELECT p.*, sum(p.gross) OVER (PARTITION BY p."orderId" ORDER BY p.at, p.id, p.piece ROWS UNBOUNDED PRECEDING) AS upto
      FROM (
        SELECT 'SHIPMENT' AS kind, s.id, s."salesOrderId" AS "orderId", s."shippedAt" AS at, sl.id AS piece, l."productId", sl.quantity,
               sl.quantity::numeric * l."unitPriceCents" AS gross, o."subtotalCents" - COALESCE(x.gross, 0) AS goods,
               o."subtotalCents"::numeric - o."discountCents" - COALESCE(x.cents, 0) AS net
        FROM "Shipment" s
        JOIN "SalesOrder" o ON o.id = s."salesOrderId" AND o."orgId" = s."orgId" AND o.currency = ${currency}
        LEFT JOIN (${canceled(orgId)}) x ON x."orderId" = o.id
        JOIN "ShipmentLine" sl ON sl."shipmentId" = s.id AND sl."orgId" = s."orgId"
        JOIN "SalesOrderLine" l ON l.id = sl."orderLineId" AND l."orgId" = s."orgId"
        WHERE s."orgId" = ${orgId} AND s."salesOrderId" IN (
          SELECT m."salesOrderId" FROM "Shipment" m WHERE m."orgId" = ${orgId} AND ${within(scope, Prisma.sql`m."shippedAt"`, Prisma.sql`m."salesOrderId"`)}
        )
        UNION ALL
        SELECT CASE WHEN o.channel = 'POS' THEN 'POS_SALE' ELSE 'ORDER' END, o.id, o.id, o."fulfilledAt", l.id, l."productId", l.quantity,
               l.quantity::numeric * l."unitPriceCents", o."subtotalCents"::numeric, o."subtotalCents"::numeric - o."discountCents"
        FROM "SalesOrder" o
        JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id AND l."orgId" = o."orgId"
        WHERE o."orgId" = ${orgId} AND o.currency = ${currency} AND o.status = 'FULFILLED' AND ${within(scope, Prisma.sql`o."fulfilledAt"`, Prisma.sql`o.id`)}
          AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."salesOrderId" = o.id AND s."orgId" = o."orgId")
      ) p
    ) q
    WHERE ${within(scope, Prisma.sql`q.at`, Prisma.sql`q."orderId"`)}`;
}

/** Comercial · Lote 6. Uma única definição por indicador: o total, os dias, a lista e o detalhe saem dela. */
function entries(tenant: Tenant, metric: Indicator, scope: Scope): Prisma.Sql {
  const { orgId, currency } = tenant;
  if (metric === "registered")
    return Prisma.sql`
      SELECT 'registered' AS metric, CASE WHEN o.channel = 'POS' THEN 'POS_SALE' ELSE 'ORDER' END AS kind, o.id, o.id AS "orderId", o."createdAt" AS at,
             (o."totalCents" - COALESCE(x.cents, 0))::bigint AS cents, (o."subtotalCents" - COALESCE(x.gross, 0))::bigint AS gross, NULL::int AS units, NULL::text AS method, NULL::text AS "chargeId"
      FROM "SalesOrder" o LEFT JOIN (${canceled(orgId)}) x ON x."orderId" = o.id
      WHERE o."orgId" = ${orgId} AND o.currency = ${currency} AND o.status <> 'CANCELED' AND ${within(scope, Prisma.sql`o."createdAt"`, Prisma.sql`o.id`)}`;
  if (metric === "shipped")
    return Prisma.sql`
      SELECT 'shipped' AS metric, x.kind, x.id, x."orderId", x.at, sum(x.cents)::bigint AS cents, sum(x.gross)::bigint AS gross, sum(x.quantity)::int AS units,
             NULL::text AS method, NULL::text AS "chargeId"
      FROM (${pieces(tenant, scope)}) x GROUP BY x.kind, x.id, x."orderId", x.at`;
  if (metric === "returned")
    return Prisma.sql`
      SELECT 'returned' AS metric, 'RETURN' AS kind, r.id, r."salesOrderId" AS "orderId", r."createdAt" AS at, r."creditCents"::bigint AS cents,
             0::bigint AS gross, NULL::int AS units, NULL::text AS method, NULL::text AS "chargeId"
      FROM "SalesReturn" r
      WHERE r."orgId" = ${orgId} AND r.currency = ${currency} AND ${within(scope, Prisma.sql`r."createdAt"`, Prisma.sql`r."salesOrderId"`)}`;
  // Uma venda do PDV é recebida no caixa e não gera cobrança; o canal separa os dois caminhos, e nenhuma venda soma duas vezes.
  // Estorno só entra quando efetivado: no PDV, confirmado; na cobrança, sem reversão.
  return Prisma.sql`
    SELECT 'received' AS metric, m.kind, m.id, m."orderId", m.at, m.cents, 0::bigint AS gross, NULL::int AS units, m.method, m."chargeId"
    FROM (
      SELECT 'PAYMENT' AS kind, p.id, c."salesOrderId" AS "orderId", p."paidAt" AS at, p."amountCents"::bigint AS cents, p.method::text AS method, c.id AS "chargeId"
      FROM "Payment" p
      JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId" AND c.currency = ${currency}
      JOIN "SalesOrder" o ON o.id = c."salesOrderId" AND o."orgId" = c."orgId" AND o.channel <> 'POS'
      WHERE p."orgId" = ${orgId} AND ${within(scope, Prisma.sql`p."paidAt"`, Prisma.sql`c."salesOrderId"`)}
      UNION ALL
      SELECT 'REFUND', r.id, c."salesOrderId", r."refundedAt", -r."amountCents"::bigint, p.method::text, c.id
      FROM "PaymentRefund" r
      JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId"
      JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
      JOIN "SalesOrder" o ON o.id = c."salesOrderId" AND o."orgId" = c."orgId" AND o.channel <> 'POS'
      WHERE r."orgId" = ${orgId} AND r.currency = ${currency} AND r."reversedAt" IS NULL AND ${within(scope, Prisma.sql`r."refundedAt"`, Prisma.sql`c."salesOrderId"`)}
      UNION ALL
      SELECT 'POS_PAYMENT', p.id, p."salesOrderId", p."createdAt", p."amountCents"::bigint, p.method::text, NULL
      FROM "PosPayment" p
      JOIN "SalesOrder" o ON o.id = p."salesOrderId" AND o."orgId" = p."orgId" AND o.channel = 'POS' AND o.currency = ${currency}
      WHERE p."orgId" = ${orgId} AND ${within(scope, Prisma.sql`p."createdAt"`, Prisma.sql`p."salesOrderId"`)}
      UNION ALL
      SELECT 'POS_REFUND', r.id, r."salesOrderId", r."confirmedAt", -r."amountCents"::bigint, r.method::text, NULL
      FROM "PosRefund" r
      JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" AND o.channel = 'POS' AND o.currency = ${currency}
      WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED' AND ${within(scope, Prisma.sql`r."confirmedAt"`, Prisma.sql`r."salesOrderId"`)}
    ) m`;
}
const every = (tenant: Tenant, scope: Scope) => Prisma.join(INDICATORS.map((metric) => entries(tenant, metric, scope)), " UNION ALL ");

const STEP = { registered: 0, shipped: 1, received: 2, returned: 3, refunded: 4 };
/**
 * A ordem em que as coisas aconteceram. No PDV, registro, saída e pagamento são uma transação só, e cada linha guarda um
 * instante um pouco diferente dela (o pagamento fica com o do começo): esses fatos seguem o registro da venda, em ordem
 * de causa. Um estorno nunca vem antes da devolução que o originou.
 */
export function inOrder<E extends { metric: Indicator; kind: string; id: string; at: Date }>(
  history: E[], sale: { pos: boolean; createdAt: Date }, returnedAt: (refundId: string) => Date | undefined,
) {
  const placed = history.map((entry) => {
    const refund = entry.kind === "REFUND" || entry.kind === "POS_REFUND";
    const atCounter = sale.pos && !refund && entry.metric !== "returned";
    const after = refund ? returnedAt(entry.id)?.getTime() ?? 0 : 0;
    return { entry, time: atCounter ? sale.createdAt.getTime() : Math.max(entry.at.getTime(), after), step: refund ? STEP.refunded : STEP[entry.metric] };
  });
  return placed.sort((a, b) => a.time - b.time || a.step - b.step || a.entry.id.localeCompare(b.entry.id)).map(({ entry }) => entry);
}

@Injectable()
export class SalesIndicatorsService {
  constructor(private readonly db: PrismaService) {}

  private async tenant(orgId: string) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true, timezone: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    return { orgId, ...org };
  }
  private range(timezone: string, month: string | undefined, now: Date) {
    try {
      return zonedMonthBounds(timezone, month, now);
    } catch {
      throw new BadRequestException("Mês inválido. Use AAAA-MM.");
    }
  }

  /** Os quatro números, os dias e a comparação com o mês anterior vêm agregados do banco; a tela nunca recebe o mês inteiro. */
  async summary(orgId: string, query: IndicatorsMonthDto, now = new Date()) {
    const tenant = await this.tenant(orgId);
    const range = this.range(tenant.timezone, query.month, now);
    const previousMonth = localDate(new Date(range.start.getTime() - 1), tenant.timezone).slice(0, 7);
    const previous = this.range(tenant.timezone, previousMonth, now);
    const [groups, top, [other]] = await Promise.all([
      this.db.$queryRaw<Array<{ metric: Indicator; day: string; pos: boolean; cents: bigint; records: number; refunds: number }>>`
        SELECT e.metric, ${localDay(Prisma.sql`e.at`, tenant.timezone)} AS day, o.channel = 'POS' AS pos, sum(e.cents)::bigint AS cents,
               (count(*) FILTER (WHERE e.kind NOT IN ('REFUND', 'POS_REFUND')))::int AS records, (count(*) FILTER (WHERE e.kind IN ('REFUND', 'POS_REFUND')))::int AS refunds
        FROM (${every(tenant, { start: previous.start, end: range.end })}) e
        JOIN "SalesOrder" o ON o.id = e."orderId" AND o."orgId" = ${orgId} ${ofChannel(query.channel)}
        GROUP BY 1, 2, 3`,
      this.db.$queryRaw<Array<{ productId: string; sku: string; name: string; units: number; cents: bigint }>>`
        SELECT t."productId", i.sku, i.name, t.units, t.cents
        FROM (
          SELECT x."productId", sum(x.quantity)::int AS units, sum(x.cents)::bigint AS cents
          FROM (${pieces(tenant, range)}) x
          JOIN "SalesOrder" o ON o.id = x."orderId" AND o."orgId" = ${orgId} ${ofChannel(query.channel)}
          GROUP BY x."productId"
        ) t
        JOIN "InventoryProduct" i ON i.id = t."productId" AND i."orgId" = ${orgId}
        WHERE t.cents > 0
        ORDER BY t.cents DESC, i.sku LIMIT ${TOP_PRODUCTS}`,
      this.db.$queryRaw<Array<{ orders: number }>>`
        SELECT count(*)::int AS orders FROM "SalesOrder" o
        WHERE o."orgId" = ${orgId} AND o.currency <> ${tenant.currency} AND o."createdAt" >= ${utc(range.start)} AND o."createdAt" < ${utc(range.end)} ${ofChannel(query.channel)}`,
    ]);

    const today = localDate(now, tenant.timezone);
    const days = monthDays(range.month), before = monthDays(previousMonth);
    const running = today.slice(0, 7) === range.month;
    // Mês em andamento: os mesmos primeiros dias dos dois lados, mesmo quando o mês anterior é mais curto.
    const comparedDays = running ? Math.min(Number(today.slice(8)), before.length) : null;
    const indicator = (metric: Indicator) => {
      const mine = groups.filter((group) => group.metric === metric);
      const cents = new Map<string, number>();
      for (const group of mine) cents.set(group.day, (cents.get(group.day) ?? 0) + Number(group.cents));
      const inMonth = mine.filter((group) => group.day.startsWith(range.month));
      const sum = (rows: typeof mine) => rows.reduce((total, row) => total + Number(row.cents), 0);
      const until = (list: string[]) => list.slice(0, comparedDays ?? list.length).reduce((total, day) => total + (cents.get(day) ?? 0), 0);
      const previousCents = until(before);
      return {
        cents: sum(inMonth),
        records: inMonth.reduce((total, row) => total + row.records, 0),
        refunds: inMonth.reduce((total, row) => total + row.refunds, 0),
        byOrigin: { orders: sum(inMonth.filter((row) => !row.pos)), pos: sum(inMonth.filter((row) => row.pos)) },
        previousCents,
        changePct: percentChange(until(days), previousCents),
        days: days.map((date, index) => ({ date, cents: date > today ? null : cents.get(date) ?? 0, previousCents: before[index] ? cents.get(before[index]) ?? 0 : null })),
      };
    };
    return {
      month: range.month, previousMonth, today: running ? today : null, comparedDays,
      timezone: tenant.timezone, currency: tenant.currency, channel: query.channel ?? null, generatedAt: now.toISOString(),
      indicators: { registered: indicator("registered"), shipped: indicator("shipped"), received: indicator("received"), returned: indicator("returned") },
      topProducts: top.map((product) => ({ ...product, cents: Number(product.cents) })),
      otherCurrencyOrders: other.orders,
    };
  }

  /** Os registros que formam um número, do mais novo ao mais antigo. A soma de todas as páginas é o próprio número. */
  async records(orgId: string, query: IndicatorRecordsDto, now = new Date()) {
    const tenant = await this.tenant(orgId);
    const range = this.range(tenant.timezone, query.month, now);
    const day = query.day ? `${range.month}-${String(query.day).padStart(2, "0")}` : null;
    if (day && !monthDays(range.month).includes(day)) throw new BadRequestException("Dia inválido para o mês.");
    const matching = Prisma.sql`
      FROM (${entries(tenant, query.metric, range)}) e
      JOIN "SalesOrder" o ON o.id = e."orderId" AND o."orgId" = ${orgId} ${ofChannel(query.channel)}
      WHERE ${day ? Prisma.sql`${localDay(Prisma.sql`e.at`, tenant.timezone)} = ${day}` : Prisma.sql`true`}`;
    const [totals] = await this.db.$queryRaw<Array<{ records: number; refunds: number; cents: bigint; pos: bigint }>>`
      SELECT (count(*) FILTER (WHERE e.kind NOT IN ('REFUND', 'POS_REFUND')))::int AS records, (count(*) FILTER (WHERE e.kind IN ('REFUND', 'POS_REFUND')))::int AS refunds,
             COALESCE(sum(e.cents), 0)::bigint AS cents, COALESCE(sum(e.cents) FILTER (WHERE o.channel = 'POS'), 0)::bigint AS pos
      ${matching}`;
    const total = totals.records + totals.refunds;
    const pages = pagesOf(total, PAGE_SIZE), page = Math.min(query.page, pages);
    const rows = !total ? [] : await this.db.$queryRaw<Array<Entry & { channel: string; customer: string | null; orderUnits: number; returnedUnits: number | null; damagedUnits: number | null }>>`
      SELECT r.*, c.name AS customer,
             (SELECT sum(l.quantity - l."canceledQuantity")::int FROM "SalesOrderLine" l WHERE l."salesOrderId" = r."orderId" AND l."orgId" = ${orgId}) AS "orderUnits",
             (SELECT sum(l.quantity)::int FROM "SalesReturnLine" l WHERE r.kind = 'RETURN' AND l."returnId" = r.id AND l."orgId" = ${orgId}) AS "returnedUnits",
             (SELECT sum(l.quantity)::int FROM "SalesReturnLine" l WHERE r.kind = 'RETURN' AND l."returnId" = r.id AND l."orgId" = ${orgId} AND l.condition = 'DAMAGED') AS "damagedUnits"
      FROM (SELECT e.*, o.channel, o."customerId" ${matching} ORDER BY e.at DESC, e.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}) r
      LEFT JOIN "Customer" c ON c.id = r."customerId" AND c."orgId" = ${orgId}
      ORDER BY r.at DESC, r.id DESC`;
    const cents = Number(totals.cents), pos = Number(totals.pos);
    return {
      month: range.month, metric: query.metric, day: query.day ?? null, currency: tenant.currency,
      cents, byOrigin: { orders: cents - pos, pos }, records: totals.records, refunds: totals.refunds,
      items: rows.map((row) => ({
        kind: row.kind, id: row.id, orderId: row.orderId, at: row.at, cents: Number(row.cents), pos: row.channel === "POS", customer: row.customer,
        units: row.units ?? row.returnedUnits ?? row.orderUnits ?? 0, orderUnits: row.orderUnits ?? 0, damagedUnits: row.damagedUnits ?? 0, method: row.method,
      })),
      total, page, pages,
    };
  }

  /** De onde vem um valor: a conta de cada registro do pedido e o mês em que ele entrou, ou por que ainda não conta. */
  async order(orgId: string, id: string) {
    const tenant = await this.tenant(orgId);
    const order = await this.db.salesOrder.findFirst({
      where: { id, orgId, currency: tenant.currency },
      select: {
        id: true, channel: true, status: true, createdAt: true, subtotalCents: true, discountCents: true, shippingCents: true, totalCents: true, customer: { select: { id: true, name: true } },
        lines: { orderBy: [{ sku: "asc" }, { id: "asc" }], select: { id: true, productId: true, sku: true, name: true, quantity: true, canceledQuantity: true, pendingQuantity: true, unitPriceCents: true } },
        cancellations: { select: { valueCents: true } },
        shipments: { select: { id: true, lines: { select: { orderLineId: true, quantity: true } } } },
        returns: { select: { id: true, createdAt: true, lines: { select: { orderLineId: true, quantity: true, condition: true } } } },
        posRefunds: { where: { status: { not: "CANCELED" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, status: true, salesReturnId: true, createdAt: true, amountCents: true, method: true } },
      },
    });
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    const { lines: ordered, cancellations, shipments, returns, posRefunds, channel, createdAt, ...facts } = order;
    const returnedAt = (refundId: string) => returns.find((item) => item.id === posRefunds.find((refund) => refund.id === refundId)?.salesReturnId)?.createdAt;
    const history = inOrder(await this.db.$queryRaw<Entry[]>`${every(tenant, { orderId: id })}`, { pos: channel === "POS", createdAt }, returnedAt);
    // Só o que ainda vale: peça cancelada não foi vendida.
    const lines = ordered.map((item) => ({ ...item, quantity: item.quantity - item.canceledQuantity })).filter((item) => item.quantity > 0);
    const line = new Map(ordered.map((item) => [item.id, item]));
    const moved = new Map([...shipments, ...returns].map((record) => [record.id, record.lines as Array<{ orderLineId: string; quantity: number; condition?: string }>]));
    const kept = lines.map((item) => ({ orderLineId: item.id, quantity: item.quantity }));
    return {
      ...facts, currency: tenant.currency, pos: channel === "POS",
      canceledCents: cancellations.reduce((sum, item) => sum + item.valueCents, 0),
      units: lines.reduce((sum, item) => sum + item.quantity, 0),
      pendingUnits: order.status === "OPEN" ? lines.reduce((sum, item) => sum + item.pendingQuantity, 0) : 0,
      lines: lines.map(({ id: lineId, productId, sku, name, quantity }) => ({ id: lineId, productId, sku, name, quantity })),
      history: history.map((entry) => {
        const pieces = entry.metric === "received" ? [] : moved.get(entry.id) ?? kept;
        const gross = entry.metric === "returned" ? pieces.reduce((sum, item) => sum + item.quantity * (line.get(item.orderLineId)?.unitPriceCents ?? 0), 0) : Number(entry.gross);
        return {
          metric: entry.metric, kind: entry.kind, id: entry.id, at: entry.at, month: localDate(entry.at, tenant.timezone).slice(0, 7), cents: Number(entry.cents), grossCents: gross,
          method: entry.method, chargeId: entry.chargeId,
          units: pieces.reduce((sum, item) => sum + item.quantity, 0),
          damagedUnits: pieces.reduce((sum, item) => sum + ("condition" in item && item.condition === "DAMAGED" ? item.quantity : 0), 0),
          pieces: entry.metric === "registered" ? [] : pieces.map((item) => ({ name: line.get(item.orderLineId)?.name ?? "", quantity: item.quantity })),
        };
      }),
      /** Só o PDV tem estorno a confirmar: ele aparece, mas ainda não desconta. */
      pendingRefunds: posRefunds.filter((refund) => refund.status === "PENDING_CONFIRMATION").map((refund) => ({
        id: refund.id, at: new Date(Math.max(refund.createdAt.getTime(), returnedAt(refund.id)?.getTime() ?? 0)), cents: refund.amountCents, method: refund.method,
      })),
    };
  }
}

@Controller("commerce/sales-indicators")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class SalesIndicatorsController {
  constructor(private readonly service: SalesIndicatorsService) {}
  @Get() summary(@Org() org: string, @Query() query: IndicatorsMonthDto) {
    return this.service.summary(org, query);
  }
  @Get("records") records(@Org() org: string, @Query() query: IndicatorRecordsDto) {
    return this.service.records(org, query);
  }
  @Get("orders/:id") order(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.order(org, id);
  }
}
