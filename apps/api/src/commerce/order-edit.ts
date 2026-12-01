import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { revisionKitCosts, currentKitCosts } from "./kit-cost";
import { latestKitRevisions, lineParts, lockKitRevisions } from "./kit-revisions";
import { SalesOrdersService } from "./sales-orders";

const INT_MAX = 2147483647;
type Db = PrismaService | Prisma.TransactionClient;

export class EditSalesOrderLineDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
  /** Negotiated unit price; omitted keeps the line's current price (or the catalog price for a new line). */
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) unitPriceCents?: number;
}

export class PreviewSalesOrderEditDto {
  /** Version seen when the edit started; a newer version means someone else edited the order. */
  @IsInt() @Min(0) @Max(INT_MAX) expectedVersion!: number;
  /** The complete desired set of lines (one per product). */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => EditSalesOrderLineDto) lines!: EditSalesOrderLineDto[];
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) discountCents?: number;
  /** Empty string clears the notes; omitted keeps them. */
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class EditSalesOrderDto extends PreviewSalesOrderEditDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
}

type OrderForEdit = {
  id: string; status: string; version: number; currency: string; discountCents: number; shippingCents: number; subtotalCents: number;
  totalCents: number; notes: string | null;
};

/**
 * ECOM-07 — safe edition of an OPEN sales order through the existing order and reservation authority.
 * Policy:
 * - editable only while OPEN, with no shipment and no active charge (no fiscal document is linked to sales orders);
 * - optimistic version on the order plus an idempotency key per edit (SalesOrderEdit);
 * - stock: reservations are adjusted by the difference per stock product (kits expanded into components), increases
 *   only with availability, decreases release traceable pieces; never a movement — stock only moves on shipping;
 * - snapshots: a kept line (even with new quantity or price) keeps the cost, cost-known flag and category recorded at
 *   the original sale; a new line captures the current state (the database triggers record category and cost
 *   knowledge); "replacing" a product is removing it and adding the new one.
 */
@Injectable()
export class SalesOrderEditService {
  constructor(private readonly db: PrismaService, private readonly orders: SalesOrdersService) {}

  private hash(id: string, input: PreviewSalesOrderEditDto) {
    return createHash("sha256")
      .update(JSON.stringify([
        id, input.expectedVersion, input.discountCents ?? null, input.notes ?? null,
        [...input.lines].map((l) => [l.productId, l.quantity, l.unitPriceCents ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ]))
      .digest("hex");
  }

  /** Builds the edit plan. Read-only; the caller decides whether to lock the order first. */
  private async plan(db: Db, orgId: string, order: OrderForEdit, input: PreviewSalesOrderEditDto) {
    const blockers: string[] = [];
    if (order.status === "FULFILLED") blockers.push("Pedido concluído não pode ser editado.");
    if (order.status === "CANCELED") blockers.push("Pedido cancelado não pode ser editado.");
    if (order.version !== input.expectedVersion) blockers.push("O pedido foi alterado por outra pessoa. Recarregue antes de editar.");
    const [shipped, charged, current] = await Promise.all([
      db.salesOrderLine.count({ where: { orgId, salesOrderId: order.id, shippedQuantity: { gt: 0 } } }),
      db.charge.count({ where: { orgId, salesOrderId: order.id, status: { not: "CANCELED" } } }),
      db.salesOrderLine.findMany({ where: { orgId, salesOrderId: order.id }, orderBy: { sku: "asc" } }),
    ]);
    if (shipped) blockers.push("O pedido já teve envio. Após o primeiro envio, use devolução ou cancelamento.");
    if (charged) blockers.push("O pedido tem cobrança ativa. Cancele a cobrança no Financeiro antes de editar.");

    const ids = input.lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Informe cada produto uma única vez.");
    const products = await db.inventoryProduct.findMany({
      where: { orgId, id: { in: [...new Set([...ids, ...current.map((l) => l.productId)])] } },
      select: {
        id: true, sku: true, name: true, kind: true, active: true, currency: true, saleCents: true, costCents: true,
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const currentByProduct = new Map(current.map((l) => [l.productId, l]));
    const next = input.lines.map((l) => {
      const product = byId.get(l.productId);
      if (!product || !["SIMPLE", "VARIANT", "KIT"].includes(product.kind)) {
        throw new BadRequestException("Use apenas produtos simples, variações ou kits desta empresa.");
      }
      if (product.currency !== order.currency) throw new ConflictException(`O produto ${product.sku} está em outra moeda.`);
      const before = currentByProduct.get(l.productId) ?? null;
      if (!product.active && (!before || l.quantity > before.quantity)) {
        throw new ConflictException(`O produto ${product.sku} está inativo: não pode ser adicionado nem ter a quantidade aumentada.`);
      }
      const unitPriceCents = l.unitPriceCents ?? before?.unitPriceCents ?? product.saleCents;
      const totalCents = unitPriceCents * l.quantity;
      if (!Number.isSafeInteger(totalCents) || totalCents > INT_MAX) throw new BadRequestException(`O total do item ${product.sku} excede o limite permitido.`);
      return { product, before, quantity: l.quantity, unitPriceCents, totalCents };
    });
    // ECOM-03: a kept kit line keeps the composition revision of the original sale; a new kit line takes the current one.
    const kitIds = next.filter((l) => l.product.kind === "KIT").map((l) => l.product.id);
    const latest = await latestKitRevisions(db, orgId, kitIds);
    const revisionOf = (l: (typeof next)[number]) => (l.before ? l.before.kitRevisionId : latest.get(l.product.id)?.id ?? null);
    const partsOf = await lineParts(db, orgId, next.map((l) => ({ productId: l.product.id, kind: l.product.kind, kitRevisionId: revisionOf(l) })));
    const notices: string[] = [];
    for (const l of next.filter((l) => l.product.kind === "KIT")) {
      if (!partsOf({ productId: l.product.id, kind: "KIT", kitRevisionId: revisionOf(l) }, 1).length) throw new BadRequestException(`O kit ${l.product.sku} não possui componentes.`);
      if (l.before && l.before.kitRevisionId && latest.get(l.product.id) && l.before.kitRevisionId !== latest.get(l.product.id)!.id) {
        notices.push(`${l.product.sku} mantém a composição registrada na venda; para usar a composição atual, remova e inclua o kit novamente.`);
      }
    }
    const newKitRevisions = new Map(
      next.filter((l) => !l.before && l.product.kind === "KIT" && latest.has(l.product.id)).map((l) => [l.product.id, latest.get(l.product.id)!.id]),
    );
    const removed = current.filter((l) => !ids.includes(l.productId));
    const subtotalCents = next.reduce((n, l) => n + l.totalCents, 0);
    if (subtotalCents > INT_MAX) throw new BadRequestException("O total do pedido excede o limite permitido.");
    const discountCents = input.discountCents ?? order.discountCents;
    if (discountCents > subtotalCents) throw new BadRequestException("O desconto não pode superar o valor dos itens.");
    const totalCents = subtotalCents - discountCents + order.shippingCents;
    if (totalCents > INT_MAX) throw new BadRequestException("O total do pedido excede o limite permitido.");
    const notes = input.notes === undefined ? order.notes : input.notes.trim() || null;

    // Stock demand by stock product, from the active reservations (the authority) to the new lines.
    const newDemand = new Map<string, number>();
    for (const l of next) {
      const parts = partsOf({ productId: l.product.id, kind: l.product.kind, kitRevisionId: revisionOf(l) }, l.quantity);
      for (const [pid, q] of parts) newDemand.set(pid, (newDemand.get(pid) ?? 0) + q);
    }
    const reserved = await db.stockReservation.groupBy({
      by: ["productId"], where: { orgId, salesOrderId: order.id, releasedAt: null, consumedAt: null }, _sum: { quantity: true },
    });
    const oldDemand = new Map(reserved.map((r) => [r.productId, r._sum.quantity ?? 0]));
    const stockIds = [...new Set([...newDemand.keys(), ...oldDemand.keys()])].sort();
    const stockProducts = await db.inventoryProduct.findMany({
      where: { orgId, id: { in: stockIds } }, select: { id: true, sku: true, name: true, onHand: true, reservedQuantity: true },
    });
    const stockById = new Map(stockProducts.map((p) => [p.id, p]));
    const stock = stockIds
      .map((pid) => {
        const p = stockById.get(pid)!;
        const before = oldDemand.get(pid) ?? 0;
        const after = newDemand.get(pid) ?? 0;
        const available = p.onHand - p.reservedQuantity;
        return { productId: pid, sku: p.sku, name: p.name, reservedBefore: before, reservedAfter: after, delta: after - before, available, sufficient: after - before <= available };
      })
      .filter((s) => s.delta !== 0)
      .sort((a, b) => a.sku.localeCompare(b.sku));
    for (const s of stock) if (!s.sufficient) blockers.push(`Estoque disponível insuficiente para ${s.sku}: faltam ${s.delta - s.available} un.`);

    const lines = [
      ...next.map((l) => ({
        productId: l.product.id, sku: l.product.sku, name: l.product.name,
        change: !l.before ? ("ADDED" as const) : l.before.quantity !== l.quantity || l.before.unitPriceCents !== l.unitPriceCents ? ("CHANGED" as const) : ("UNCHANGED" as const),
        quantityBefore: l.before?.quantity ?? null, quantityAfter: l.quantity,
        unitPriceBefore: l.before?.unitPriceCents ?? null, unitPriceAfter: l.unitPriceCents,
        totalBefore: l.before?.totalCents ?? null, totalAfter: l.totalCents,
      })),
      ...removed.map((l) => ({
        productId: l.productId, sku: l.sku, name: l.name, change: "REMOVED" as const,
        quantityBefore: l.quantity, quantityAfter: null, unitPriceBefore: l.unitPriceCents, unitPriceAfter: null, totalBefore: l.totalCents, totalAfter: null,
      })),
    ].sort((a, b) => a.sku.localeCompare(b.sku));
    const changed =
      lines.some((l) => l.change !== "UNCHANGED") || discountCents !== order.discountCents || notes !== order.notes;
    return {
      orderId: order.id, version: order.version, editable: blockers.length === 0, blockers, changed,
      lines, stock,
      totals: {
        before: { subtotalCents: order.subtotalCents, discountCents: order.discountCents, shippingCents: order.shippingCents, totalCents: order.totalCents },
        after: { subtotalCents, discountCents, shippingCents: order.shippingCents, totalCents },
      },
      notes: { before: order.notes, after: notes },
      notices,
      policy: "Itens mantidos preservam custo, categoria e composição de kit registrados na venda original; itens novos registram os valores atuais.",
      internal: { next, removed, newKitRevisions },
    };
  }

  private async findOrder(db: Db, orgId: string, id: string, lock: boolean): Promise<OrderForEdit> {
    const [order] = lock
      ? await db.$queryRaw<OrderForEdit[]>`
          SELECT id, status::text AS status, version, currency, "discountCents", "shippingCents", "subtotalCents", "totalCents", notes
          FROM "SalesOrder" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`
      : await db.$queryRaw<OrderForEdit[]>`
          SELECT id, status::text AS status, version, currency, "discountCents", "shippingCents", "subtotalCents", "totalCents", notes
          FROM "SalesOrder" WHERE id = ${id} AND "orgId" = ${orgId}`;
    if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    return order;
  }

  /** Summary of changes, stock impact and totals before confirming; never writes. */
  async preview(orgId: string, id: string, input: PreviewSalesOrderEditDto) {
    const order = await this.findOrder(this.db, orgId, id, false);
    const { internal, ...plan } = await this.plan(this.db, orgId, order, input);
    void internal;
    return plan;
  }

  async apply(orgId: string, actorUserId: string, id: string, input: EditSalesOrderDto) {
    const requestHash = this.hash(id, input);
    const replay = async () => {
      const saved = await this.db.salesOrderEdit.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved) return null;
      if (saved.requestHash !== requestHash || saved.salesOrderId !== id) {
        throw new ConflictException("A chave desta edição já foi usada com outros dados. Confira o pedido antes de tentar novamente.");
      }
      return this.orders.get(orgId, id);
    };
    const previous = await replay();
    if (previous) return previous;
    try {
      await this.db.$transaction(async (tx) => {
        const order = await this.findOrder(tx, orgId, id, true);
        const committed = await tx.salesOrderEdit.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
        if (committed) {
          if (committed.requestHash !== requestHash || committed.salesOrderId !== id) {
            throw new ConflictException("A chave desta edição já foi usada com outros dados. Confira o pedido antes de tentar novamente.");
          }
          return;
        }
        const plan = await this.plan(tx, orgId, order, input);
        if (!plan.editable) throw new ConflictException(`${plan.blockers.join(" ")} Nada foi alterado.`);
        if (!plan.changed) throw new BadRequestException("Nenhuma alteração para salvar.");
        const toVersion = order.version + 1;
        const { next, removed, newKitRevisions } = plan.internal;

        // Lines: remove, update kept ones (snapshots preserved), insert new ones (current cost; triggers record the rest).
        if (removed.length) await tx.salesOrderLine.deleteMany({ where: { orgId, salesOrderId: id, id: { in: removed.map((l) => l.id) } } });
        for (const l of next.filter((l) => l.before && (l.before.quantity !== l.quantity || l.before.unitPriceCents !== l.unitPriceCents))) {
          await tx.salesOrderLine.update({
            where: { id_orgId: { id: l.before!.id, orgId } },
            data: { quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.totalCents },
          });
        }
        const added = next.filter((l) => !l.before);
        // New kit lines: lock the kits and confirm the revision used in the plan is still current (ECOM-03).
        await lockKitRevisions(tx, orgId, newKitRevisions);
        const kitCosts = new Map([
          ...(await currentKitCosts(tx, orgId, added.filter((l) => l.product.kind === "KIT" && !newKitRevisions.has(l.product.id)).map((l) => l.product.id))),
          ...(await revisionKitCosts(tx, orgId, newKitRevisions)),
        ]);
        for (const l of added) {
          const cost = l.product.kind === "KIT" ? kitCosts.get(l.product.id)! : null;
          if (cost && !cost.fitsSaleLine) throw new BadRequestException(`O custo do kit ${l.product.sku} excede o limite permitido.`);
          await tx.salesOrderLine.create({
            data: {
              orgId, salesOrderId: id, productId: l.product.id, sku: l.product.sku, name: l.product.name, quantity: l.quantity,
              unitPriceCents: l.unitPriceCents, unitCostCents: cost ? cost.totalCents! : l.product.costCents, totalCents: l.totalCents,
              kitRevisionId: l.product.kind === "KIT" ? (newKitRevisions.get(l.product.id) ?? null) : null,
            },
          });
        }

        // Reservations: increases with availability check (row-level lock through the conditional UPDATE),
        // decreases release the newest pieces first, splitting one when needed. Stable product order avoids deadlocks.
        const now = new Date();
        for (const s of [...plan.stock].sort((a, b) => (a.productId < b.productId ? -1 : 1))) {
          if (s.delta > 0) {
            const changed = await tx.$executeRaw`
              UPDATE "InventoryProduct" SET "reservedQuantity" = "reservedQuantity" + ${s.delta}::integer
              WHERE id = ${s.productId} AND "orgId" = ${orgId} AND kind IN ('SIMPLE', 'VARIANT')
                AND "onHand" - "reservedQuantity" >= ${s.delta}::integer`;
            if (!changed) throw new ConflictException(`Estoque disponível insuficiente para ${s.sku}. Nada foi alterado.`);
            await tx.stockReservation.create({
              data: { orgId, productId: s.productId, salesOrderId: id, quantity: s.delta, actorUserId, entryKey: `sales-order:${id}:${s.productId}:v${toVersion}` },
            });
          } else {
            let remaining = -s.delta;
            const active = await tx.stockReservation.findMany({
              where: { orgId, salesOrderId: id, productId: s.productId, releasedAt: null, consumedAt: null },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            });
            for (const r of active) {
              if (!remaining) break;
              const take = Math.min(remaining, r.quantity);
              if (take === r.quantity) {
                const done = await tx.stockReservation.updateMany({
                  where: { id: r.id, orgId, releasedAt: null, consumedAt: null },
                  data: { releasedAt: now, releasedByUserId: actorUserId },
                });
                if (!done.count) throw new ConflictException("Uma reserva mudou durante a edição. Tente novamente.");
              } else {
                const done = await tx.stockReservation.updateMany({
                  where: { id: r.id, orgId, releasedAt: null, consumedAt: null, quantity: r.quantity },
                  data: { quantity: r.quantity - take },
                });
                if (!done.count) throw new ConflictException("Uma reserva mudou durante a edição. Tente novamente.");
                await tx.stockReservation.create({
                  data: {
                    orgId, productId: s.productId, salesOrderId: id, quantity: take, actorUserId, releasedAt: now, releasedByUserId: actorUserId,
                    entryKey: `sales-order:${id}:${s.productId}:v${toVersion}:release:${r.id}`,
                  },
                });
              }
              remaining -= take;
            }
            if (remaining) throw new ConflictException("As reservas do pedido não cobrem a redução. Nada foi alterado.");
            await tx.inventoryProduct.update({ where: { id_orgId: { id: s.productId, orgId } }, data: { reservedQuantity: { decrement: -s.delta } } });
          }
        }

        const updated = await tx.salesOrder.updateMany({
          where: { id, orgId, version: order.version, status: "OPEN" },
          data: {
            subtotalCents: plan.totals.after.subtotalCents, discountCents: plan.totals.after.discountCents,
            totalCents: plan.totals.after.totalCents, notes: plan.notes.after, version: toVersion,
          },
        });
        if (!updated.count) throw new ConflictException("O pedido foi alterado por outra pessoa. Nada foi alterado.");
        const summary = {
          lines: plan.lines.filter((l) => l.change !== "UNCHANGED"),
          stock: plan.stock.map(({ productId, sku, reservedBefore, reservedAfter, delta }) => ({ productId, sku, reservedBefore, reservedAfter, delta })),
          totals: plan.totals,
          notesChanged: plan.notes.before !== plan.notes.after,
        };
        await tx.salesOrderEdit.create({
          data: { orgId, salesOrderId: id, entryKey: input.entryKey, requestHash, fromVersion: order.version, toVersion, summary: summary as any, actorUserId },
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: "SALES_ORDER_UPDATED", entityType: "SalesOrder", entityId: id,
            context: `Pedido editado (versão ${toVersion})`, metadata: { version: toVersion, ...summary } as any,
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await replay();
        if (saved) return saved;
        throw new ConflictException("O pedido foi alterado por outra edição simultânea. Recarregue e tente novamente.");
      }
      throw error;
    }
    return this.orders.get(orgId, id);
  }
}

@Controller("commerce/sales-orders")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class SalesOrderEditController {
  constructor(private readonly service: SalesOrderEditService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Post(":id/edit/preview") preview(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Body() body: PreviewSalesOrderEditDto) {
    return this.service.preview(org, id, body);
  }
  @Post(":id/edit") edit(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: EditSalesOrderDto) {
    return this.service.apply(org, this.actor(user), id, body);
  }
}
