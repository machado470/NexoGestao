import { packageEstimate } from "./product-physical";
import { currentKitCosts, revisionKitCosts } from "./kit-cost";
import { latestKitRevisions, lineParts, lockKitRevisions } from "./kit-revisions";
import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { zonedMonthBounds } from "../common/zoned-month";
import { classifyAbc, validateAbcThresholds } from "./abc-curve";
import { buildAbcTree, treeReconciles, type AbcTreeNode, type TreeOwn } from "./abc-tree";
import { FinanceService } from "../finance/finance.service";
import { lockSalesOrder } from "../finance/order-charges";
import { authorNames, writeAudit } from "../common/commercial/authorship";
import { closingWritesEnabled } from "../common/commercial/closing-writes";
import { readOrderMoney, readOrdersMoney } from "../common/finance/order-money";
import { auditedMoney, cancelInTx, checkReason, settleCharge } from "./order-cancel";
import { returnCredits } from "./order-credits";
import { csvCell } from "./product-catalog";

const INT_MAX = 2147483647;
const PAGE_SIZE = 30;

export class SalesOrderLineDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
  /** Optional negotiated unit price; defaults to the catalog sale price. */
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) unitPriceCents?: number;
}

export class CreateSalesOrderDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) discountCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) shippingCents?: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SalesOrderLineDto)
  lines!: SalesOrderLineDto[];
}

export class ShipmentLineDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
  /** O que a tela mostrava como já enviado. Se outro envio saiu depois disso, este é recusado. As abas anteriores não informam. */
  @IsOptional() @IsInt() @Min(0) @Max(1000000) shippedQuantity?: number;
}

export class ShipmentDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ShipmentLineDto)
  lines!: ShipmentLineDto[];
  @IsOptional() @IsString() @MaxLength(80) carrier?: string;
  @IsOptional() @IsString() @MaxLength(100) trackingCode?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

/** Lote A: a escolha sobre a cobrança e o valor correto que a tela mostrou. Se ele mudou, nada é registrado. */
export class ChargeChoiceDto {
  @IsOptional() @IsBoolean() adjustCharge?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) expectedChargeCents?: number;
}

export class CancelSalesOrderDto extends ChargeChoiceDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class SalesOrderChargeDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsDateString() dueDate!: string;
}

export class ReturnLineDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
  @IsIn(["SELLABLE", "DAMAGED"]) condition!: "SELLABLE" | "DAMAGED";
}

export class SalesReturnDto extends ChargeChoiceDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];
}

/** Lote 7: partes do PDV que entram na transação da devolução. */
export type PosReturnHooks = {
  verify: (tx: Prisma.TransactionClient, creditCents: number) => Promise<void>;
  settle: (tx: Prisma.TransactionClient, created: { id: string; creditCents: number }) => Promise<void>;
};

/**
 * ECOM-19 — physical items to collect for the pending units of an order, ordered by pick location
 * ("natural" order, so A-2 comes before A-10); kits are expanded into their components and items
 * without a location come last.
 */
export function pickingRoute(
  lines: Array<{
    productId: string; sku: string; name: string; barcode: string | null; binLocation: string | null; pending: number; kind: string;
    components: Array<{ productId: string; sku: string; name: string; barcode: string | null; binLocation: string | null; quantityPerKit: number }>;
  }>,
) {
  const stops = new Map<string, { productId: string; sku: string; name: string; barcode: string | null; binLocation: string | null; quantity: number }>();
  const add = (item: { productId: string; sku: string; name: string; barcode: string | null; binLocation: string | null }, quantity: number) => {
    const stop = stops.get(item.productId) ?? { ...item, quantity: 0 };
    stop.quantity += quantity;
    stops.set(item.productId, stop);
  };
  for (const line of lines) {
    if (line.pending <= 0) continue;
    if (line.kind === "KIT") for (const c of line.components) add(c, c.quantityPerKit * line.pending);
    else add(line, line.pending);
  }
  const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
  return [...stops.values()].sort((a, b) =>
    a.binLocation && b.binLocation
      ? collator.compare(a.binLocation, b.binLocation) || a.sku.localeCompare(b.sku)
      : a.binLocation ? -1 : b.binLocation ? 1 : a.sku.localeCompare(b.sku),
  );
}

const PICKING_PAGE_SIZE = 50;
export const pickingSelect = {
  id: true,
  status: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  lines: {
    orderBy: { sku: "asc" },
    select: {
      id: true, productId: true, sku: true, name: true, quantity: true, shippedQuantity: true, canceledQuantity: true, pendingQuantity: true,
      // ECOM-03: the composition recorded on the sale line is what must be picked.
      kitRevision: {
        select: {
          components: {
            orderBy: { component: { sku: "asc" } },
            select: {
              quantity: true,
              component: {
                select: { id: true, sku: true, name: true, barcode: true, binLocation: true, weightGrams: true, lengthMm: true, widthMm: true, heightMm: true },
              },
            },
          },
        },
      },
      product: {
        select: {
          barcode: true, kind: true, binLocation: true, weightGrams: true, lengthMm: true, widthMm: true, heightMm: true,
          kitComponents: {
            // Stable, readable order for the picker (UUID order would be random).
            orderBy: { component: { sku: "asc" } },
            select: {
              quantity: true,
              component: {
                select: { id: true, sku: true, name: true, barcode: true, binLocation: true, weightGrams: true, lengthMm: true, widthMm: true, heightMm: true },
              },
            },
          },
        },
      },
    },
  },
  shipments: { select: { id: true } },
} satisfies Prisma.SalesOrderSelect;
export type PickingRow = Prisma.SalesOrderGetPayload<{ select: typeof pickingSelect }>;

/** ECOM-11 — what must be collected for the pending units of an order: lines, kit components as sold and package estimate. */
export function pickingLines(lines: PickingRow["lines"]) {
  const physical = (p: { weightGrams: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null }) => ({
    weightGrams: p.weightGrams, lengthMm: p.lengthMm, widthMm: p.widthMm, heightMm: p.heightMm,
  });
  return lines.map(({ product, kitRevision, canceledQuantity, pendingQuantity, ...line }) => ({
    ...line,
    /** Só o que ainda vale: quem separa não vê peça cancelada. */
    quantity: line.quantity - canceledQuantity,
    barcode: product.barcode,
    kind: product.kind,
    binLocation: product.binLocation,
    ...physical(product),
    pending: pendingQuantity,
    components: product.kind === "KIT"
      ? (kitRevision?.components ?? product.kitComponents).map((c) => ({
          productId: c.component.id, sku: c.component.sku, name: c.component.name,
          barcode: c.component.barcode, binLocation: c.component.binLocation, quantityPerKit: c.quantity,
          ...physical(c.component),
        }))
      : [],
  }));
}

/** Open orders with units still to ship. */
export const pendingOrders = (orgId: string): Prisma.SalesOrderWhereInput =>
  ({ orgId, status: "OPEN", lines: { some: { orgId, pendingQuantity: { gt: 0 } } } });

/** Pending orders found by customer, product, SKU, barcode or a component that will be collected. */
export function pendingOrdersMatching(orgId: string, term: string): Prisma.SalesOrderWhereInput[] {
  const contains = { contains: term, mode: "insensitive" as const };
  const component = { some: { orgId, component: { OR: [{ name: contains }, { sku: contains }, { barcode: contains }] } } };
  return [
    { customer: { name: contains } },
    {
      lines: {
        some: {
          orgId,
          pendingQuantity: { gt: 0 },
          OR: [
            { name: contains }, { sku: contains }, { product: { barcode: contains } },
            // A kit is found by the components that will be collected (the composition sold, when recorded).
            { kitRevision: { components: component } },
            { kitRevisionId: null, product: { kitComponents: component } },
          ],
        },
      },
    },
  ];
}

/** The identifier people see is the start of the order id: "#A1B2C3D4" on the lists, "PDV-A1B2C3D4" on the receipt. */
export const orderIdentifier = (term: string) => /^(?:#|PDV-)?([0-9a-f]{4}[0-9a-f-]{0,32})$/i.exec(term)?.[1].toLowerCase();

export class AbcQueryDto {
  @IsOptional() @Matches(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/) month?: string;
  @IsOptional() @IsIn(["revenue", "quantity", "margin"]) metric?:
    | "revenue"
    | "quantity"
    | "margin";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(98) aPct?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2) @Max(99) bPct?: number;
  /** ECOM-15: classify products (default), customers or product categories. */
  @IsOptional() @IsIn(["product", "customer", "category"]) dimension?: AbcDimension;
  /**
   * ECOM-15 (by category): sales recorded before the category snapshot. "current" (default) attributes them
   * to the product's current category, flagged as estimated; "separate" keeps them all in their own row.
   */
  @IsOptional() @IsIn(["current", "separate"]) legacyPolicy?: AbcLegacyPolicy;
  /**
   * ECOM-15 (by category): "analytic" (default) classifies each category with its own sales; "tree" consolidates
   * own sales up the CURRENT hierarchy and classifies only the root categories.
   */
  @IsOptional() @IsIn(["analytic", "tree"]) categoryView?: AbcCategoryView;
}
export type AbcCategoryView = "analytic" | "tree";

export type AbcDimension = "product" | "customer" | "category";
export const UNIDENTIFIED_CUSTOMER_LABEL = "Vendas sem cliente identificado";
/** New sales (with snapshot) of products that had no category at the time of sale. */
export const UNCATEGORIZED_LABEL = "Vendas sem categoria na data da venda";
/** Sales recorded before the category snapshot existed and whose product has no category today. */
export const LEGACY_UNCATEGORIZED_LABEL = "Vendas antigas sem registro de categoria";
export type AbcLegacyPolicy = "current" | "separate";

/** Margin integrity of an ABC row: complete only when every line had a known cost at the time of sale. */
const integrity = (r: { unknownCostLines: number; unknownCostRevenueCents: number }) => ({
  marginComplete: r.unknownCostLines === 0,
  unknownCostRevenueCents: r.unknownCostRevenueCents,
});
type AbcPortion = { orders: number; quantity: number; revenueCents: number; marginCents: number; value: number };
/** One row of the ABC report, whatever the dimension (product, customer or category). */
export type AbcReportRow = AbcPortion & {
  productId: string | null;
  customerId: string | null;
  categoryId: string | null;
  sku: string | null;
  name: string;
  /** ECOM-15 (category): portion estimated from sales without a recorded category. */
  estimated: AbcPortion | null;
  /** Margin integrity: false when some line of this row has unknown cost (its margin is left out, never zero). */
  marginComplete: boolean;
  /** Revenue of the lines whose cost was unknown at the time of sale. */
  unknownCostRevenueCents: number;
  rank: number | null;
  sharePct: number | null;
  cumulativePct: number | null;
  abcClass: "A" | "B" | "C" | null;
};
type AbcAggregate = {
  key: string | null; label: string; sku: string | null; orders: number; quantity: number; revenueCents: number;
  /** Margin of the lines with KNOWN cost only (unknown cost is never treated as zero). */
  marginCents: number;
  unknownCostLines: number;
  unknownCostRevenueCents: number;
};

const pickAmounts = (a: { orders: number; quantity: number; revenueCents: number; marginCents: number; unknownCostLines: number; unknownCostRevenueCents: number }) => ({
  orders: a.orders, quantity: a.quantity, revenueCents: a.revenueCents, marginCents: a.marginCents,
  unknownCostLines: a.unknownCostLines, unknownCostRevenueCents: a.unknownCostRevenueCents,
});

const safe = (value: bigint | number | null) => {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new ConflictException("Totais grandes demais para o relatório.");
  return n;
};

const orderInclude = {
  customer: { select: { id: true, name: true } },
  lines: { orderBy: { sku: "asc" } },
  charges: {
    orderBy: [{ createdAt: "desc" }],
    select: { id: true, status: true, amountCents: true, currency: true, dueDate: true, createdAt: true },
  },
  shipments: {
    orderBy: [{ shippedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      carrier: true,
      trackingCode: true,
      notes: true,
      shippedAt: true,
      lines: { select: { orderLineId: true, quantity: true } },
    },
  },
  cancellations: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, reason: true, valueCents: true, createdAt: true, actorUserId: true, lines: { select: { orderLineId: true, quantity: true } } },
  },
  returns: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      actorUserId: true,
      reason: true,
      creditCents: true,
      currency: true,
      createdAt: true,
      lines: { select: { orderLineId: true, productId: true, quantity: true, condition: true, creditCents: true } },
    },
  },
  reservations: {
    orderBy: [{ productId: "asc" }],
    select: {
      id: true,
      productId: true,
      quantity: true,
      releasedAt: true,
      consumedAt: true,
      product: { select: { sku: true, name: true } },
    },
  },
} satisfies Prisma.SalesOrderInclude;

type Tx = Prisma.TransactionClient;

@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  private fingerprint(order: {
    customerId: string | null;
    discountCents: number;
    shippingCents: number;
    notes: string | null;
    lines: Array<{ productId: string; quantity: number; unitPriceCents: number }>;
  }) {
    return JSON.stringify({
      customerId: order.customerId,
      discountCents: order.discountCents,
      shippingCents: order.shippingCents,
      notes: order.notes,
      lines: [...order.lines]
        .map(({ productId, quantity, unitPriceCents }) => [productId, quantity, unitPriceCents])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    });
  }

  private async replay(orgId: string, entryKey: string, requested: string | null) {
    const existing = await this.db.salesOrder.findUnique({
      where: { orgId_entryKey: { orgId, entryKey } },
      include: orderInclude,
    });
    if (!existing) return null;
    if (requested !== null && this.fingerprint(existing) !== requested) {
      throw new ConflictException(
        "A chave desta tentativa já foi usada com outros dados. Confira o pedido antes de tentar novamente.",
      );
    }
    return existing;
  }

  /**
   * Orders of the company, newest first. Comercial · Lote 2: `q` (order identifier, customer, product name, SKU or barcode) and `charge`
   * narrow the portfolio; `totals` follows them but never the status, so each status count is what choosing it shows.
   */
  async list(orgId: string, page = 1, status?: string, q = "", charge?: string) {
    if (!Number.isInteger(page) || page < 1) throw new BadRequestException("Página inválida");
    if (status && !["OPEN", "FULFILLED", "CANCELED"].includes(status)) {
      throw new BadRequestException("Situação inválida");
    }
    if (charge && !["NONE", "PENDING", "OVERDUE", "PAID"].includes(charge)) throw new BadRequestException("Situação da cobrança inválida");
    const term = q.trim();
    if (term.length > 120) throw new BadRequestException("Busca inválida: use até 120 caracteres.");
    const contains = { contains: term, mode: "insensitive" as const };
    const identifier = orderIdentifier(term);
    const portfolio: Prisma.SalesOrderWhereInput = {
      orgId,
      AND: [
        ...(term
          ? [{
              OR: [
                ...(identifier ? [{ id: { startsWith: identifier } }] : []),
                { customer: { name: contains } },
                { lines: { some: { orgId, OR: [{ name: contains }, { sku: contains }, { product: { barcode: contains } }] } } },
              ],
            }]
          : []),
        // "NONE" is what the list shows as "Sem cobrança": shipped, not received at the counter and with no active charge.
        ...(charge === "NONE"
          ? [{ status: "FULFILLED" as const, channel: { not: "POS" }, charges: { none: { orgId, status: { not: "CANCELED" as const } } } }]
          : charge ? [{ charges: { some: { orgId, status: charge as "PENDING" | "OVERDUE" | "PAID" } } }] : []),
      ],
    };
    const where: Prisma.SalesOrderWhereInput = { ...portfolio, ...(status ? { status: status as any } : {}) };
    const [items, byStatus] = await Promise.all([
      this.db.salesOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          customer: { select: { id: true, name: true } },
          lines: { select: { shippedQuantity: true, pendingQuantity: true } },
          // F2 · Lote 7: situação da cobrança na lista. Uma consulta a mais por página (IN dos ≤30 pedidos,
          // índice Charge[salesOrderId, orgId]); sem N+1. Mesma regra do detalhe: a cobrança não cancelada mais recente.
          charges: {
            where: { orgId, status: { not: "CANCELED" } },
            select: { id: true, status: true, amountCents: true, dueDate: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          },
        },
      }),
      // Uma agregação serve à paginação e aos indicadores da tela, que antes liam a lista mais três vezes.
      this.db.salesOrder.groupBy({ by: ["status"], where: portfolio, _count: { _all: true } }),
    ]);
    const totals = { OPEN: 0, FULFILLED: 0, CANCELED: 0 };
    for (const row of byStatus) totals[row.status] = row._count._all;
    const money = await readOrdersMoney(this.db, orgId, items.map((item) => item.id));
    const total = status ? totals[status as keyof typeof totals] : totals.OPEN + totals.FULFILLED + totals.CANCELED;
    return {
      items: items.map(({ lines, charges, ...item }) => ({
        ...item,
        lineCount: lines.length,
        charge: charges[0] ?? null,
        chargeSuspended: money.get(item.id)?.charge?.suspended ?? false,
        netCents: money.get(item.id)?.netCents ?? item.totalCents,
        toChargeCents: money.get(item.id)?.toChargeCents ?? 0,
        toReturnCents: money.get(item.id)?.toReturnCents ?? 0,
        pendingUnits: item.status === "OPEN" ? lines.reduce((sum, line) => sum + line.pendingQuantity, 0) : 0,
        partiallyShipped: item.status === "OPEN" && lines.some((line) => line.shippedQuantity > 0),
      })),
      totals,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    };
  }

  async get(orgId: string, id: string) {
    const order = await this.db.salesOrder.findFirst({
      where: { id, orgId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    const [money, authors] = await Promise.all([
      readOrderMoney(this.db, orgId, id),
      authorNames(this.db, orgId, [...order.cancellations, ...order.returns].map((item) => item.actorUserId)),
    ]);
    const signed = <T extends { actorUserId: string }>({ actorUserId, ...item }: T) => ({ ...item, author: authors.get(actorUserId) ?? null });
    return {
      ...order, cancellations: order.cancellations.map(signed), returns: order.returns.map(signed),
      /** Os seis valores do pedido; nulo na venda do PDV. */
      money,
      /** Se cancelar itens e informar o cliente depois estão liberados neste ambiente. */
      closingEnabled: closingWritesEnabled(),
    };
  }

  /**
   * `pos` (ECOM-20): presential sale in a cash session — the order is created with channel POS, shipped in full and
   * settled by `settle` inside the SAME transaction (reservation, stock OUT and payments are atomic).
   */
  async create(
    orgId: string,
    actorUserId: string,
    input: CreateSalesOrderDto,
    pos?: { cashSessionId: string; settle: (tx: Tx, order: { id: string; totalCents: number }) => Promise<void> },
  ) {
    const org = await this.db.organization.findUnique({
      where: { id: orgId },
      select: { currency: true },
    });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const ids = input.lines.map((line) => line.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException("Agrupe as quantidades do mesmo produto em uma única linha.");
    }
    const notes = input.notes?.trim() || null;
    const discountCents = input.discountCents ?? 0;
    const shippingCents = input.shippingCents ?? 0;
    const customerId = input.customerId ?? null;

    // Fast idempotent path (no locks) before validating mutable catalog data.
    const products = await this.db.inventoryProduct.findMany({
      where: { orgId, id: { in: ids }, kind: { in: ["SIMPLE", "VARIANT", "KIT"] }, active: true },
      include: { kitComponents: { orderBy: { componentId: "asc" } } },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    const priced = input.lines.map((line) => {
      const product = byId.get(line.productId);
      return {
        productId: line.productId,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents ?? product?.saleCents ?? -1,
      };
    });
    const requested = this.fingerprint({
      customerId,
      discountCents,
      shippingCents,
      notes,
      lines: priced,
    });
    const replay = await this.replay(orgId, input.entryKey, requested);
    if (replay) return replay;

    if (org.currency !== input.expectedCurrency) {
      throw new ConflictException("A moeda da empresa mudou. Atualize a página antes de salvar.");
    }
    if (products.length !== ids.length) {
      throw new BadRequestException(
        "Use apenas produtos simples, variações ou kits ativos desta empresa.",
      );
    }
    if (products.some((product) => product.currency !== org.currency)) {
      throw new ConflictException("Há produtos registrados em outra moeda. Revise o cadastro.");
    }
    // ECOM-03: demand and cost come from the CURRENT REVISION of each kit (immutable components), checked again
    // under lock inside the transaction; the sale line records that revision.
    const kitIds = products.filter((p) => p.kind === "KIT").map((p) => p.id);
    const kitRevisions = await latestKitRevisions(this.db, orgId, kitIds);
    const expectedRevisions = new Map(kitIds.filter((k) => kitRevisions.has(k)).map((k) => [k, kitRevisions.get(k)!.id]));
    const partsOf = await lineParts(this.db, orgId, products.map((p) => ({ productId: p.id, kind: p.kind, kitRevisionId: kitRevisions.get(p.id)?.id ?? null })));
    if (products.some((product) => product.kind === "KIT" && !partsOf({ productId: product.id, kind: "KIT", kitRevisionId: kitRevisions.get(product.id)?.id ?? null }, 1).length)) {
      throw new BadRequestException("Um dos kits não possui componentes.");
    }
    if (customerId) {
      const customer = await this.db.customer.findFirst({
        where: { id: customerId, orgId },
        select: { id: true },
      });
      if (!customer) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    }

    // ECOM-03: a kit line records the cost of its composition at the time of sale (one consistent read of
    // the components' costs); later cost changes never alter it. Unknown component costs count as zero here,
    // exactly as a simple product with unknown cost — the kit-cost endpoint flags them as incomplete.
    const revisionCosts = await revisionKitCosts(this.db, orgId, expectedRevisions);
    const fallbackCosts = await currentKitCosts(this.db, orgId, kitIds.filter((k) => !expectedRevisions.has(k)));
    const kitCosts = new Map([...fallbackCosts, ...revisionCosts]);
    for (const [kitId, cost] of kitCosts) {
      if (!cost.fitsSaleLine) {
        throw new BadRequestException(`O custo do kit ${byId.get(kitId)?.sku ?? ""} excede o limite permitido.`);
      }
    }
    const lines = input.lines.map((line, index) => {
      const product = byId.get(line.productId)!;
      const unitPriceCents = priced[index].unitPriceCents;
      const totalCents = unitPriceCents * line.quantity;
      if (!Number.isSafeInteger(totalCents) || totalCents > INT_MAX) {
        throw new BadRequestException(`O total da linha ${product.sku} excede o limite permitido.`);
      }
      return {
        orgId,
        productId: product.id,
        sku: product.sku,
        name: product.name,
        quantity: line.quantity,
        unitPriceCents,
        unitCostCents: product.kind === "KIT" ? kitCosts.get(product.id)!.totalCents! : product.costCents,
        kitRevisionId: product.kind === "KIT" ? (expectedRevisions.get(product.id) ?? null) : null,
        totalCents,
      };
    });
    const subtotalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
    if (subtotalCents > INT_MAX) throw new BadRequestException("O total do pedido excede o limite permitido.");
    if (discountCents > subtotalCents) {
      throw new BadRequestException("O desconto não pode superar o valor dos itens.");
    }
    const totalCents = subtotalCents - discountCents + shippingCents;
    if (totalCents > INT_MAX) throw new BadRequestException("O total do pedido excede o limite permitido.");

    // Stock demand: kits reserve their components; direct items reserve themselves.
    const demand = new Map<string, number>();
    for (const line of input.lines) {
      const product = byId.get(line.productId)!;
      const parts = partsOf({ productId: product.id, kind: product.kind, kitRevisionId: kitRevisions.get(product.id)?.id ?? null }, line.quantity);
      for (const [productId, quantity] of parts) {
        const next = (demand.get(productId) ?? 0) + quantity;
        if (next > INT_MAX) throw new BadRequestException("Quantidade excede o limite do estoque.");
        demand.set(productId, next);
      }
    }
    const reservations = [...demand.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    try {
      return await this.db.$transaction(async (tx) => {
        await lockKitRevisions(tx, orgId, expectedRevisions);
        const order = await tx.salesOrder.create({
          data: {
            orgId,
            customerId,
            entryKey: input.entryKey,
            currency: org.currency,
            subtotalCents,
            discountCents,
            shippingCents,
            totalCents,
            notes,
            actorUserId,
            ...(pos ? { channel: "POS", cashSessionId: pos.cashSessionId } : {}),
          },
        });
        await tx.salesOrderLine.createMany({
          data: lines.map((line) => ({ ...line, salesOrderId: order.id })),
        });
        // Lock products in a stable order to avoid deadlocks between concurrent orders.
        for (const [productId, quantity] of reservations) {
          const changed = await tx.$executeRaw`
            UPDATE "InventoryProduct"
            SET "reservedQuantity" = "reservedQuantity" + ${quantity}::integer
            WHERE id = ${productId} AND "orgId" = ${orgId} AND kind IN ('SIMPLE', 'VARIANT')
              AND "onHand" - "reservedQuantity" >= ${quantity}::integer
          `;
          if (!changed) {
            const product = await tx.inventoryProduct.findFirst({
              where: { id: productId, orgId },
              select: { sku: true },
            });
            throw new ConflictException(
              `Estoque disponível insuficiente para ${product?.sku ?? "um item"}. Nenhuma reserva foi feita.`,
            );
          }
          await tx.stockReservation.create({
            data: {
              orgId,
              productId,
              salesOrderId: order.id,
              quantity,
              actorUserId,
              entryKey: `sales-order:${order.id}:${productId}`,
            },
          });
        }
        if (pos) {
          await this.fulfillInTx(tx, orgId, actorUserId, order.id);
          await pos.settle(tx, { id: order.id, totalCents });
        }
        return tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
      });
    } catch (error) {
      // A concurrent identical request may have committed first.
      if ((error as { code?: string }).code === "P2002") {
        const saved = await this.replay(orgId, input.entryKey, requested);
        if (saved) return saved;
      }
      throw error;
    }
  }

  private async lockOrder(tx: Tx, orgId: string, id: string) {
    const status = await lockSalesOrder(tx, orgId, id);
    if (!status) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    return status;
  }

  /**
   * ECOM-11 — single shipping path. Consumes exactly the shipped share of the existing reservations
   * (splitting a reservation when only part of it is shipped), records one OUT movement per consumed
   * piece and marks the order FULFILLED when every unit has been shipped. Order row locked first,
   * then products in a stable order (same discipline as creation/cancellation).
   */
  private async shipInTx(
    tx: Tx,
    orgId: string,
    actorUserId: string,
    id: string,
    entryKey: string,
    requestHash: string,
    lines: ShipmentLineDto[],
    meta: { carrier: string | null; trackingCode: string | null; notes: string | null },
  ) {
    const status = await this.lockOrder(tx, orgId, id);
    const committed = await tx.shipment.findUnique({ where: { orgId_entryKey: { orgId, entryKey } } });
    if (committed) {
      if (committed.requestHash !== requestHash || committed.salesOrderId !== id) {
        throw new ConflictException("A chave deste envio já foi usada com outros dados. Confira os envios antes de tentar novamente.");
      }
      return committed;
    }
    if (status === "CANCELED") throw new ConflictException("O pedido foi cancelado.");
    if (status === "FULFILLED") throw new ConflictException("O pedido já foi totalmente enviado.");
    const ids = lines.map((l) => l.orderLineId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Informe cada item uma única vez.");
    const orderLines = await tx.salesOrderLine.findMany({
      where: { orgId, salesOrderId: id, id: { in: ids } },
      include: { product: { select: { kind: true } } },
      orderBy: { id: "asc" },
    });
    if (orderLines.length !== ids.length) throw new BadRequestException("Há itens que não pertencem a este pedido.");
    // Lido com o pedido travado: duas telas com a mesma leitura não enviam as mesmas peças duas vezes.
    const seen = new Map(lines.map((l) => [l.orderLineId, l.shippedQuantity]));
    if (orderLines.some((line) => (seen.get(line.id) ?? line.shippedQuantity) !== line.shippedQuantity)) {
      throw new ConflictException("O pedido mudou depois que você abriu esta tela: outro envio foi registrado. Nada foi enviado agora. Confira de novo.");
    }
    // ECOM-03: a kit ships the components of the revision recorded on its line (the ones reserved at sale time).
    const partsOf = await lineParts(tx, orgId, orderLines.map((l) => ({ productId: l.productId, kind: l.product.kind, kitRevisionId: l.kitRevisionId })));
    const quantityOf = new Map(lines.map((l) => [l.orderLineId, l.quantity]));
    const demand = new Map<string, number>();
    for (const line of orderLines) {
      const quantity = quantityOf.get(line.id)!;
      const changed = await tx.$executeRaw`
        UPDATE "SalesOrderLine" SET "shippedQuantity" = "shippedQuantity" + ${quantity}::integer
        WHERE id = ${line.id} AND "orgId" = ${orgId} AND "shippedQuantity" + ${quantity}::integer <= quantity - "canceledQuantity"
      `;
      if (!changed) throw new ConflictException(`O envio de ${line.sku} excede o saldo a enviar. Nada foi registrado.`);
      const parts = partsOf({ productId: line.productId, kind: line.product.kind, kitRevisionId: line.kitRevisionId }, quantity);
      for (const [productId, units] of parts) demand.set(productId, (demand.get(productId) ?? 0) + units);
    }
    const shipment = await tx.shipment.create({
      data: { orgId, salesOrderId: id, entryKey, requestHash, actorUserId, ...meta },
    });
    await tx.shipmentLine.createMany({
      data: lines.map((l) => ({ orgId, shipmentId: shipment.id, orderLineId: l.orderLineId, quantity: l.quantity })),
    });
    const now = new Date();
    for (const [productId, units] of [...demand.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      let remaining = units;
      const active = await tx.stockReservation.findMany({
        where: { orgId, salesOrderId: id, productId, releasedAt: null, consumedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      for (const reservation of active) {
        if (!remaining) break;
        const take = Math.min(remaining, reservation.quantity);
        let consumedId = reservation.id;
        if (take === reservation.quantity) {
          const changed = await tx.stockReservation.updateMany({
            where: { id: reservation.id, orgId, releasedAt: null, consumedAt: null },
            data: { consumedAt: now },
          });
          if (!changed.count) throw new ConflictException("Uma reserva mudou durante o envio. Tente novamente.");
        } else {
          // Partial shipment: keep the rest reserved and consume a split piece.
          const changed = await tx.stockReservation.updateMany({
            where: { id: reservation.id, orgId, releasedAt: null, consumedAt: null, quantity: reservation.quantity },
            data: { quantity: reservation.quantity - take },
          });
          if (!changed.count) throw new ConflictException("Uma reserva mudou durante o envio. Tente novamente.");
          consumedId = (
            await tx.stockReservation.create({
              data: {
                orgId, productId, salesOrderId: id, quantity: take, actorUserId, consumedAt: now,
                entryKey: `shipment:${shipment.id}:${reservation.id}`,
              },
            })
          ).id;
        }
        await tx.inventoryProduct.update({
          where: { id_orgId: { id: productId, orgId } },
          data: { onHand: { decrement: take }, reservedQuantity: { decrement: take } },
        });
        await tx.stockMovement.create({
          data: {
            orgId, productId, salesOrderId: id, shipmentId: shipment.id, reservationId: consumedId, quantity: take,
            actorUserId, entryKey: randomUUID(), direction: "OUT", reason: "Saída por envio de pedido de venda",
          },
        });
        remaining -= take;
      }
      if (remaining) throw new ConflictException("A reserva do pedido não cobre este envio. Nada foi registrado.");
    }
    const pending = await tx.salesOrderLine.count({
      where: { orgId, salesOrderId: id, pendingQuantity: { gt: 0 } },
    });
    if (!pending) {
      await tx.salesOrder.update({
        where: { id_orgId: { id, orgId } },
        data: { status: "FULFILLED", fulfilledAt: now, fulfilledByUserId: actorUserId },
      });
    }
    return shipment;
  }

  private shipmentHash(id: string, input: { lines: Array<{ orderLineId: string; quantity: number }>; carrier?: string | null; trackingCode?: string | null; notes?: string | null }) {
    return createHash("sha256")
      .update(JSON.stringify([
        id,
        [...input.lines].map((l) => [l.orderLineId, l.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        input.carrier?.trim() || null,
        input.trackingCode?.trim() || null,
        input.notes?.trim() || null,
      ]))
      .digest("hex");
  }

  /** Partial or complete shipment of an OPEN order; idempotent by entryKey + content hash. `shipmentId` is the one this attempt registered. */
  async ship(orgId: string, actorUserId: string, id: string, input: ShipmentDto) {
    const requestHash = this.shipmentHash(id, input);
    const meta = {
      carrier: input.carrier?.trim() || null,
      trackingCode: input.trackingCode?.trim() || null,
      notes: input.notes?.trim() || null,
    };
    let shipment: { id: string };
    try {
      shipment = await this.db.$transaction((tx) => this.shipInTx(tx, orgId, actorUserId, id, input.entryKey, requestHash, input.lines, meta));
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const saved = await this.db.shipment.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved || saved.requestHash !== requestHash) throw new ConflictException("A chave deste envio já foi usada com outros dados.");
      shipment = saved;
    }
    return { ...(await this.get(orgId, id)), shipmentId: shipment.id };
  }

  /** Ships everything still pending (legacy "expedir" action), through the same shipping path. */
  async fulfill(orgId: string, actorUserId: string, id: string) {
    await this.db.$transaction((tx) => this.fulfillInTx(tx, orgId, actorUserId, id));
    return this.get(orgId, id);
  }

  private async fulfillInTx(tx: Tx, orgId: string, actorUserId: string, id: string) {
    {
      const status = await this.lockOrder(tx, orgId, id);
      if (status === "FULFILLED") return;
      if (status === "CANCELED") throw new ConflictException("O pedido foi cancelado.");
      const pending = await tx.salesOrderLine.findMany({
        where: { orgId, salesOrderId: id, pendingQuantity: { gt: 0 } },
        select: { id: true, pendingQuantity: true },
      });
      const lines = pending.map((l) => ({ orderLineId: l.id, quantity: l.pendingQuantity }));
      await this.shipInTx(tx, orgId, actorUserId, id, `fulfill:${id}`, this.shipmentHash(id, { lines }), lines, {
        carrier: null, trackingCode: null, notes: null,
      });
    }
  }

  /** Shape read by the previous Web: route and lines together. */
  private pickingEntry({ shipments, lines, status: _status, ...order }: PickingRow) {
    const mapped = pickingLines(lines);
    return {
      ...order,
      partiallyShipped: shipments.length > 0,
      lines: mapped,
      pickingRoute: pickingRoute(mapped).map(({ weightGrams, lengthMm, widthMm, heightMm, ...stop }: any) => stop),
      packageEstimate: packageEstimate(mapped),
    };
  }

  /**
   * TEMPORÁRIO — lido pela Web anterior ao Lote 5 e por abas já abertas; a tela usa `/commerce/shipping`. Remoção: Plano Mestre, 23.1.
   * ECOM-11 — picking queue: open orders with units still to ship, oldest first. Comercial · Lote 1: every order is
   * reachable (pages of 50 and server search); `summary` describes the whole queue regardless of the search.
   */
  async pickingQueue(orgId: string, page = 1, q = "") {
    if (!Number.isInteger(page) || page < 1) throw new BadRequestException("Página inválida");
    const term = q.trim();
    if (term.length > 120) throw new BadRequestException("Busca inválida: use até 120 caracteres.");
    const queue = pendingOrders(orgId);
    const where: Prisma.SalesOrderWhereInput = !term ? queue : { AND: [queue, { OR: pendingOrdersMatching(orgId, term) }] };
    const [rows, orders, matches, partiallyShipped, units] = await Promise.all([
      this.db.salesOrder.findMany({
        where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (page - 1) * PICKING_PAGE_SIZE, take: PICKING_PAGE_SIZE, select: pickingSelect,
      }),
      this.db.salesOrder.count({ where: queue }),
      term ? this.db.salesOrder.count({ where }) : null,
      this.db.salesOrder.count({ where: { AND: [queue, { shipments: { some: { orgId } } }] } }),
      this.db.salesOrderLine.aggregate({ where: { orgId, salesOrder: { orgId, status: "OPEN" } }, _sum: { pendingQuantity: true } }),
    ]);
    const total = matches ?? orders;
    return {
      items: rows.map((row) => this.pickingEntry(row)),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PICKING_PAGE_SIZE)),
      summary: { orders, partiallyShipped, pendingUnits: units._sum.pendingQuantity ?? 0 },
    };
  }

  /** TEMPORÁRIO, como a fila acima. Comercial · Lote 1 — one order by id, wherever it is in the queue. `order` is null when nothing is left to pick. */
  async pickingOrder(orgId: string, id: string) {
    const row = await this.db.salesOrder.findFirst({ where: { id, orgId }, select: pickingSelect });
    if (!row) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    const pending = row.status === "OPEN" && row.lines.some((line) => line.pendingQuantity > 0);
    return { id: row.id, status: row.status, order: pending ? this.pickingEntry(row) : null };
  }

  /**
   * Cancela o pedido inteiro, enquanto nada foi enviado. Com cobrança, só com a escolha de quem cancela: ajustar (`true`)
   * ou deixá-la suspensa (`false`). A Web anterior não informa e recebe a orientação de sempre.
   */
  async cancel(orgId: string, actorUserId: string, id: string, input: CancelSalesOrderDto) {
    const reason = checkReason(input.reason, "Informe o motivo do cancelamento.");
    const writes = closingWritesEnabled();
    const announce = await this.db.$transaction(async (tx) => {
      const status = await this.lockOrder(tx, orgId, id);
      if (status === "CANCELED") return null;
      const shipped = await tx.salesOrderLine.count({ where: { orgId, salesOrderId: id, shippedQuantity: { gt: 0 } } });
      if (status === "OPEN" && shipped) {
        throw new ConflictException(writes
          ? "O pedido já teve envio. Cancele só os itens que faltam enviar."
          : "O pedido já teve envio parcial. Registre a devolução do que foi enviado em vez de cancelar.");
      }
      const charged = await tx.charge.count({ where: { orgId, salesOrderId: id, status: { not: "CANCELED" } } });
      if (charged && (!writes || input.adjustCharge === undefined)) {
        throw new ConflictException("Cancele a cobrança do pedido no Financeiro antes de cancelar o pedido.");
      }
      return cancelInTx(tx, this.finance, {
        orgId, actorUserId, orderId: id, status, reason, lines: "ALL", adjustCharge: input.adjustCharge ?? false, expectedChargeCents: input.expectedChargeCents,
        record: writes ? { entryKey: `cancel:${id}`, requestHash: id } : null,
      });
    });
    await announce?.();
    return this.get(orgId, id);
  }

  /**
   * ECOM-13: gera a cobrança do pedido pela autoridade financeira existente (FinanceService),
   * herdando idempotência, timeline e outbox. Garantias: no máximo uma cobrança não cancelada
   * por pedido (lock do pedido + índice parcial único), cliente obrigatório, moeda do pedido e só o que falta cobrar dele
   * (Lote A: sem o cancelado, o devolvido e o que já foi recebido, inclusive em cobranças canceladas).
   */
  async createCharge(orgId: string, actorUserId: string, id: string, input: SalesOrderChargeDto) {
    const order = await this.db.salesOrder.findFirst({
      where: { id, orgId },
      select: { id: true, status: true, customerId: true, currency: true, channel: true },
    });
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    // §26: a POS sale was already received at the counter (PosPayment); a charge would count the revenue twice.
    if (order.channel === "POS") {
      throw new ConflictException("Venda do PDV já foi recebida no caixa; não gere cobrança para ela.");
    }
    if (!order.customerId) {
      throw new BadRequestException("Identifique o cliente do pedido antes de gerar a cobrança.");
    }
    const dueDate = new Date(input.dueDate);
    if (Number.isNaN(dueDate.getTime())) throw new BadRequestException("Vencimento inválido.");
    // Charge.idempotencyKey is globally unique: namespace by organization and order.
    const idempotencyKey = `sales-order-charge:${orgId}:${id}:${input.entryKey}`;
    // Repetição: o valor é o da cobrança já gerada com esta chave, não o que falta agora.
    const generated = await this.db.charge.findFirst({ where: { orgId, salesOrderId: id, idempotencyKey }, select: { amountCents: true } });
    const amountCents = generated?.amountCents ?? (await readOrderMoney(this.db, orgId, id))?.toChargeCents ?? 0;
    if (order.status !== "CANCELED" && amountCents < 1) throw new BadRequestException("Pedido sem valor a cobrar.");
    try {
      await this.finance.createCharge({
        orgId,
        customerId: order.customerId,
        amountCents,
        currency: order.currency,
        dueDate,
        actorUserId,
        notes: `Pedido de venda ${id.slice(0, 8).toUpperCase()}`,
        salesOrderId: id,
        idempotencyKey,
        commercialAdmission: async (tx) => {
          const status = await this.lockOrder(tx, orgId, id);
          if (status === "CANCELED") throw new ConflictException("Pedido cancelado não pode ser cobrado.");
          const active = await tx.charge.findFirst({
            where: { orgId, salesOrderId: id, status: { not: "CANCELED" } },
            select: { id: true },
          });
          if (active) throw new ConflictException("Este pedido já possui uma cobrança ativa.");
          if ((await readOrderMoney(tx, orgId, id))?.toChargeCents !== amountCents) {
            throw new ConflictException("O valor a cobrar mudou. Atualize o pedido e confira antes de gerar a cobrança.");
          }
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        throw new ConflictException("Este pedido já possui uma cobrança ativa.");
      }
      throw error;
    }
    return this.get(orgId, id);
  }

  /**
   * ECOM-12: devolução parcial ou total de pedido EXPEDIDO.
   * - Unidades devolvidas por linha nunca excedem as vendidas (incremento condicional + CHECK).
   * - Itens VENDÁVEIS voltam ao saldo vendável; AVARIADOS entram no saldo de avariados (ECOM-04),
   *   que nunca é reservado nem vendido. Kit devolve seus componentes.
   * - O valor devolvido sai do pedido. A cobrança só muda se quem devolve escolher ajustá-la; senão fica suspensa. O
   *   reembolso é registrado à parte, no Financeiro.
   *
   * `pos` (Comercial · Lote 7): venda do PDV só volta com o registro do reembolso, na MESMA transação. `verify` roda com
   * a venda travada e antes de tocar no estoque (o caixa é travado antes dos produtos, como na venda); `settle` grava os
   * reembolsos. Se qualquer parte falhar, nada fica gravado.
   */
  async returnOrder(orgId: string, actorUserId: string, id: string, input: SalesReturnDto, pos?: PosReturnHooks) {
    const reason = checkReason(input.reason, "Informe o motivo da devolução.");
    const pairs = input.lines.map((l) => `${l.orderLineId}:${l.condition}`);
    if (new Set(pairs).size !== pairs.length) {
      throw new BadRequestException("Agrupe a quantidade de cada item por condição.");
    }
    const fingerprint = (r: { salesOrderId: string; reason: string; lines: Array<{ orderLineId: string; quantity: number; condition: string }> }) =>
      JSON.stringify([
        r.salesOrderId,
        r.reason,
        r.lines.map((l) => [l.orderLineId, l.condition, l.quantity]).sort((a, b) => String(a).localeCompare(String(b))),
      ]);
    const requested = fingerprint({ salesOrderId: id, reason, lines: input.lines });
    const replay = async () => {
      const saved = await this.db.salesReturn.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
        include: { lines: { select: { orderLineId: true, quantity: true, condition: true } } },
      });
      if (!saved) return false;
      if (fingerprint(saved) !== requested) {
        throw new ConflictException("A chave desta devolução já foi usada com outros dados. Confira antes de tentar novamente.");
      }
      return true;
    };
    if (await replay()) return this.get(orgId, id);
    let announce: Awaited<ReturnType<typeof settleCharge>> = null;
    try {
      await this.db.$transaction(async (tx) => {
        const status = await this.lockOrder(tx, orgId, id);
        if (await tx.salesReturn.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } })) return;
        if (status === "CANCELED") {
          throw new ConflictException("Pedido cancelado não aceita devolução.");
        }
        const order = await tx.salesOrder.findUniqueOrThrow({
          where: { id_orgId: { id, orgId } },
          select: { subtotalCents: true, discountCents: true, currency: true, channel: true },
        });
        if ((order.channel === "POS") !== Boolean(pos)) {
          throw new ConflictException(pos ? "Venda do PDV não encontrada." : "Venda do PDV é devolvida no PDV, junto com o reembolso.");
        }
        const lineIds = [...new Set(input.lines.map((l) => l.orderLineId))];
        const every = await tx.salesOrderLine.findMany({
          where: { orgId, salesOrderId: id },
          include: { product: { select: { kind: true } } },
          orderBy: { id: "asc" },
        });
        const orderLines = every.filter((l) => lineIds.includes(l.id));
        if (orderLines.length !== lineIds.length) throw new BadRequestException("Há itens que não pertencem a este pedido.");
        const excess = orderLines.find((line) => line.returnedQuantity + input.lines.filter((l) => l.orderLineId === line.id).reduce((sum, l) => sum + l.quantity, 0) > line.shippedQuantity);
        if (excess) throw new ConflictException(`A devolução de ${excess.sku} excede as unidades enviadas. Nada foi registrado.`);
        const before = pos ? null : await readOrderMoney(tx, orgId, id);
        const [previous, canceled] = await Promise.all([
          tx.salesReturn.aggregate({ where: { orgId, salesOrderId: id }, _sum: { creditCents: true } }),
          tx.salesOrderCancellation.aggregate({ where: { orgId, salesOrderId: id }, _sum: { valueCents: true } }),
        ]);
        const credits = returnCredits(order, every, (previous._sum.creditCents ?? 0) + (canceled._sum.valueCents ?? 0), input.lines);
        const creditCents = credits.reduce((sum, cents) => sum + cents, 0);
        await pos?.verify(tx, creditCents);
        // ECOM-03: a returned kit gives back the components of the revision actually sold and shipped.
        const partsOf = await lineParts(tx, orgId, orderLines.map((l) => ({ productId: l.productId, kind: l.product.kind, kitRevisionId: l.kitRevisionId })));
        const byLine = new Map(orderLines.map((l) => [l.id, l]));
        for (const line of orderLines) {
          const quantity = input.lines.filter((l) => l.orderLineId === line.id).reduce((sum, l) => sum + l.quantity, 0);
          const changed = await tx.$executeRaw`
            UPDATE "SalesOrderLine" SET "returnedQuantity" = "returnedQuantity" + ${quantity}::integer
            WHERE id = ${line.id} AND "orgId" = ${orgId}
              AND "returnedQuantity" + ${quantity}::integer <= "shippedQuantity"
          `;
          if (!changed) {
            throw new ConflictException(`A devolução de ${line.sku} excede as unidades enviadas. Nada foi registrado.`);
          }
        }
        const lines = input.lines.map((l, index) => {
          const line = byLine.get(l.orderLineId)!;
          return { orgId, orderLineId: line.id, productId: line.productId, quantity: l.quantity, condition: l.condition, creditCents: credits[index] };
        });
        const created = await tx.salesReturn.create({
          data: { orgId, salesOrderId: id, entryKey: input.entryKey, reason, creditCents, currency: order.currency, actorUserId },
        });
        await tx.salesReturnLine.createMany({ data: lines.map((l) => ({ ...l, returnId: created.id })) });
        // A cobrança antes dos produtos: a mesma ordem de travas do cancelamento. A venda do PDV é reembolsada no caixa.
        if (!pos) {
          const after = await readOrderMoney(tx, orgId, id);
          announce = await settleCharge(tx, this.finance, after, {
            orgId, actorUserId, orderId: id, reason, adjustCharge: input.adjustCharge, expectedChargeCents: input.expectedChargeCents,
          });
          await writeAudit(tx, {
            orgId, actorUserId, action: "SALES_ORDER_RETURNED", entityType: "SalesOrder", entityId: id, context: "Devolução registrada",
            metadata: {
              reason, salesReturnId: created.id, valueCents: creditCents, chargeAdjusted: announce !== null,
              items: lines.map((l) => `${l.quantity} × ${byLine.get(l.orderLineId)!.name}${l.condition === "DAMAGED" ? " (avariado)" : ""}`).join(", "),
              before: auditedMoney(before), after: auditedMoney(announce ? await readOrderMoney(tx, orgId, id) : after),
            },
          });
        }
        // ECOM-04: sellable units return to onHand; damaged units go to damagedQuantity (never reservable).
        const restock = new Map<string, number>();
        for (const l of lines) {
          const line = byLine.get(l.orderLineId)!;
          const parts = partsOf({ productId: line.productId, kind: line.product.kind, kitRevisionId: line.kitRevisionId }, l.quantity);
          for (const [productId, quantity] of parts) {
            const key = `${productId}|${l.condition}`;
            restock.set(key, (restock.get(key) ?? 0) + quantity);
          }
        }
        for (const [key, quantity] of [...restock.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
          const [productId, condition] = key.split("|") as [string, "SELLABLE" | "DAMAGED"];
          const changed =
            condition === "SELLABLE"
              ? await tx.$executeRaw`
                  UPDATE "InventoryProduct" SET "onHand" = "onHand" + ${quantity}::integer
                  WHERE id = ${productId} AND "orgId" = ${orgId} AND "onHand" <= ${INT_MAX - quantity}::integer
                `
              : await tx.$executeRaw`
                  UPDATE "InventoryProduct" SET "damagedQuantity" = "damagedQuantity" + ${quantity}::integer
                  WHERE id = ${productId} AND "orgId" = ${orgId} AND "damagedQuantity" <= ${INT_MAX - quantity}::integer
                `;
          if (!changed) throw new ConflictException("Limite de estoque excedido. Nada foi registrado.");
          await tx.stockMovement.create({
            data: {
              orgId,
              productId,
              salesReturnId: created.id,
              bucket: condition,
              direction: "IN",
              quantity,
              actorUserId,
              entryKey: randomUUID(),
              reason: condition === "SELLABLE" ? "Devolução de venda · item vendável" : "Devolução de venda · item avariado",
            },
          });
        }
        await pos?.settle(tx, { id: created.id, creditCents });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002" && (await replay())) return this.get(orgId, id);
      throw error;
    }
    await announce?.();
    if (!(await replay())) throw new ConflictException("A devolução não foi confirmada. Confira o pedido antes de tentar novamente.");
    return this.get(orgId, id);
  }

  /** ECOM-15 — ABC curve as CSV (same calculation as the screen; spreadsheet formulas neutralized). */
  async abcCsv(orgId: string, query: AbcQueryDto) {
    const report = await this.abc(orgId, query);
    const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const pct = (value: number | null) => (value === null ? "" : value.toFixed(2).replace(".", ","));
    if (report.tree) {
      // ECOM-15 tree view: one line per category (depth-first), own and consolidated values side by side; only the
      // main categories carry a class. The file name and the first column identify the mode.
      const byRoot = new Map(report.rows.map((r) => [r.categoryId, r]));
      const names = new Map(report.tree.nodes.map((n) => [n.categoryId, n.name]));
      const header = [
        "visao", "posicao", "classe", "nivel", "categoria", "categoria_pai", "situacao",
        "quantidade_propria", "faturamento_proprio", "margem_propria",
        "pedidos_consolidados", "quantidade_consolidada", "faturamento_consolidado", "margem_consolidada",
        "participacao_pct", "acumulado_pct", "faturamento_estimado_categoria_atual", "margem_completa", "faturamento_custo_desconhecido",
      ];
      const lines = [
        header.join(";"),
        ...report.tree.nodes.map((n) => {
          const root = n.depth === 0 ? byRoot.get(n.categoryId) : undefined;
          return [
            "arvore (hierarquia atual)", root?.rank ?? "", n.depth === 0 ? root?.abcClass ?? "sem contribuição" : "", n.depth + 1, n.name,
            n.parentId ? names.get(n.parentId) ?? "" : "", n.active ? "ativa" : "inativa",
            n.own.quantity, money(n.own.revenueCents), money(n.own.marginCents),
            n.consolidated.orders, n.consolidated.quantity, money(n.consolidated.revenueCents), money(n.consolidated.marginCents),
            pct(report.total > 0 ? Math.round((n.consolidated.value / report.total) * 10000) / 100 : null), pct(root?.cumulativePct ?? null),
            n.consolidated.estimatedRevenueCents ? money(n.consolidated.estimatedRevenueCents) : "",
            n.consolidated.unknownCostLines === 0 ? "sim" : "nao", money(n.consolidated.unknownCostRevenueCents),
          ].map((v) => csvCell(v)).join(";");
        }),
        ...[report.unidentified, report.legacyUnclassified].filter((b) => b !== null).map((b) =>
          ["arvore (hierarquia atual)", "", "sem classe", "", b!.name, "", "", "", "", "", b!.orders, b!.quantity, money(b!.revenueCents), money(b!.marginCents), "", "", "",
            b!.marginComplete ? "sim" : "nao", money(b!.unknownCostRevenueCents)].map((v) => csvCell(v)).join(";"),
        ),
      ];
      return {
        filename: `curva-abc-categorias-arvore-${report.month}-${report.metric}.csv`,
        csv: "\uFEFF" + lines.join("\r\n") + "\r\n",
        month: report.month,
        metric: report.metric,
        currency: report.currency,
      };
    }
    const customer = report.dimension !== "product";
    const category = report.dimension === "category";
    const header = customer
      ? ["posicao", "classe", category ? "categoria" : "cliente", "pedidos", "quantidade_liquida", "faturamento_liquido", "margem", "participacao_pct", "acumulado_pct"]
      : ["posicao", "classe", "sku", "produto", "quantidade_liquida", "faturamento_liquido", "margem", "participacao_pct", "acumulado_pct"];
    // ECOM-15: by category, the portion of each row coming from sales without a recorded category (estimated).
    if (category) header.push("faturamento_estimado_categoria_atual");
    // Margin integrity (appended at the end to keep older files' columns in place).
    header.push("margem_completa", "faturamento_custo_desconhecido");
    const integrityCells = (row: { marginComplete: boolean; unknownCostRevenueCents: number }) => [
      row.marginComplete ? "sim" : "nao",
      money(row.unknownCostRevenueCents),
    ];
    const extra = (row: AbcReportRow) => [...(category ? [row.estimated ? money(row.estimated.revenueCents) : ""] : []), ...integrityCells(row)];
    const outside = (bucket: { name: string; orders: number; quantity: number; revenueCents: number; marginCents: number; marginComplete: boolean; unknownCostRevenueCents: number } | null) =>
      bucket
        ? [["", "sem classe", bucket.name, bucket.orders, bucket.quantity, money(bucket.revenueCents), money(bucket.marginCents), "", "", ...(category ? [""] : []), ...integrityCells(bucket)].map((v) => csvCell(v)).join(";")]
        : [];
    const lines = [
      header.join(";"),
      ...report.rows.map((row) =>
        (customer
          ? [row.rank ?? "", row.abcClass ?? "sem contribuição", row.name, row.orders, row.quantity, money(row.revenueCents), money(row.marginCents), pct(row.sharePct), pct(row.cumulativePct), ...extra(row)]
          : [row.rank ?? "", row.abcClass ?? "sem contribuição", row.sku, row.name, row.quantity, money(row.revenueCents), money(row.marginCents), pct(row.sharePct), pct(row.cumulativePct), ...integrityCells(row)]
        )
          .map((value) => csvCell(value))
          .join(";"),
      ),
      ...(customer ? outside(report.unidentified) : []),
      ...(category ? outside(report.legacyUnclassified) : []),
    ];
    return {
      filename: `curva-abc-${report.dimension === "customer" ? "clientes-" : report.dimension === "category" ? "categorias-" : ""}${report.month}-${report.metric}.csv`,
      csv: "\uFEFF" + lines.join("\r\n") + "\r\n",
      month: report.month,
      metric: report.metric,
      currency: report.currency,
    };
  }

  /**
   * Aggregates shipped lines (net of returns, historical cost from the line) in SQL, grouped by product
   * or by customer. Uses the (orgId, status, fulfilledAt) index; amounts are summed as bigint.
   * Tenant isolation: orders are filtered by orgId and lines can only belong to an order of the same
   * organization (composite FK SalesOrderLine(salesOrderId, orgId) → SalesOrder(id, orgId)). The join is
   * on salesOrderId alone on purpose: repeating "l.orgId = o.orgId" let the planner, with stale statistics,
   * scan every line of the organization for each order (quadratic, ~3 s for 6.000 lines).
   * Customer names are looked up after aggregation (one lookup per customer, not per line).
   */
  private async abcAggregates(
    orgId: string,
    currency: string,
    start: Date,
    end: Date,
    dimension: "product" | "customer",
  ): Promise<AbcAggregate[]> {
    const rows =
      dimension === "product"
        ? await this.db.$queryRaw<Array<{ key: string; label: string; sku: string; orders: bigint; quantity: bigint; revenue: bigint; margin: bigint; unknown_lines: bigint; unknown_revenue: bigint }>>`
            SELECT l."productId" AS key, MAX(l.name) AS label, MIN(l.sku) AS sku,
                   COUNT(DISTINCT o.id) AS orders,
                   SUM(l.quantity - l."returnedQuantity" - l."canceledQuantity")::bigint AS quantity,
                   SUM(l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity"))::bigint AS revenue,
                   SUM(CASE WHEN l."unitCostKnown" THEN (l."unitPriceCents" - l."unitCostCents")::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") ELSE 0 END)::bigint AS margin,
                   COUNT(*) FILTER (WHERE NOT l."unitCostKnown" AND l.quantity - l."returnedQuantity" - l."canceledQuantity" > 0) AS unknown_lines,
                   SUM(CASE WHEN l."unitCostKnown" THEN 0 ELSE l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") END)::bigint AS unknown_revenue
            FROM "SalesOrder" o
            JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id
            WHERE o."orgId" = ${orgId} AND o.status = 'FULFILLED' AND o."fulfilledAt" >= ${start} AND o."fulfilledAt" < ${end}
              AND o.currency = ${currency}
            GROUP BY l."productId"`
        : await this.db.$queryRaw<Array<{ key: string | null; label: string | null; sku: null; orders: bigint; quantity: bigint; revenue: bigint; margin: bigint; unknown_lines: bigint; unknown_revenue: bigint }>>`
            SELECT agg.key, c.name AS label, NULL AS sku, agg.orders, agg.quantity, agg.revenue, agg.margin, agg.unknown_lines, agg.unknown_revenue
            FROM (
              SELECT o."customerId" AS key,
                     COUNT(DISTINCT o.id) AS orders,
                     SUM(l.quantity - l."returnedQuantity" - l."canceledQuantity")::bigint AS quantity,
                     SUM(l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity"))::bigint AS revenue,
                     SUM(CASE WHEN l."unitCostKnown" THEN (l."unitPriceCents" - l."unitCostCents")::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") ELSE 0 END)::bigint AS margin,
                   COUNT(*) FILTER (WHERE NOT l."unitCostKnown" AND l.quantity - l."returnedQuantity" - l."canceledQuantity" > 0) AS unknown_lines,
                   SUM(CASE WHEN l."unitCostKnown" THEN 0 ELSE l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") END)::bigint AS unknown_revenue
              FROM "SalesOrder" o
              JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id
              WHERE o."orgId" = ${orgId} AND o.status = 'FULFILLED' AND o."fulfilledAt" >= ${start} AND o."fulfilledAt" < ${end}
                AND o.currency = ${currency}
              GROUP BY o."customerId"
            ) agg
            LEFT JOIN "Customer" c ON c.id = agg.key AND c."orgId" = ${orgId}`;
    return rows.map((r) => ({
      key: r.key,
      label: r.key === null ? UNIDENTIFIED_CUSTOMER_LABEL : r.label ?? "Cliente",
      sku: r.sku,
      orders: safe(r.orders),
      quantity: safe(r.quantity),
      revenueCents: safe(r.revenue),
      marginCents: safe(r.margin),
      unknownCostLines: safe(r.unknown_lines),
      unknownCostRevenueCents: safe(r.unknown_revenue),
    }));
  }

  /**
   * ECOM-15 — aggregates by category, keeping the commercial history:
   * - lines with a snapshot (categoryCaptured) use the category recorded at the time of sale (or none);
   * - lines sold before the snapshot existed (legacy) use the product's CURRENT category (variant → parent),
   *   returned separately so the report can flag them as estimated or isolate them.
   * Products join the line by primary key (composite FK keeps the organization); names after aggregation.
   */
  private async abcCategoryAggregates(orgId: string, currency: string, start: Date, end: Date) {
    const rows = await this.db.$queryRaw<Array<{ captured: boolean; key: string | null; label: string | null; orders: bigint; quantity: bigint; revenue: bigint; margin: bigint; unknown_lines: bigint; unknown_revenue: bigint }>>`
      SELECT agg.captured, agg.key, c.name AS label, agg.orders, agg.quantity, agg.revenue, agg.margin, agg.unknown_lines, agg.unknown_revenue
      FROM (
        SELECT l."categoryCaptured" AS captured,
               CASE WHEN l."categoryCaptured" THEN l."categoryId" ELSE COALESCE(p."categoryId", pp."categoryId") END AS key,
               COUNT(DISTINCT o.id) AS orders,
               SUM(l.quantity - l."returnedQuantity" - l."canceledQuantity")::bigint AS quantity,
               SUM(l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity"))::bigint AS revenue,
               SUM(CASE WHEN l."unitCostKnown" THEN (l."unitPriceCents" - l."unitCostCents")::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") ELSE 0 END)::bigint AS margin,
                   COUNT(*) FILTER (WHERE NOT l."unitCostKnown" AND l.quantity - l."returnedQuantity" - l."canceledQuantity" > 0) AS unknown_lines,
                   SUM(CASE WHEN l."unitCostKnown" THEN 0 ELSE l."unitPriceCents"::bigint * (l.quantity - l."returnedQuantity" - l."canceledQuantity") END)::bigint AS unknown_revenue
        FROM "SalesOrder" o
        JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id
        JOIN "InventoryProduct" p ON p.id = l."productId"
        LEFT JOIN "InventoryProduct" pp ON pp.id = p."parentId"
        WHERE o."orgId" = ${orgId} AND o.status = 'FULFILLED' AND o."fulfilledAt" >= ${start} AND o."fulfilledAt" < ${end}
          AND o.currency = ${currency}
        GROUP BY 1, 2
      ) agg
      LEFT JOIN "ProductCategory" c ON c.id = agg.key AND c."orgId" = ${orgId}`;
    return rows.map((r) => ({
      captured: r.captured,
      key: r.key,
      label: r.label ?? "Categoria",
      orders: safe(r.orders),
      quantity: safe(r.quantity),
      revenueCents: safe(r.revenue),
      marginCents: safe(r.margin),
      unknownCostLines: safe(r.unknown_lines),
      unknownCostRevenueCents: safe(r.unknown_revenue),
    }));
  }

  /**
   * Curva ABC sobre pedidos EXPEDIDOS no mês civil da empresa, por produto (padrão) ou por cliente (ECOM-15).
   * Receita = valor bruto das linhas líquido de devoluções (sem frete e sem rateio do desconto do pedido);
   * margem = (preço − custo registrado na venda) × quantidade. Apenas a moeda atual da empresa.
   * Por cliente: pedidos sem cliente formam uma linha explícita, contada no total mas sem classe;
   * `reconciliation` prova que clientes identificados + sem cliente = total por produto, em todas as métricas.
   */
  async abc(orgId: string, query: AbcQueryDto) {
    const org = await this.db.organization.findUnique({
      where: { id: orgId },
      select: { currency: true, timezone: true },
    });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const thresholds = { aPct: query.aPct ?? 80, bPct: query.bPct ?? 95 };
    try {
      validateAbcThresholds(thresholds);
    } catch {
      throw new BadRequestException("Limites inválidos: A deve ser menor que B.");
    }
    let range: ReturnType<typeof zonedMonthBounds>;
    try {
      range = zonedMonthBounds(org.timezone, query.month);
    } catch {
      throw new BadRequestException("Mês inválido. Use AAAA-MM.");
    }
    const metric = query.metric ?? "revenue";
    const dimension = query.dimension ?? "product";
    const categoryView = query.categoryView ?? "analytic";
    if (categoryView === "tree" && dimension !== "category") throw new BadRequestException("A visão em árvore existe apenas para a curva por categoria.");
    const valueOf = (r: AbcAggregate) => (metric === "quantity" ? r.quantity : metric === "margin" ? r.marginCents : r.revenueCents);
    const [products, customers, otherCurrencyOrders] = await Promise.all([
      this.abcAggregates(orgId, org.currency, range.start, range.end, "product"),
      dimension === "customer" ? this.abcAggregates(orgId, org.currency, range.start, range.end, "customer") : Promise.resolve([]),
      this.db.salesOrder.count({
        where: { orgId, status: "FULFILLED", fulfilledAt: { gte: range.start, lt: range.end }, currency: { not: org.currency } },
      }),
    ]);
    const sum = (rows: AbcAggregate[]) => ({
      quantity: rows.reduce((n, r) => n + r.quantity, 0),
      revenueCents: rows.reduce((n, r) => n + r.revenueCents, 0),
      marginCents: rows.reduce((n, r) => n + r.marginCents, 0),
      unknownCostLines: rows.reduce((n, r) => n + r.unknownCostLines, 0),
      unknownCostRevenueCents: rows.reduce((n, r) => n + r.unknownCostRevenueCents, 0),
    });
    const productTotals = sum(products);
    const base = {
      month: range.month,
      timezone: org.timezone,
      currency: org.currency,
      metric,
      dimension,
      thresholds,
      excludedOtherCurrencyOrders: otherCurrencyOrders,
      generatedAt: new Date().toISOString(),
      grandTotal: valueOf({ ...productTotals, key: null, label: "", sku: null, orders: 0 }),
      // Margin integrity: margins add only lines with known cost; the unknown part is reported, never treated as zero.
      margin: {
        knownCents: productTotals.marginCents,
        complete: productTotals.unknownCostLines === 0,
        unknownCostLines: productTotals.unknownCostLines,
        unknownCostRevenueCents: productTotals.unknownCostRevenueCents,
        policy:
          "A margem considera apenas itens com custo conhecido na data da venda. Itens com custo desconhecido entram no faturamento e na quantidade, mas ficam fora da margem.",
      },
    };
    if (dimension === "product") {
      const { total, rows } = classifyAbc(products.map((r) => ({ ...r, key: r.key as string, value: valueOf(r) })), thresholds);
      return {
        ...base,
        total,
        unidentified: null,
        reconciliation: null,
        rows: rows.map(({ item, ...row }): AbcReportRow => ({
          productId: item.key, customerId: null, categoryId: null, sku: item.sku, name: item.label, orders: item.orders,
          quantity: item.quantity, revenueCents: item.revenueCents, marginCents: item.marginCents, value: item.value, estimated: null, ...integrity(item), ...row,
        })),
        legacy: null,
        legacyUnclassified: null,
        categoryView: null,
        tree: null,
      };
    }
    if (dimension === "category") {
      return this.abcByCategory(orgId, org.currency, range, query.legacyPolicy ?? "current", thresholds, valueOf, base, productTotals, sum, categoryView);
    }
    const identified = customers.filter((r) => r.key !== null);
    const anonymous = customers.find((r) => r.key === null) ?? null;
    const { total, rows } = classifyAbc(identified.map((r) => ({ ...r, key: r.key as string, value: valueOf(r) })), thresholds);
    const customerTotals = sum(customers);
    return {
      ...base,
      total,
      unidentified: anonymous
        ? { name: UNIDENTIFIED_CUSTOMER_LABEL, orders: anonymous.orders, quantity: anonymous.quantity, revenueCents: anonymous.revenueCents, marginCents: anonymous.marginCents, value: valueOf(anonymous), ...integrity(anonymous) }
        : null,
      reconciliation: {
        productTotals,
        customerTotals,
        matches:
          productTotals.quantity === customerTotals.quantity &&
          productTotals.revenueCents === customerTotals.revenueCents &&
          productTotals.marginCents === customerTotals.marginCents &&
          productTotals.unknownCostRevenueCents === customerTotals.unknownCostRevenueCents,
        policy: "Pedidos sem cliente entram no total em uma linha própria, sem classe ABC.",
      },
      rows: rows.map(({ item, ...row }): AbcReportRow => ({
        productId: null, customerId: item.key, categoryId: null, sku: null, name: item.label, orders: item.orders,
        quantity: item.quantity, revenueCents: item.revenueCents, marginCents: item.marginCents, value: item.value, estimated: null, ...integrity(item), ...row,
      })),
      legacy: null,
      legacyUnclassified: null,
      categoryView: null,
      tree: null,
    };
  }

  /**
   * ECOM-15 — tree of categories with own and consolidated values. Distinct orders per category come from the same
   * attribution as the aggregates (recorded category; legacy sales follow legacyPolicy and are left out of the tree
   * when they have no category or legacyPolicy is "separate").
   */
  private async abcCategoryTree(
    orgId: string,
    currency: string,
    range: { start: Date; end: Date },
    legacyPolicy: AbcLegacyPolicy,
    categories: Map<string, { total: AbcAggregate; estimated: AbcAggregate | null }>,
    valueOf: (r: AbcAggregate) => number,
  ): Promise<{ nodes: AbcTreeNode[]; reconciles: boolean }> {
    const [all, pairs] = await Promise.all([
      this.db.productCategory.findMany({ where: { orgId }, select: { id: true, name: true, parentId: true, active: true } }),
      this.db.$queryRaw<Array<{ order_id: string; key: string }>>`
        SELECT DISTINCT o.id AS order_id,
               CASE WHEN l."categoryCaptured" THEN l."categoryId" ELSE COALESCE(p."categoryId", pp."categoryId") END AS key
        FROM "SalesOrder" o
        JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id
        JOIN "InventoryProduct" p ON p.id = l."productId"
        LEFT JOIN "InventoryProduct" pp ON pp.id = p."parentId"
        WHERE o."orgId" = ${orgId} AND o.status = 'FULFILLED' AND o."fulfilledAt" >= ${range.start} AND o."fulfilledAt" < ${range.end}
          AND o.currency = ${currency}
          AND (l."categoryCaptured" ${legacyPolicy === "separate" ? Prisma.sql`` : Prisma.sql`OR TRUE`})
          AND CASE WHEN l."categoryCaptured" THEN l."categoryId" ELSE COALESCE(p."categoryId", pp."categoryId") END IS NOT NULL`,
    ]);
    const ordersOf = new Map<string, Set<string>>();
    for (const pair of pairs) ordersOf.set(pair.key, (ordersOf.get(pair.key) ?? new Set()).add(pair.order_id));
    const own = new Map<string, TreeOwn>([...categories].map(([id, e]) => [id, { total: pickAmounts(e.total), estimated: e.estimated ? pickAmounts(e.estimated) : null }]));
    const nodes = buildAbcTree(all, own, ordersOf, (a) => valueOf({ key: null, label: "", sku: null, ...a }));
    return { nodes, reconciles: treeReconciles(nodes) };
  }

  /**
   * ECOM-15 — ABC by category preserving the commercial history. Three groups never mix silently:
   * sales with a recorded category (classified), new sales without category (own row, no class) and sales
   * recorded before the snapshot existed (legacy). With legacyPolicy "current", legacy sales are attributed to
   * the product's current category and each row discloses that estimated portion; legacy sales whose product
   * has no category today go to their own row. With "separate", every legacy sale stays in that row.
   */
  private async abcByCategory<B extends object>(
    orgId: string,
    currency: string,
    range: { start: Date; end: Date },
    legacyPolicy: AbcLegacyPolicy,
    thresholds: { aPct: number; bPct: number },
    valueOf: (r: AbcAggregate) => number,
    base: B,
    productTotals: { quantity: number; revenueCents: number; marginCents: number; unknownCostLines: number; unknownCostRevenueCents: number },
    sum: (rows: AbcAggregate[]) => { quantity: number; revenueCents: number; marginCents: number; unknownCostLines: number; unknownCostRevenueCents: number },
    view: AbcCategoryView = "analytic",
  ) {
    const parts = await this.abcCategoryAggregates(orgId, currency, range.start, range.end);
    const zero = (key: string | null, label: string): AbcAggregate => ({
      key, label, sku: null, orders: 0, quantity: 0, revenueCents: 0, marginCents: 0, unknownCostLines: 0, unknownCostRevenueCents: 0,
    });
    const add = (into: AbcAggregate, part: Omit<AbcAggregate, "key" | "label" | "sku">) => {
      into.unknownCostLines += part.unknownCostLines;
      into.unknownCostRevenueCents += part.unknownCostRevenueCents;
      into.orders += part.orders;
      into.quantity += part.quantity;
      into.revenueCents += part.revenueCents;
      into.marginCents += part.marginCents;
    };
    const categories = new Map<string, { total: AbcAggregate; estimated: AbcAggregate | null }>();
    let uncategorized: AbcAggregate | null = null;
    let legacyBucket: AbcAggregate | null = null;
    const legacyAll = zero(null, "legacy");
    for (const part of parts) {
      if (!part.captured) add(legacyAll, part);
      if (part.captured && part.key === null) add((uncategorized ??= zero(null, UNCATEGORIZED_LABEL)), part);
      else if (!part.captured && (part.key === null || legacyPolicy === "separate")) add((legacyBucket ??= zero(null, LEGACY_UNCATEGORIZED_LABEL)), part);
      else {
        const entry = categories.get(part.key!) ?? { total: zero(part.key, part.label), estimated: null };
        add(entry.total, part);
        if (!part.captured) add((entry.estimated ??= zero(part.key, part.label)), part);
        categories.set(part.key!, entry);
      }
    }
    // ECOM-15 tree view: own values (by the category recorded on each sale) consolidated up the CURRENT hierarchy.
    const tree = view === "tree" ? await this.abcCategoryTree(orgId, currency, range, legacyPolicy, categories, valueOf) : null;
    const classified =
      tree === null
        ? [...categories.values()].map((e) => ({ total: e.total, estimated: e.estimated }))
        : tree.nodes.filter((n) => n.depth === 0).map((n) => ({
            total: { key: n.categoryId, label: n.name, sku: null, ...pickAmounts(n.consolidated) } as AbcAggregate,
            estimated: n.consolidated.estimatedRevenueCents ? ({ key: n.categoryId, label: n.name, sku: null, orders: 0, quantity: 0, revenueCents: n.consolidated.estimatedRevenueCents, marginCents: 0, unknownCostLines: 0, unknownCostRevenueCents: 0 } as AbcAggregate) : null,
          }));
    const classifiedBy = new Map(classified.map((e) => [e.total.key as string, e]));
    const { total, rows } = classifyAbc(classified.map((e) => ({ ...e.total, key: e.total.key as string, value: valueOf(e.total) })), thresholds);
    const outside = (bucket: AbcAggregate | null) =>
      bucket
        ? { name: bucket.label, orders: bucket.orders, quantity: bucket.quantity, revenueCents: bucket.revenueCents, marginCents: bucket.marginCents, value: valueOf(bucket), ...integrity(bucket) }
        : null;
    const groupTotals = sum([...classified.map((e) => e.total), ...[uncategorized, legacyBucket].filter((b): b is AbcAggregate => b !== null)]);
    const legacyPolicyText =
      legacyPolicy === "current"
        ? "Vendas antigas, registradas antes da gravação da categoria, usam a categoria atual do produto e aparecem como estimadas."
        : "Vendas antigas, registradas antes da gravação da categoria, ficam todas em uma linha própria.";
    return {
      ...base,
      total,
      unidentified: outside(uncategorized),
      legacyUnclassified: outside(legacyBucket),
      legacy: legacyAll.orders
        ? { policy: legacyPolicy, orders: legacyAll.orders, quantity: legacyAll.quantity, revenueCents: legacyAll.revenueCents, marginCents: legacyAll.marginCents, value: valueOf(legacyAll) }
        : null,
      reconciliation: {
        productTotals,
        customerTotals: groupTotals,
        matches:
          productTotals.quantity === groupTotals.quantity &&
          productTotals.revenueCents === groupTotals.revenueCents &&
          productTotals.marginCents === groupTotals.marginCents &&
          productTotals.unknownCostRevenueCents === groupTotals.unknownCostRevenueCents,
        policy:
          "Cada venda usa a categoria gravada na data da venda. Vendas sem categoria entram no total em uma linha própria, sem classe ABC. " +
          legacyPolicyText,
        // Tree view: sum of the own values of every category = sum of the consolidated values of the roots.
        hierarchyMatches: tree === null ? null : tree.reconciles,
      },
      categoryView: view,
      tree:
        tree === null
          ? null
          : {
              nodes: tree.nodes,
              policy:
                "Visão em árvore: cada venda continua na categoria gravada na data da venda (valor próprio) e é somada às categorias-pai pela hierarquia ATUAL (valor consolidado). " +
                "A hierarquia não é histórica: se categorias foram reorganizadas, o consolidado reflete a organização de hoje. " +
                "Apenas as categorias principais recebem classe ABC; pedidos são contados uma única vez em cada nível.",
            },
      rows: rows.map(({ item, ...row }): AbcReportRow => {
        const estimated = classifiedBy.get(item.key)!.estimated;
        return {
          productId: null, customerId: null, categoryId: item.key, sku: null, name: item.label, orders: item.orders,
          quantity: item.quantity, revenueCents: item.revenueCents, marginCents: item.marginCents, value: item.value, ...integrity(item),
          estimated: estimated
            ? { orders: estimated.orders, quantity: estimated.quantity, revenueCents: estimated.revenueCents, marginCents: estimated.marginCents, value: valueOf(estimated) }
            : null,
          ...row,
        };
      }),
    };
  }
}

@Controller("commerce/sales-orders")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class SalesOrdersController {
  constructor(private readonly service: SalesOrdersService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get() list(
    @Org() org: string,
    @Query("page") page?: string,
    @Query("status") status?: string,
    @Query("q") q?: string,
    @Query("charge") charge?: string,
  ) {
    return this.service.list(org, page ? Number(page) : 1, status || undefined, typeof q === "string" ? q : "", charge || undefined);
  }
  /** TEMPORÁRIO, com `:id/picking`. Remoção: Plano Mestre, 23.1. */
  /** Sem `page`, responde a lista simples que a Web anterior ao Lote 1 (produção `c721fe0`) lê. */
  @Get("picking-queue") async pickingQueue(@Org() org: string, @Query("page") page?: string, @Query("q") q?: string) {
    const queue = await this.service.pickingQueue(org, page ? Number(page) : 1, typeof q === "string" ? q : "");
    return page === undefined ? queue.items : queue;
  }
  @Get("abc") abc(@Org() org: string, @Query() query: AbcQueryDto) {
    return this.service.abc(org, query);
  }
  @Get("abc/export") abcExport(@Org() org: string, @Query() query: AbcQueryDto) {
    return this.service.abcCsv(org, query);
  }
  @Get(":id") get(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.get(org, id);
  }
  @Get(":id/picking") pickingOrder(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.pickingOrder(org, id);
  }
  @Post() create(@Org() org: string, @User() user: any, @Body() body: CreateSalesOrderDto) {
    return this.service.create(org, this.actor(user), body);
  }
  @Post(":id/shipments") ship(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ShipmentDto,
  ) {
    return this.service.ship(org, this.actor(user), id, body);
  }
  /** TEMPORÁRIO: só a Web anterior ao Lote 5 envia tudo por aqui. Remoção: Plano Mestre, 23.1. */
  @Post(":id/fulfill") fulfill(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.fulfill(org, this.actor(user), id);
  }
  @Post(":id/charge") charge(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: SalesOrderChargeDto,
  ) {
    return this.service.createCharge(org, this.actor(user), id, body);
  }
  @Post(":id/returns") returnOrder(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: SalesReturnDto,
  ) {
    return this.service.returnOrder(org, this.actor(user), id, body);
  }
  @Post(":id/cancel") cancel(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: CancelSalesOrderDto,
  ) {
    return this.service.cancel(org, this.actor(user), id, body);
  }
}
