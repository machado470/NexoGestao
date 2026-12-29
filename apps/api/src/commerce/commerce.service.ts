import { Prisma } from "@prisma/client";
import { assertPhysical } from "./product-physical";
import { currentKitCosts } from "./kit-cost";
import { CONTENT_FIELDS, contentValue, normalizeSheet, sameSheet } from "./product-content";
import { recordPriceRevision } from "./price-history";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { zonedMonthBounds } from "../common/zoned-month";
import { recurringExpenseInMonth } from "../expenses/expense-period";
import { recordCostRevision } from "./cost-history";
import {
  ProductDto,
  KitDto,
  WithdrawKitDto,
  MovementDto,
  ReserveStockDto,
  FiscalDraftDto,
  RecordedExpenseDto,
} from "./commerce.dto";

const withComponents = {
  kitComponents: {
    orderBy: { componentId: "asc" },
    select: { quantity: true, component: {
      select: { sku: true, name: true, onHand: true, reservedQuantity: true },
    } },
  },
} satisfies Prisma.InventoryProductInclude;

@Injectable()
export class CommerceService {
  constructor(private readonly db: PrismaService) {}
  private async organization(orgId: string) {
    const org = await this.db.organization.findUnique({
      where: { id: orgId },
      select: { currency: true, timezone: true },
    });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    return org;
  }
  private same(existing: any, values: Record<string, unknown>) {
    if (
      Object.entries(values).some(([key, value]) =>
        existing[key] instanceof Date
          ? existing[key].toISOString() !== value
          : key === "technicalSheet"
            ? !sameSheet(existing[key], value) // ECOM-02: jsonb reorders keys; compare canonically
            : existing[key] !== value,
      )
    ) {
      throw new ConflictException(
        "A chave desta tentativa já foi usada com outros dados. Confira o registro antes de tentar novamente.",
      );
    }
    return existing;
  }
  private kitAvailability(components: Array<{
    quantity: number;
    component: { sku: string; name: string; onHand: number; reservedQuantity: number };
  }>) {
    return {
      availableKits: components.length ? Math.min(...components.map(({ quantity, component }) =>
        Math.floor((component.onHand - component.reservedQuantity) / quantity)
      )) : 0,
      components: components.map(({ quantity, component }) => ({
        sku: component.sku, name: component.name, quantity,
      })),
    };
  }

  /** Recorte do catálogo por busca e categoria. A lista, as contagens e os filtros do Estoque usam o mesmo recorte. */
  async catalogWhere(orgId: string, q = "", categoryId?: string, extra: Prisma.InventoryProductWhereInput[] = []): Promise<Prisma.InventoryProductWhereInput> {
    if (q.length > 120) throw new BadRequestException("Busca muito longa");
    // ECOM-01: category filter includes its subcategories; a variant without its own category follows the parent's.
    let categoryIds: string[] | null = null;
    if (categoryId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)) throw new BadRequestException("Categoria inválida");
      const rows = await this.db.$queryRaw<Array<{ id: string }>>`
        WITH RECURSIVE tree(id, level) AS (
          SELECT id, 1 FROM "ProductCategory" WHERE id = ${categoryId} AND "orgId" = ${orgId}
          UNION ALL
          SELECT c.id, tree.level + 1 FROM "ProductCategory" c JOIN tree ON c."parentId" = tree.id AND c."orgId" = ${orgId}
          WHERE tree.level < 10
        )
        SELECT id FROM tree`;
      categoryIds = rows.map((r) => r.id);
    }
    return {
      orgId,
      AND: [
        ...(categoryIds ? [{ OR: [{ categoryId: { in: categoryIds } }, { categoryId: null, parent: { categoryId: { in: categoryIds } } }] }] : []),
        ...extra,
      ],
      ...(q.trim()
        ? {
            OR: [
              ...["name", "sku", "barcode"].map(field => ({
                [field]: { contains: q.trim(), mode: "insensitive" as const },
              })),
              { parent: { sku: { equals: q.trim().toUpperCase() } } },
            ],
          }
        : {}),
    };
  }

  async products(orgId: string, page = 1, q = "", categoryId?: string, extra: Prisma.InventoryProductWhereInput[] = []) {
    if (!Number.isInteger(page) || page < 1)
      throw new BadRequestException("Página inválida");
    const where = await this.catalogWhere(orgId, q, categoryId, extra);
    const [items, total] = await Promise.all([
      this.db.inventoryProduct.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (page - 1) * 30,
        take: 30,
        include: withComponents,
      }),
      this.db.inventoryProduct.count({ where }),
    ]);
    return { items: await this.present(orgId, items), total, page, pages: Math.max(1, Math.ceil(total / 30)) };
  }

  /** Um produto da empresa, com o mesmo formato da lista. Não depende da página em que ele aparece. */
  async product(orgId: string, id: string) {
    const item = await this.db.inventoryProduct.findFirst({ where: { id, orgId }, include: withComponents });
    if (!item) throw new NotFoundException("Produto não encontrado nesta empresa");
    return (await this.present(orgId, [item]))[0];
  }

  private async present(orgId: string, items: Array<Prisma.InventoryProductGetPayload<{ include: typeof withComponents }>>) {
    // ECOM-03: derived cost of the kits on this page (composition × component costs, flagged when incomplete).
    const kitCosts = await currentKitCosts(this.db, orgId, items.filter((item) => item.kind === "KIT").map((item) => item.id));
    return items.map(({ kitComponents, ...item }) => {
      if (item.kind !== "KIT") return item;
      const cost = kitCosts.get(item.id)!;
      return {
        ...item,
        ...this.kitAvailability(kitComponents),
        kitCost: { totalCents: cost.totalCents, complete: cost.complete, unknownComponents: cost.unknownComponents },
      };
    });
  }
  async createProduct(orgId: string, input: ProductDto, actorUserId: string | null = null) {
    const { currency } = await this.organization(orgId);
    if (currency !== input.expectedCurrency)
      throw new ConflictException(
        "A moeda da empresa mudou. Atualize a página antes de salvar.",
      );
    const kind = input.kind ?? "SIMPLE";
    if ((kind === "RAW_MATERIAL") !== Boolean(input.rawMaterialUnit)) {
      throw new BadRequestException("Informe a unidade de medida da matéria-prima.");
    }
    if (kind === "RAW_MATERIAL" && (input.variant?.trim() || input.saleCents)) {
      throw new BadRequestException("Matéria-prima usa custo por unidade de medida.");
    }
    const variant = input.variant?.trim() || null;
    if (kind === "VARIANT" ? !input.parentSku || !variant : Boolean(input.parentSku)) {
      throw new BadRequestException("Informe o SKU do produto pai e o nome da variação.");
    }
    if (kind === "PARENT" &&
        (variant || input.barcode?.trim() || input.minQuantity || input.costCents || input.saleCents)) {
      throw new BadRequestException("Cadastre código de barras, estoque e valores nas variações.");
    }
    const parent = kind === "VARIANT"
      ? await this.db.inventoryProduct.findFirst({
          where: { orgId, sku: input.parentSku!.toUpperCase(), kind: "PARENT" },
          select: { id: true },
        })
      : null;
    if (kind === "VARIANT" && !parent) throw new NotFoundException("Produto pai não encontrado nesta empresa");
    const physical = {
      weightGrams: input.weightGrams ?? null, lengthMm: input.lengthMm ?? null, widthMm: input.widthMm ?? null, heightMm: input.heightMm ?? null,
    };
    assertPhysical(kind, physical);
    if (input.categoryId) {
      const category = await this.db.productCategory.findFirst({ where: { id: input.categoryId, orgId }, select: { active: true } });
      if (!category) throw new NotFoundException("Categoria não encontrada nesta empresa.");
      if (!category.active) throw new ConflictException("A categoria escolhida está inativa.");
    }
    if (input.brandId) {
      const brand = await this.db.productBrand.findFirst({ where: { id: input.brandId, orgId }, select: { active: true } });
      if (!brand) throw new NotFoundException("Marca não encontrada nesta empresa.");
      if (!brand.active) throw new ConflictException("A marca escolhida está inativa.");
    }
    const data = {
      orgId,
      sku: input.sku.trim().toUpperCase(),
      name: input.name.trim(),
      barcode: input.barcode?.trim() || null,
      variant,
      kind,
      parentId: parent?.id ?? null,
      rawMaterialUnit: input.rawMaterialUnit ?? null,
      minQuantity: input.minQuantity,
      costCents: input.costCents,
      saleCents: input.saleCents,
      currency,
      categoryId: input.categoryId ?? null,
      brandId: input.brandId ?? null,
      ...physical,
      // ECOM-02: plain-text content and technical sheet.
      ...Object.fromEntries(CONTENT_FIELDS.map((f) => [f, contentValue(f, input[f]) ?? null])),
      imageUrl: input.imageUrl ?? null,
      technicalSheet: normalizeSheet(input.technicalSheet) ?? null,
    };
    if (data.name.length < 2)
      throw new BadRequestException("Informe o nome do produto");
    try {
      // ECOM-06: creation and its initial cost revision are atomic.
      return await this.db.$transaction(async (tx) => {
        const created = await tx.inventoryProduct.create({ data: { ...data, technicalSheet: data.technicalSheet ?? Prisma.DbNull } });
        await recordCostRevision(tx, {
          orgId, productId: created.id, kind: created.kind, previousCostCents: null,
          costCents: created.costCents, source: "CREATED", actorUserId,
        });
        await recordPriceRevision(tx, {
          orgId, productId: created.id, kind: created.kind, previousPriceCents: null,
          priceCents: created.saleCents, source: "CREATED", actorUserId,
        });
        return created;
      });
    } catch (error: any) {
      if (error.code !== "P2002") throw error;
      const existing = await this.db.inventoryProduct.findUnique({
        where: { orgId_sku: { orgId, sku: data.sku } },
      });
      if (!existing) throw error;
      return this.same(existing, data);
    }
  }
  async createKit(orgId: string, input: KitDto, actorUserId: string | null = null) {
    const { currency } = await this.organization(orgId);
    if (currency !== input.expectedCurrency) {
      throw new ConflictException("A moeda da empresa mudou. Atualize a página antes de salvar.");
    }
    const sku = input.sku.trim().toUpperCase();
    const name = input.name.trim();
    const quantities = new Map(input.components.map(item => [item.sku.trim().toUpperCase(), item.quantity]));
    if (name.length < 2 || quantities.size !== input.components.length || quantities.has(sku)) {
      throw new BadRequestException("Informe o nome e componentes distintos do kit.");
    }
    const products = await this.db.inventoryProduct.findMany({
      where: { orgId, sku: { in: [...quantities.keys()] }, kind: "SIMPLE", active: true },
      orderBy: { id: "asc" },
    });
    if (products.length !== quantities.size) {
      throw new BadRequestException("Use apenas SKUs de produtos simples ativos desta empresa.");
    }
    const components = products.map(product => ({ componentId: product.id, quantity: quantities.get(product.sku)! }));
    const values = { orgId, sku, name, currency, saleCents: input.saleCents, imageUrl: input.imageUrl ?? null, kind: "KIT" as const };
    try {
      const kit = await this.db.$transaction(async tx => {
        const item = await tx.inventoryProduct.create({ data: values });
        // ECOM-06: the kit price starts its history in the same transaction.
        await recordPriceRevision(tx, {
          orgId, productId: item.id, kind: "KIT", previousPriceCents: null, priceCents: item.saleCents, source: "CREATED", actorUserId,
        });
        await tx.inventoryKitComponent.createMany({
          data: components.map(component => ({ ...component, orgId, kitId: item.id })),
        });
        // ECOM-03: revision 1 of the composition, in the same transaction (checked at commit by the database).
        const revision = await tx.kitCompositionRevision.create({
          data: { orgId, kitId: item.id, version: 1, source: "CREATED", actorUserId },
        });
        await tx.kitCompositionRevisionComponent.createMany({
          data: components.map(component => ({ orgId, revisionId: revision.id, componentId: component.componentId, quantity: component.quantity })),
        });
        return item;
      });
      return { ...kit, ...this.kitAvailability(products.map(product => ({
        component: product, quantity: quantities.get(product.sku)!,
      }))) };
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const existing = await this.db.inventoryProduct.findUnique({
        where: { orgId_sku: { orgId, sku } },
        include: { kitComponents: { orderBy: { componentId: "asc" }, include: { component: true } } },
      });
      if (!existing) throw error;
      this.same(existing, values);
      const { kitComponents, ...kit } = existing;
      const current = kitComponents.map(({ componentId, quantity }) => ({ componentId, quantity }));
      if (JSON.stringify(current) !== JSON.stringify(components)) {
        throw new ConflictException("O SKU já identifica um kit com outra composição.");
      }
      return { ...kit, ...this.kitAvailability(kitComponents) };
    }
  }

  async withdrawKit(orgId: string, actorUserId: string, kitId: string, input: WithdrawKitDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo da saída.");
    const values = { kitId, quantity: input.quantity, reason };
    const key = { orgId_entryKey: { orgId, entryKey: input.entryKey } };
    try {
      return await this.db.$transaction(async tx => {
        const existing = await tx.inventoryKitWithdrawal.findUnique({ where: key });
        if (existing) return this.same(existing, values);
        const kit = await tx.inventoryProduct.findFirst({
          where: { orgId, id: kitId, kind: "KIT" },
          select: { sku: true, kitComponents: { orderBy: { componentId: "asc" } } },
        });
        if (!kit?.kitComponents.length) throw new NotFoundException("Kit não encontrado nesta empresa.");
        const withdrawal = await tx.inventoryKitWithdrawal.create({
          data: { ...values, orgId, actorUserId, entryKey: input.entryKey },
        });
        for (const { componentId, quantity } of kit.kitComponents) {
          if (input.quantity > Math.floor(2147483647 / quantity)) {
            throw new BadRequestException("Quantidade excede o limite da movimentação.");
          }
          const units = quantity * input.quantity;
          const changed = await tx.$executeRaw`
            UPDATE "InventoryProduct" SET "onHand" = "onHand" - ${units}::integer
            WHERE id = ${componentId} AND "orgId" = ${orgId} AND kind = 'SIMPLE'
              AND "onHand" - "reservedQuantity" >= ${units}::integer
          `;
          if (!changed) throw new ConflictException("Um componente não tem saldo disponível para esta saída.");
          await tx.stockMovement.create({
            data: {
              orgId, actorUserId, productId: componentId, direction: "OUT", quantity: units,
              reason: `Kit ${kit.sku} · ${reason}`, entryKey: randomUUID(), kitWithdrawalId: withdrawal.id,
            },
          });
        }
        return withdrawal;
      });
    } catch (error) {
      const saved = await this.db.inventoryKitWithdrawal.findUnique({ where: key });
      if (saved) return this.same(saved, values);
      throw error;
    }
  }

  async reservations(orgId: string, serviceOrderId: string) {
    const order = await this.db.serviceOrder.findFirst({
      where: { id: serviceOrderId, orgId }, select: { id: true },
    });
    if (!order) throw new NotFoundException("O.S. não encontrada nesta empresa");
    return this.db.stockReservation.findMany({
      where: { orgId, serviceOrderId },
      include: { product: { select: { name: true, sku: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  async reserve(orgId: string, actorUserId: string, input: ReserveStockDto) {
    const { productId, serviceOrderId, quantity, entryKey } = input;
    const values = { productId, serviceOrderId, quantity };
    const key = { orgId_entryKey: { orgId, entryKey } };
    try {
      return await this.db.$transaction(async tx => {
        const [order] = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status FROM "ServiceOrder"
          WHERE id = ${serviceOrderId} AND "orgId" = ${orgId} FOR UPDATE
        `;
        if (!order) throw new NotFoundException("O.S. não encontrada nesta empresa");
        const existing = await tx.stockReservation.findUnique({ where: key });
        if (existing) return this.same(existing, values);
        if (order.status === "DONE" || order.status === "CANCELED") {
          throw new ConflictException("A O.S. já foi encerrada.");
        }
        const changed = await tx.$executeRaw`
          UPDATE "InventoryProduct"
          SET "reservedQuantity" = "reservedQuantity" + ${quantity}::integer
          WHERE id = ${productId} AND "orgId" = ${orgId} AND kind IN ('SIMPLE', 'VARIANT') AND active
            AND "onHand" - "reservedQuantity" >= ${quantity}::integer
        `;
        if (!changed) throw new ConflictException("Estoque disponível insuficiente para reservar ou produto inativo.");
        return tx.stockReservation.create({ data: { orgId, actorUserId, entryKey, ...values } });
      });
    } catch (error) {
      const saved = await this.db.stockReservation.findUnique({ where: key });
      if (saved) return this.same(saved, values);
      throw error;
    }
  }

  async releaseReservation(orgId: string, actorUserId: string, id: string) {
    return this.db.$transaction(async tx => {
      // Sales-order reservations are released only by cancelling the sales order.
      const changed = await tx.stockReservation.updateMany({
        where: { orgId, id, serviceOrderId: { not: null }, releasedAt: null, consumedAt: null },
        data: { releasedAt: new Date(), releasedByUserId: actorUserId },
      });
      const reservation = await tx.stockReservation.findFirst({
        where: { orgId, id, serviceOrderId: { not: null } },
      });
      if (!reservation) throw new NotFoundException("Reserva não encontrada nesta empresa.");
      if (reservation.consumedAt) throw new ConflictException("A reserva já foi consumida.");
      if (changed.count) {
        await tx.inventoryProduct.update({
          where: { id_orgId: { id: reservation.productId, orgId } },
          data: { reservedQuantity: { decrement: reservation.quantity } },
        });
      }
      return reservation;
    });
  }

  async consumeReservation(orgId: string, actorUserId: string, id: string) {
    return this.db.$transaction(async tx => {
      const reservation = await tx.stockReservation.findFirst({
        where: { orgId, id, serviceOrderId: { not: null } },
      });
      if (!reservation) throw new NotFoundException("Reserva não encontrada nesta empresa.");

      const [order] = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM "ServiceOrder"
        WHERE id = ${reservation.serviceOrderId} AND "orgId" = ${orgId} FOR UPDATE
      `;
      const existing = await tx.stockMovement.findUnique({ where: { reservationId: id } });
      if (existing) return existing;
      if (order?.status !== "IN_PROGRESS") {
        throw new ConflictException("A peça só pode ser consumida durante a execução da O.S.");
      }
      const changed = await tx.stockReservation.updateMany({
        where: { id, orgId, releasedAt: null, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (!changed.count) throw new ConflictException("A reserva já foi liberada.");

      const { productId, quantity } = reservation;
      const serviceOrderId = reservation.serviceOrderId!;
      await tx.inventoryProduct.update({
        where: { id_orgId: { id: productId, orgId } },
        data: {
          onHand: { decrement: quantity },
          reservedQuantity: { decrement: quantity },
        },
      });
      return tx.stockMovement.create({
        data: {
          orgId, productId, serviceOrderId, quantity, actorUserId,
          reservationId: id, entryKey: randomUUID(), direction: "OUT",
          reason: "Consumo de peça reservada para O.S.",
        },
      });
    });
  }

  async move(orgId: string, actorUserId: string, input: MovementDto) {
    const values = {
      productId: input.productId,
      direction: input.direction,
      quantity: input.quantity,
      reason: input.reason.trim(),
      serviceOrderId: input.serviceOrderId || null,
    };
    if (values.reason.length < 3)
      throw new BadRequestException("Informe o motivo da movimentação");
    const existing = await this.db.stockMovement.findUnique({
      where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
    });
    if (existing) return this.same(existing, values);
    try {
      return await this.db.$transaction(async (tx) => {
        if (values.serviceOrderId) {
          // Reserve, consume and linked movements lock the order before inventory.
          const [order] = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "ServiceOrder"
            WHERE id = ${values.serviceOrderId} AND "orgId" = ${orgId} FOR UPDATE
          `;
          if (!order) throw new NotFoundException("O.S. não encontrada nesta empresa");
        }
        const [product] = await tx.$queryRaw<Array<{ reservedQuantity: number; kind: string }>>`
          SELECT "reservedQuantity", kind FROM "InventoryProduct"
          WHERE id = ${values.productId} AND "orgId" = ${orgId} AND kind IN ('SIMPLE', 'VARIANT', 'RAW_MATERIAL')
          FOR UPDATE
        `;
        if (!product) throw new NotFoundException("Produto não encontrado nesta empresa");
        if ((product.kind === "RAW_MATERIAL") !== (input.quantityScale === "THOUSANDTHS")) {
          throw new BadRequestException("A escala da quantidade não corresponde à unidade do produto.");
        }
        const changed = await tx.inventoryProduct.updateMany({
          where: {
            id: values.productId,
            orgId,
            kind: { in: ["SIMPLE", "VARIANT", "RAW_MATERIAL"] },
            onHand:
              input.direction === "OUT"
                ? { gte: input.quantity + product.reservedQuantity }
                : { lte: 2147483647 - input.quantity },
          },
          data: {
            onHand: {
              increment:
                input.direction === "IN" ? input.quantity : -input.quantity,
            },
          },
        });
        if (changed.count !== 1)
          throw new BadRequestException(
            "Saldo insuficiente ou limite de estoque excedido",
          );
        return tx.stockMovement.create({
          data: { ...values, orgId, actorUserId, entryKey: input.entryKey },
        });
      });
    } catch (error) {
      // A competing identical request may have committed while this transaction waited.
      const saved = await this.db.stockMovement.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
      });
      if (saved) return this.same(saved, values);
      throw error;
    }
  }
  async fiscalDrafts(orgId: string) {
    const items = await this.db.fiscalDraft.findMany({
      where: { orgId },
      include: { customer: { select: { name: true, cpfCnpj: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    return { emissionAvailable: false as const, items };
  }
  async createFiscalDraft(
    orgId: string,
    actorUserId: string,
    input: FiscalDraftDto,
  ) {
    const values = {
      customerId: input.customerId,
      serviceOrderId: input.serviceOrderId || null,
      description: input.description.trim(),
      amountCents: input.amountCents,
      currency: input.expectedCurrency,
    };
    const saved = await this.db.fiscalDraft.findUnique({
      where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
    });
    if (saved) return this.same(saved, values);
    if (values.description.length < 5)
      throw new BadRequestException("Descreva o serviço");
    if (
      !(await this.db.customer.findFirst({
        where: { id: input.customerId, orgId },
        select: { id: true },
      }))
    )
      throw new NotFoundException("Cliente não encontrado nesta empresa");
    if (
      values.serviceOrderId &&
      !(await this.db.serviceOrder.findFirst({
        where: {
          id: values.serviceOrderId,
          orgId,
          customerId: values.customerId,
        },
        select: { id: true },
      }))
    )
      throw new NotFoundException("O.S. não pertence ao cliente desta empresa");
    const { currency } = await this.organization(orgId);
    if (currency !== input.expectedCurrency)
      throw new ConflictException(
        "A moeda da empresa mudou. Atualize a página antes de salvar.",
      );
    try {
      return await this.db.fiscalDraft.create({
        data: {
          ...values,
          currency,
          orgId,
          actorUserId,
          entryKey: input.entryKey,
        },
      });
    } catch (error: any) {
      if (error.code !== "P2002") throw error;
      const existing = await this.db.fiscalDraft.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
      });
      if (!existing) throw error;
      return this.same(existing, values);
    }
  }
  async recordExpense(
    orgId: string,
    actorUserId: string,
    input: RecordedExpenseDto,
  ) {
    const values = {
      title: input.title.trim(),
      amountCents: input.amountCents,
      occurredAt: new Date(input.occurredAt).toISOString(),
      currency: input.expectedCurrency,
    };
    const saved = await this.db.expense.findUnique({
      where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
    });
    if (saved) return this.same(saved, values);
    if (values.title.length < 2)
      throw new BadRequestException("Informe a descrição da despesa");
    const { currency } = await this.organization(orgId);
    if (currency !== input.expectedCurrency)
      throw new ConflictException(
        "A moeda da empresa mudou. Atualize a página antes de salvar.",
      );
    try {
      return await this.db.expense.create({
        data: {
          ...values,
          currency,
          orgId,
          entryKey: input.entryKey,
          createdByUserId: actorUserId,
          category: "OPERATIONS",
          type: "VARIABLE",
          recurrence: "NONE",
        },
      });
    } catch (error: any) {
      if (error.code !== "P2002") throw error;
      const existing = await this.db.expense.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
      });
      if (!existing) throw error;
      return this.same(existing, values);
    }
  }
  async classifyExpenseCurrency(orgId: string, id: string, currency: string) {
    const expense = await this.db.expense.findFirst({ where: { id, orgId } });
    if (!expense)
      throw new NotFoundException("Despesa não encontrada nesta empresa");
    if (expense.currency && expense.currency !== currency)
      throw new ConflictException(
        "A moeda já foi definida. O valor não será convertido.",
      );
    await this.db.expense.updateMany({
      where: { id, orgId, currency: null },
      data: { currency },
    });
    const current = await this.db.expense.findFirst({ where: { id, orgId } });
    if (!current || current.currency !== currency)
      throw new ConflictException(
        "A moeda foi definida por outra operação. Atualize a consulta.",
      );
    return current;
  }
  async health(orgId: string, month?: string) {
    const org = await this.organization(orgId);
    let range: ReturnType<typeof zonedMonthBounds>;
    try {
      range = zonedMonthBounds(org.timezone, month);
    } catch {
      throw new BadRequestException("Mês inválido. Use AAAA-MM.");
    }
    const period = { gte: range.start, lt: range.end };
    const [payments, refunds, expenses, charges] = await Promise.all([
      this.db.payment.findMany({
        where: { orgId, paidAt: period, charge: { orgId } },
        select: { amountCents: true, charge: { select: { currency: true } } },
      }),
      this.db.paymentRefund.findMany({
        where: { orgId, refundedAt: period, reversedAt: null },
        select: { amountCents: true, currency: true },
      }),
      this.db.expense.findMany({
        where: {
          orgId,
          OR: [
            { recurrence: "NONE", occurredAt: period },
            // §35: mesma regra do resultado mensal (encerrar não apaga meses anteriores).
            recurringExpenseInMonth(range),
          ],
        },
        select: {
          id: true,
          title: true,
          amountCents: true,
          currency: true,
          occurredAt: true,
          recurrence: true,
        },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      }),
      this.db.charge.findMany({
        where: { orgId, status: { in: ["PENDING", "OVERDUE"] } },
        select: {
          currency: true,
          amountCents: true,
          status: true,
          payments: {
            select: {
              amountCents: true,
              refunds: {
                where: { reversedAt: null },
                select: { amountCents: true },
              },
            },
          },
        },
      }),
    ]);
    const rows = new Map<
      string,
      {
        currency: string;
        receivedCents: number;
        refundedCents: number;
        expensesCents: number;
        openCents: number;
        overdueCents: number;
      }
    >();
    const row = (currency: string) => {
      const key = currency.toUpperCase();
      if (!rows.has(key))
        rows.set(key, {
          currency: key,
          receivedCents: 0,
          refundedCents: 0,
          expensesCents: 0,
          openCents: 0,
          overdueCents: 0,
        });
      return rows.get(key)!;
    };
    row(org.currency);
    for (const p of payments)
      row(p.charge.currency).receivedCents += p.amountCents;
    for (const r of refunds) row(r.currency).refundedCents += r.amountCents;
    for (const e of expenses)
      if (e.currency) row(e.currency).expensesCents += e.amountCents;
    for (const c of charges) {
      const paid = c.payments.reduce(
        (sum, p) =>
          sum +
          p.amountCents -
          p.refunds.reduce((s, r) => s + r.amountCents, 0),
        0,
      );
      const remaining = Math.max(0, c.amountCents - paid);
      row(c.currency).openCents += remaining;
      if (c.status === "OVERDUE") row(c.currency).overdueCents += remaining;
    }
    const unclassifiedExpenseCount = expenses.filter((e) => !e.currency).length;
    return {
      month: range.month,
      timezone: org.timezone,
      unclassifiedExpenseCount,
      recentExpenses: [
        ...expenses.filter((e) => !e.currency),
        ...expenses.filter((e) => e.currency),
      ].slice(0, 50),
      currencies: [...rows.values()].map((r) => ({
        ...r,
        recordedResultCents: unclassifiedExpenseCount
          ? null
          : r.receivedCents - r.refundedCents - r.expensesCents,
      })),
    };
  }
}
