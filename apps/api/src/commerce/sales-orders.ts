import { randomUUID } from "node:crypto";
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
import { FinanceService } from "../finance/finance.service";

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

export class CancelSalesOrderDto {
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

export class SalesReturnDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];
}

/**
 * Crédito sugerido de uma devolução: preço × quantidade com rateio proporcional do desconto
 * do pedido, arredondado para baixo (nunca restitui mais do que foi cobrado). Frete não é rateado.
 */
export function returnCreditCents(unitPriceCents: number, quantity: number, subtotalCents: number, discountCents: number) {
  if (subtotalCents <= 0) return 0;
  const gross = BigInt(unitPriceCents) * BigInt(quantity);
  return Number((gross * BigInt(subtotalCents - discountCents)) / BigInt(subtotalCents));
}

export class AbcQueryDto {
  @IsOptional() @Matches(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/) month?: string;
  @IsOptional() @IsIn(["revenue", "quantity", "margin"]) metric?:
    | "revenue"
    | "quantity"
    | "margin";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(98) aPct?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2) @Max(99) bPct?: number;
}

const orderInclude = {
  customer: { select: { id: true, name: true } },
  lines: { orderBy: { sku: "asc" } },
  charges: {
    orderBy: [{ createdAt: "desc" }],
    select: { id: true, status: true, amountCents: true, currency: true, dueDate: true, createdAt: true },
  },
  returns: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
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

  async list(orgId: string, page = 1, status?: string) {
    if (!Number.isInteger(page) || page < 1) throw new BadRequestException("Página inválida");
    if (status && !["OPEN", "FULFILLED", "CANCELED"].includes(status)) {
      throw new BadRequestException("Situação inválida");
    }
    const where: Prisma.SalesOrderWhereInput = {
      orgId,
      ...(status ? { status: status as any } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.salesOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          customer: { select: { id: true, name: true } },
          _count: { select: { lines: true } },
        },
      }),
      this.db.salesOrder.count({ where }),
    ]);
    return {
      items: items.map(({ _count, ...item }) => ({ ...item, lineCount: _count.lines })),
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
    return order;
  }

  async create(orgId: string, actorUserId: string, input: CreateSalesOrderDto) {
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
      where: { orgId, id: { in: ids }, kind: { in: ["SIMPLE", "VARIANT", "KIT"] } },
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
        "Use apenas produtos simples, variações ou kits cadastrados nesta empresa.",
      );
    }
    if (products.some((product) => product.currency !== org.currency)) {
      throw new ConflictException("Há produtos registrados em outra moeda. Revise o cadastro.");
    }
    if (products.some((product) => product.kind === "KIT" && !product.kitComponents.length)) {
      throw new BadRequestException("Um dos kits não possui componentes.");
    }
    if (customerId) {
      const customer = await this.db.customer.findFirst({
        where: { id: customerId, orgId },
        select: { id: true },
      });
      if (!customer) throw new NotFoundException("Cliente não encontrado nesta empresa.");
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
        unitCostCents: product.costCents,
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
      const parts =
        product.kind === "KIT"
          ? product.kitComponents.map((c) => [c.componentId, c.quantity * line.quantity] as const)
          : [[product.id, line.quantity] as const];
      for (const [productId, quantity] of parts) {
        const next = (demand.get(productId) ?? 0) + quantity;
        if (next > INT_MAX) throw new BadRequestException("Quantidade excede o limite do estoque.");
        demand.set(productId, next);
      }
    }
    const reservations = [...demand.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    try {
      return await this.db.$transaction(async (tx) => {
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
    const [order] = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM "SalesOrder" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE
    `;
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    return order.status as "OPEN" | "FULFILLED" | "CANCELED";
  }

  /** Consumes every active reservation exactly once and records stock exits. */
  async fulfill(orgId: string, actorUserId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const status = await this.lockOrder(tx, orgId, id);
      if (status === "FULFILLED") return;
      if (status === "CANCELED") throw new ConflictException("O pedido foi cancelado.");
      const active = await tx.stockReservation.findMany({
        where: { orgId, salesOrderId: id, releasedAt: null, consumedAt: null },
        orderBy: { productId: "asc" },
      });
      const now = new Date();
      for (const reservation of active) {
        const changed = await tx.stockReservation.updateMany({
          where: { id: reservation.id, orgId, releasedAt: null, consumedAt: null },
          data: { consumedAt: now },
        });
        if (!changed.count) throw new ConflictException("Uma reserva mudou durante a operação. Tente novamente.");
        await tx.inventoryProduct.update({
          where: { id_orgId: { id: reservation.productId, orgId } },
          data: {
            onHand: { decrement: reservation.quantity },
            reservedQuantity: { decrement: reservation.quantity },
          },
        });
        await tx.stockMovement.create({
          data: {
            orgId,
            productId: reservation.productId,
            salesOrderId: id,
            reservationId: reservation.id,
            quantity: reservation.quantity,
            actorUserId,
            entryKey: randomUUID(),
            direction: "OUT",
            reason: "Saída por pedido de venda",
          },
        });
      }
      await tx.salesOrder.update({
        where: { id_orgId: { id, orgId } },
        data: { status: "FULFILLED", fulfilledAt: now, fulfilledByUserId: actorUserId },
      });
    });
    return this.get(orgId, id);
  }

  /** Releases reservations exactly once. Fulfilled orders require a return flow instead. */
  async cancel(orgId: string, actorUserId: string, id: string, input: CancelSalesOrderDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo do cancelamento.");
    await this.db.$transaction(async (tx) => {
      const status = await this.lockOrder(tx, orgId, id);
      if (status === "CANCELED") return;
      if (status === "FULFILLED") {
        throw new ConflictException("Pedido já expedido. Registre uma devolução em vez de cancelar.");
      }
      const charged = await tx.charge.findFirst({
        where: { orgId, salesOrderId: id, status: { not: "CANCELED" } },
        select: { id: true },
      });
      if (charged) {
        throw new ConflictException("Cancele a cobrança do pedido no Financeiro antes de cancelar o pedido.");
      }
      const active = await tx.stockReservation.findMany({
        where: { orgId, salesOrderId: id, releasedAt: null, consumedAt: null },
        orderBy: { productId: "asc" },
      });
      const now = new Date();
      for (const reservation of active) {
        const changed = await tx.stockReservation.updateMany({
          where: { id: reservation.id, orgId, releasedAt: null, consumedAt: null },
          data: { releasedAt: now, releasedByUserId: actorUserId },
        });
        if (!changed.count) continue;
        await tx.inventoryProduct.update({
          where: { id_orgId: { id: reservation.productId, orgId } },
          data: { reservedQuantity: { decrement: reservation.quantity } },
        });
      }
      await tx.salesOrder.update({
        where: { id_orgId: { id, orgId } },
        data: {
          status: "CANCELED",
          canceledAt: now,
          canceledByUserId: actorUserId,
          cancelReason: reason,
        },
      });
    });
    return this.get(orgId, id);
  }

  /**
   * ECOM-13: gera a cobrança do pedido pela autoridade financeira existente (FinanceService),
   * herdando idempotência, timeline e outbox. Garantias: no máximo uma cobrança não cancelada
   * por pedido (lock do pedido + índice parcial único), valor e moeda do pedido, cliente obrigatório.
   */
  async createCharge(orgId: string, actorUserId: string, id: string, input: SalesOrderChargeDto) {
    const order = await this.db.salesOrder.findFirst({
      where: { id, orgId },
      select: { id: true, status: true, customerId: true, totalCents: true, currency: true },
    });
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    if (!order.customerId) {
      throw new BadRequestException("Identifique o cliente do pedido antes de gerar a cobrança.");
    }
    if (order.totalCents < 1) throw new BadRequestException("Pedido sem valor a cobrar.");
    const dueDate = new Date(input.dueDate);
    if (Number.isNaN(dueDate.getTime())) throw new BadRequestException("Vencimento inválido.");
    // Charge.idempotencyKey is globally unique: namespace by organization and order.
    const idempotencyKey = `sales-order-charge:${orgId}:${id}:${input.entryKey}`;
    try {
      await this.finance.createCharge({
        orgId,
        customerId: order.customerId,
        amountCents: order.totalCents,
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
   * - O crédito sugerido é registrado; o reembolso segue o fluxo financeiro existente (sem
   *   movimentação financeira automática).
   */
  async returnOrder(orgId: string, actorUserId: string, id: string, input: SalesReturnDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo da devolução.");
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
    try {
      await this.db.$transaction(async (tx) => {
        const status = await this.lockOrder(tx, orgId, id);
        if (await tx.salesReturn.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } })) return;
        if (status !== "FULFILLED") {
          throw new ConflictException("Somente pedidos expedidos aceitam devolução. Pedidos abertos podem ser cancelados.");
        }
        const order = await tx.salesOrder.findUniqueOrThrow({
          where: { id_orgId: { id, orgId } },
          select: { subtotalCents: true, discountCents: true, currency: true },
        });
        const lineIds = [...new Set(input.lines.map((l) => l.orderLineId))];
        const orderLines = await tx.salesOrderLine.findMany({
          where: { orgId, salesOrderId: id, id: { in: lineIds } },
          include: { product: { select: { kind: true, kitComponents: { orderBy: { componentId: "asc" } } } } },
          orderBy: { id: "asc" },
        });
        if (orderLines.length !== lineIds.length) throw new BadRequestException("Há itens que não pertencem a este pedido.");
        const byLine = new Map(orderLines.map((l) => [l.id, l]));
        for (const line of orderLines) {
          const quantity = input.lines.filter((l) => l.orderLineId === line.id).reduce((sum, l) => sum + l.quantity, 0);
          const changed = await tx.$executeRaw`
            UPDATE "SalesOrderLine" SET "returnedQuantity" = "returnedQuantity" + ${quantity}::integer
            WHERE id = ${line.id} AND "orgId" = ${orgId}
              AND "returnedQuantity" + ${quantity}::integer <= quantity
          `;
          if (!changed) {
            throw new ConflictException(`A devolução de ${line.sku} excede as unidades vendidas. Nada foi registrado.`);
          }
        }
        const lines = input.lines.map((l) => {
          const line = byLine.get(l.orderLineId)!;
          return {
            orgId,
            orderLineId: line.id,
            productId: line.productId,
            quantity: l.quantity,
            condition: l.condition,
            creditCents: returnCreditCents(line.unitPriceCents, l.quantity, order.subtotalCents, order.discountCents),
          };
        });
        const creditCents = lines.reduce((sum, l) => sum + l.creditCents, 0);
        const created = await tx.salesReturn.create({
          data: { orgId, salesOrderId: id, entryKey: input.entryKey, reason, creditCents, currency: order.currency, actorUserId },
        });
        await tx.salesReturnLine.createMany({ data: lines.map((l) => ({ ...l, returnId: created.id })) });
        // ECOM-04: sellable units return to onHand; damaged units go to damagedQuantity (never reservable).
        const restock = new Map<string, number>();
        for (const l of lines) {
          const line = byLine.get(l.orderLineId)!;
          const parts =
            line.product.kind === "KIT"
              ? line.product.kitComponents.map((c) => [c.componentId, c.quantity * l.quantity] as const)
              : [[line.productId, l.quantity] as const];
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
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002" && (await replay())) return this.get(orgId, id);
      throw error;
    }
    if (!(await replay())) throw new ConflictException("A devolução não foi confirmada. Confira o pedido antes de tentar novamente.");
    return this.get(orgId, id);
  }

  /**
   * Curva ABC de produtos sobre pedidos EXPEDIDOS no mês civil da empresa.
   * Receita = valor bruto das linhas líquido de devoluções (sem frete e sem rateio do desconto do pedido);
   * margem = (preço − custo registrado na venda) × quantidade. Apenas a moeda atual da empresa.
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
    const period = { gte: range.start, lt: range.end };
    const [groups, otherCurrencyOrders] = await Promise.all([
      this.db.salesOrderLine.findMany({
        where: {
          orgId,
          salesOrder: { orgId, status: "FULFILLED", fulfilledAt: period, currency: org.currency },
        },
        select: {
          productId: true,
          sku: true,
          name: true,
          quantity: true,
          returnedQuantity: true,
          unitPriceCents: true,
          unitCostCents: true,
        },
      }),
      this.db.salesOrder.count({
        where: { orgId, status: "FULFILLED", fulfilledAt: period, currency: { not: org.currency } },
      }),
    ]);
    const totals = new Map<
      string,
      { key: string; sku: string; name: string; quantity: number; revenueCents: number; marginCents: number; value: number }
    >();
    for (const line of groups) {
      const row =
        totals.get(line.productId) ??
        { key: line.productId, sku: line.sku, name: line.name, quantity: 0, revenueCents: 0, marginCents: 0, value: 0 };
      // Returns are netted in the month of the sale (policy documented in the E0 matrix).
      const net = line.quantity - line.returnedQuantity;
      row.quantity += net;
      row.revenueCents += line.unitPriceCents * net;
      row.marginCents += (line.unitPriceCents - line.unitCostCents) * net;
      totals.set(line.productId, row);
    }
    for (const row of totals.values()) {
      row.value = metric === "quantity" ? row.quantity : metric === "margin" ? row.marginCents : row.revenueCents;
    }
    const { total, rows } = classifyAbc([...totals.values()], thresholds);
    return {
      month: range.month,
      timezone: org.timezone,
      currency: org.currency,
      metric,
      thresholds,
      total,
      excludedOtherCurrencyOrders: otherCurrencyOrders,
      generatedAt: new Date().toISOString(),
      rows: rows.map(({ item: { value, key, ...item }, ...row }) => ({
        productId: key,
        ...item,
        value,
        ...row,
      })),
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
  @Get() list(@Org() org: string, @Query("page") page?: string, @Query("status") status?: string) {
    return this.service.list(org, page ? Number(page) : 1, status || undefined);
  }
  @Get("abc") abc(@Org() org: string, @Query() query: AbcQueryDto) {
    return this.service.abc(org, query);
  }
  @Get(":id") get(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.get(org, id);
  }
  @Post() create(@Org() org: string, @User() user: any, @Body() body: CreateSalesOrderDto) {
    return this.service.create(org, this.actor(user), body);
  }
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
