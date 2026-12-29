import { BadRequestException, Controller, Get, Injectable, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { CommerceService } from "./commerce.service";
import { RestockService, parseDays } from "./restock";

/**
 * Comercial · Lote 3 — leituras do Estoque. Filtros, contagens, grupos e páginas são calculados sobre todos os registros
 * da empresa; a tela recebe só a página pedida. Se ela deixou de existir (um produto saiu do filtro, por exemplo), a
 * resposta é a última página válida, com o número dela em `page`. Nada aqui altera saldo.
 */
const SITUATIONS = ["restock", "out", "reserved", "damaged"] as const;
type Situation = (typeof SITUATIONS)[number];
const ACTIVE = ["active", "inactive", "all"] as const;
type Active = (typeof ACTIVE)[number];
const RESTOCK_VIEWS = { rupture: "RUPTURE", leadTime: "BELOW_LEAD_TIME", minimum: "BELOW_MINIMUM" } as const;
type RestockView = keyof typeof RESTOCK_VIEWS;
const RESTOCK_VIEW_KEYS = Object.keys(RESTOCK_VIEWS) as RestockView[];
const ORIGINS = ["SALE", "RETURN", "PURCHASE", "SERVICE_ORDER", "ADJUSTMENT", "KIT", "MANUAL"] as const;
type Origin = (typeof ORIGINS)[number];
const DIRECTIONS = ["IN", "OUT"] as const;
const RESTOCK_PAGE = 30;
/** Grupo dos produtos sem fornecedor ativo com prazo cadastrado. */
const NO_SUPPLIER = "none";
/** Uma compra aceita até 100 itens. */
const DRAFT_ITEMS = 100;
const UUID = /^[0-9a-f-]{36}$/i;

const originWhere: Record<Origin, Prisma.StockMovementWhereInput> = {
  SALE: { salesOrderId: { not: null } },
  RETURN: { salesReturnId: { not: null } },
  PURCHASE: { purchaseReceiptId: { not: null } },
  SERVICE_ORDER: { serviceOrderId: { not: null } },
  ADJUSTMENT: { stockAdjustmentId: { not: null } },
  KIT: { kitWithdrawalId: { not: null } },
  MANUAL: { salesOrderId: null, salesReturnId: null, purchaseReceiptId: null, serviceOrderId: null, stockAdjustmentId: null, kitWithdrawalId: null },
};

function oneOf<T extends string>(values: readonly T[], value: string | undefined, label: string): T | undefined {
  if (value === undefined || value === "") return undefined;
  const found = values.find((item) => item === value);
  if (!found) throw new BadRequestException(`${label} inválida.`);
  return found;
}
function positive(value: string | undefined, fallback: number, max = 1_000_000) {
  if (value === undefined) return fallback;
  const n = /^\d{1,7}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > max) throw new BadRequestException("Página inválida.");
  return n;
}
function term(value: string | undefined) {
  if (value !== undefined && typeof value !== "string") throw new BadRequestException("Busca inválida.");
  const q = (value ?? "").trim();
  if (q.length > 120) throw new BadRequestException("Busca muito longa");
  return q;
}

export interface CatalogFilter { q: string; categoryId?: string; active: Active }
export interface RestockFilter { windowDays: number; reviewDays: number; view?: RestockView; q: string; supplier?: string; page: number }
export interface MovementFilter { page: number; pageSize: number; direction?: "IN" | "OUT"; origin?: Origin; productId?: string; days?: number; q: string }

@Injectable()
export class StockOverviewService {
  constructor(private readonly db: PrismaService, private readonly commerce: CommerceService, private readonly restock: RestockService) {}

  private activeWhere(active: Active): Prisma.InventoryProductWhereInput[] {
    return active === "all" ? [] : [{ active: active === "active" }];
  }

  /** Kit sem unidade montável: algum componente não cobre a composição, ou o kit não tem composição. */
  private async kitsOut(orgId: string) {
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT k.id FROM "InventoryProduct" k
      WHERE k."orgId" = ${orgId} AND k.kind = 'KIT' AND (
        NOT EXISTS (SELECT 1 FROM "InventoryKitComponent" c WHERE c."orgId" = k."orgId" AND c."kitId" = k.id)
        OR EXISTS (
          SELECT 1 FROM "InventoryKitComponent" c JOIN "InventoryProduct" p ON p.id = c."componentId" AND p."orgId" = c."orgId"
          WHERE c."orgId" = k."orgId" AND c."kitId" = k.id AND p."onHand" - p."reservedQuantity" < c.quantity
        )
      )`;
    return rows.map((row) => row.id);
  }

  private async situationWhere(orgId: string, situation: Situation): Promise<Prisma.InventoryProductWhereInput> {
    if (situation === "reserved") return { reservedQuantity: { gt: 0 } };
    if (situation === "damaged") return { damagedQuantity: { gt: 0 } };
    if (situation === "out") {
      return {
        OR: [
          { kind: { in: ["SIMPLE", "VARIANT", "RAW_MATERIAL"] }, onHand: { lte: this.db.inventoryProduct.fields.reservedQuantity } },
          { id: { in: await this.kitsOut(orgId) } },
        ],
      };
    }
    const { items } = await this.restock.suggestions(orgId);
    return { id: { in: items.filter((item) => item.suggestedQuantity > 0).map((item) => item.productId) } };
  }

  async products(orgId: string, page: number, filter: CatalogFilter, situation?: Situation) {
    const extra = this.activeWhere(filter.active);
    if (situation) extra.push(await this.situationWhere(orgId, situation));
    const read = (current: number) => this.commerce.products(orgId, current, filter.q, filter.categoryId, extra);
    const result = await read(page);
    return page > result.pages ? read(result.pages) : result;
  }

  /** Contagens de cada situação no recorte inteiro da busca, da categoria e do cadastro. Uma situação não exclui a outra. */
  async situations(orgId: string, filter: CatalogFilter) {
    const base = await this.commerce.catalogWhere(orgId, filter.q, filter.categoryId, this.activeWhere(filter.active));
    const count = async (situation?: Situation) =>
      this.db.inventoryProduct.count({ where: situation ? { AND: [base, await this.situationWhere(orgId, situation)] } : base });
    const [all, restock, out, reserved, damaged] = await Promise.all([count(), ...SITUATIONS.map((situation) => count(situation))]);
    return { all, restock, out, reserved, damaged };
  }

  async product(orgId: string, id: string) {
    const [product, restock] = await Promise.all([
      this.commerce.product(orgId, id),
      this.restock.suggestions(orgId, 30, 7, new Date(), id),
    ]);
    // Kits, matérias-primas, produtos pai e inativos não têm sugestão de compra.
    return { product, restock: restock.items[0] ?? null };
  }

  async restockPlan(orgId: string, filter: RestockFilter, now = new Date()) {
    const { items: all, ...rule } = await this.restock.suggestions(orgId, filter.windowDays, filter.reviewDays, now);
    const q = filter.q.toLocaleLowerCase("pt-BR");
    const found = q ? all.filter((item) => [item.sku, item.name].some((text) => text.toLocaleLowerCase("pt-BR").includes(q))) : all;
    const matches = (view: RestockView | undefined) =>
      found.filter((item) => (view ? item.status === RESTOCK_VIEWS[view] : item.suggestedQuantity > 0));
    const chosen = matches(filter.view);
    // A lista já vem por urgência: a ordem dos grupos é a do item mais urgente, e os sem fornecedor ficam por último.
    const groups = new Map<string, typeof chosen>();
    for (const item of chosen) {
      const key = item.supplierId ?? NO_SUPPLIER;
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    const ordered = [...groups].sort(([a], [b]) => Number(a === NO_SUPPLIER) - Number(b === NO_SUPPLIER));
    const suppliers = ordered.map(([key, items]) => ({
      key,
      name: items[0].supplierName,
      items: items.length,
      toBuy: items.filter((item) => item.suggestedQuantity > 0).length,
      units: items.reduce((sum, item) => sum + item.suggestedQuantity, 0),
      costCents: items.reduce((sum, item) => sum + item.suggestedQuantity * item.costCents, 0),
      withoutCost: items.filter((item) => item.suggestedQuantity > 0 && item.costCents === 0).length,
    }));
    const visible = ordered.filter(([key]) => !filter.supplier || key === filter.supplier).flatMap(([, items]) => items);
    const pages = Math.max(1, Math.ceil(visible.length / RESTOCK_PAGE));
    const page = Math.min(filter.page, pages);
    return {
      ...rule,
      totals: { restock: matches(undefined).length, rupture: matches("rupture").length, leadTime: matches("leadTime").length, minimum: matches("minimum").length },
      suppliers,
      total: visible.length,
      page,
      pages,
      items: visible.slice((page - 1) * RESTOCK_PAGE, page * RESTOCK_PAGE),
    };
  }

  /** Sugestões que abrem o formulário de compra: um produto ou um fornecedor inteiro, os mais urgentes primeiro. */
  async restockDraft(orgId: string, target: { productId?: string; supplierId?: string }, windowDays: number, now = new Date()) {
    if (Boolean(target.productId) === Boolean(target.supplierId)) throw new BadRequestException("Informe o produto ou o fornecedor.");
    const { items } = await this.restock.suggestions(orgId, windowDays, 7, now, target.productId);
    const chosen = items.filter((item) => item.suggestedQuantity > 0 && (!target.supplierId || item.supplierId === target.supplierId));
    return {
      total: chosen.length,
      items: chosen.slice(0, DRAFT_ITEMS).map(({ productId, sku, name, suggestedQuantity, costCents, supplierId, supplierName }) => ({ productId, sku, name, suggestedQuantity, costCents, supplierId, supplierName })),
    };
  }

  async movements(orgId: string, filter: MovementFilter, now = new Date()) {
    const result = await this.movementPage(orgId, filter, now);
    return filter.page > result.pages ? this.movementPage(orgId, { ...filter, page: result.pages }, now) : result;
  }

  private async movementPage(orgId: string, filter: MovementFilter, now: Date) {
    const where: Prisma.StockMovementWhereInput = {
      orgId,
      productId: filter.productId,
      direction: filter.direction,
      ...(filter.days ? { createdAt: { gte: new Date(now.getTime() - filter.days * 86_400_000) } } : {}),
      ...(filter.origin ? originWhere[filter.origin] : {}),
      ...(filter.q
        ? {
            OR: [
              { reason: { contains: filter.q, mode: "insensitive" } },
              { product: { OR: [{ name: { contains: filter.q, mode: "insensitive" } }, { sku: { contains: filter.q, mode: "insensitive" } }] } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.stockMovement.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        select: {
          id: true, productId: true, direction: true, quantity: true, reason: true, bucket: true, createdAt: true, actorUserId: true,
          salesOrderId: true, serviceOrderId: true,
          product: { select: { name: true, sku: true, rawMaterialUnit: true } },
          salesReturn: { select: { salesOrderId: true } },
          purchaseReceipt: { select: { purchaseOrderId: true } },
          stockAdjustment: { select: { kind: true } },
          kitWithdrawal: { select: { kitId: true } },
        },
      }),
      this.db.stockMovement.count({ where }),
    ]);
    // O autor vem do cadastro da própria empresa: um identificador de outra empresa nunca vira nome.
    const people = await this.db.person.findMany({
      where: { orgId, userId: { in: [...new Set(rows.map((row) => row.actorUserId))] } },
      select: { userId: true, name: true },
    });
    const names = new Map(people.map((person) => [person.userId, person.name]));
    return {
      items: rows.map(({ actorUserId, salesOrderId, serviceOrderId, salesReturn, purchaseReceipt, stockAdjustment, kitWithdrawal, ...row }) => {
        const origin: { type: Origin; id: string | null; adjustment: string | null } = salesReturn
          ? { type: "RETURN", id: salesReturn.salesOrderId, adjustment: null }
          : purchaseReceipt
            ? { type: "PURCHASE", id: purchaseReceipt.purchaseOrderId, adjustment: null }
            : stockAdjustment
              ? { type: "ADJUSTMENT", id: null, adjustment: stockAdjustment.kind }
              : kitWithdrawal
                ? { type: "KIT", id: kitWithdrawal.kitId, adjustment: null }
                : salesOrderId
                  ? { type: "SALE", id: salesOrderId, adjustment: null }
                  : serviceOrderId
                    ? { type: "SERVICE_ORDER", id: serviceOrderId, adjustment: null }
                    : { type: "MANUAL", id: null, adjustment: null };
        return { ...row, author: names.get(actorUserId) ?? null, origin };
      }),
      total,
      page: filter.page,
      pages: Math.max(1, Math.ceil(total / filter.pageSize)),
    };
  }
}

@Controller("commerce/stock")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class StockOverviewController {
  constructor(private readonly service: StockOverviewService) {}

  @Get("products") products(
    @Org() org: string, @Query("page") page?: string, @Query("q") q?: string, @Query("categoryId") categoryId?: string,
    @Query("active") active?: string, @Query("situation") situation?: string,
  ) {
    return this.service.products(
      org, positive(page, 1), { q: term(q), categoryId: categoryId || undefined, active: oneOf(ACTIVE, active, "Situação do cadastro") ?? "all" },
      oneOf(SITUATIONS, situation, "Situação do saldo"),
    );
  }
  @Get("situations") situations(@Org() org: string, @Query("q") q?: string, @Query("categoryId") categoryId?: string, @Query("active") active?: string) {
    return this.service.situations(org, { q: term(q), categoryId: categoryId || undefined, active: oneOf(ACTIVE, active, "Situação do cadastro") ?? "all" });
  }
  @Get("products/:id") product(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.product(org, id);
  }
  @Get("restock") restock(
    @Org() org: string, @Query("windowDays") windowDays?: string, @Query("reviewDays") reviewDays?: string,
    @Query("view") view?: string, @Query("q") q?: string, @Query("supplier") supplier?: string, @Query("page") page?: string,
  ) {
    if (supplier && !UUID.test(supplier) && supplier !== NO_SUPPLIER) throw new BadRequestException("Fornecedor inválido.");
    return this.service.restockPlan(org, {
      windowDays: parseDays(windowDays, 30), reviewDays: parseDays(reviewDays, 7), view: oneOf(RESTOCK_VIEW_KEYS, view, "Situação da reposição"),
      q: term(q), supplier: supplier || undefined, page: positive(page, 1),
    });
  }
  @Get("restock/draft") restockDraft(
    @Org() org: string, @Query("productId") productId?: string, @Query("supplierId") supplierId?: string, @Query("windowDays") windowDays?: string,
  ) {
    if ([productId, supplierId].some((value) => value && !UUID.test(value))) throw new BadRequestException("Produto ou fornecedor inválido.");
    return this.service.restockDraft(org, { productId: productId || undefined, supplierId: supplierId || undefined }, parseDays(windowDays, 30));
  }
  @Get("movements") movements(
    @Org() org: string, @Query("page") page?: string, @Query("pageSize") pageSize?: string, @Query("direction") direction?: string,
    @Query("origin") origin?: string, @Query("productId") productId?: string, @Query("days") days?: string, @Query("q") q?: string,
  ) {
    if (productId && !UUID.test(productId)) throw new BadRequestException("Produto inválido.");
    return this.service.movements(org, {
      page: positive(page, 1), pageSize: positive(pageSize, 30, 50), direction: oneOf(DIRECTIONS, direction, "Direção"),
      origin: oneOf(ORIGINS, origin, "Origem"), productId: productId || undefined, days: days ? positive(days, 30, 3650) : undefined, q: term(q),
    });
  }
}
