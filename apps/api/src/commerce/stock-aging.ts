import { BadRequestException, Controller, Get, Injectable, NotFoundException, Query, UseGuards } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { knownCostProductIds } from "./kit-cost";
import { csvCell } from "./product-catalog";

const DAY = 24 * 60 * 60 * 1000;
export const AGING_WINDOWS = [30, 60, 90, 180] as const;
export type AgingClass = "STAGNANT" | "NEVER_SOLD" | "NEW" | "MOVING";

export const AGING_LABELS: Record<AgingClass, string> = {
  STAGNANT: "Parado",
  NEVER_SOLD: "Sem vendas registradas",
  NEW: "Recém-cadastrado",
  MOVING: "Com venda no período",
};

/**
 * ECOM-18 — classification of a product with available stock (explainable, no invented data):
 * - MOVING: last valid sale within the window;
 * - STAGNANT: it sold before, but not within the window;
 * - NEVER_SOLD: no valid sale ever and registered before the window;
 * - NEW: no valid sale and registered within the window — never treated as stagnant.
 */
export function classifyAging(input: { lastSaleAt: Date | null; createdAt: Date; windowDays: number; now: Date }) {
  const limit = input.now.getTime() - input.windowDays * DAY;
  const days = (from: Date) => Math.max(0, Math.floor((input.now.getTime() - from.getTime()) / DAY));
  if (input.lastSaleAt) {
    return {
      class: (input.lastSaleAt.getTime() >= limit ? "MOVING" : "STAGNANT") as AgingClass,
      daysWithoutSale: days(input.lastSaleAt),
      daysSinceCreated: days(input.createdAt),
    };
  }
  return {
    class: (input.createdAt.getTime() >= limit ? "NEW" : "NEVER_SOLD") as AgingClass,
    daysWithoutSale: null,
    daysSinceCreated: days(input.createdAt),
  };
}

/** Value tied up in available stock; null when the cost is unknown (never a guessed value). */
export function immobilizedCents(available: number, costCents: number, costKnown: boolean) {
  if (!costKnown) return null;
  const value = BigInt(Math.max(0, available)) * BigInt(costCents);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

export interface StockAgingQuery {
  days?: string;
  categoryId?: string;
  brandId?: string;
  status?: string;
  sort?: string;
  class?: string;
  /** Comercial · Lote 6: nome ou SKU, sem diferenciar acentos. */
  q?: string;
  /** Com página, `rows` traz só ela; sem página, a lista inteira (telas anteriores ao Lote 6 e planilha). */
  page?: string;
}

const PAGE_SIZE = 20;
const fold = (text: string) => text.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class StockAgingService {
  constructor(private readonly db: PrismaService) {}

  private parse(query: StockAgingQuery) {
    const days = query.days === undefined ? 90 : Number(query.days);
    if (!(AGING_WINDOWS as readonly number[]).includes(days)) throw new BadRequestException("Período deve ser 30, 60, 90 ou 180 dias.");
    const status = query.status ?? "active";
    if (!["active", "inactive", "all"].includes(status)) throw new BadRequestException("Situação inválida.");
    const sort = query.sort ?? "days";
    if (!["days", "value"].includes(sort)) throw new BadRequestException("Ordenação inválida.");
    const cls = query.class ?? "all";
    if (!["all", "STAGNANT", "NEVER_SOLD", "NEW"].includes(cls)) throw new BadRequestException("Classe inválida.");
    for (const id of [query.categoryId, query.brandId]) if (id && !UUID.test(id)) throw new BadRequestException("Filtro inválido.");
    const page = query.page === undefined ? null : Number(query.page);
    if (page !== null && (!Number.isInteger(page) || page < 1 || page > 100_000)) throw new BadRequestException("Página inválida");
    const term = fold(String(query.q ?? "").trim());
    if (term.length > 120) throw new BadRequestException("Busca muito longa.");
    return { page, term, days, status, sort, cls, categoryId: query.categoryId || null, brandId: query.brandId || null };
  }

  /**
   * ECOM-18 — stock aging per product with available stock. Sources and rules:
   * - valid sale = sales-order line with net shipped units (shipped − returned > 0); its date is the last shipment
   *   of the line (or fulfilledAt for orders shipped before shipments were recorded); kit sales count for the
   *   components (kits have no stock of their own and are not listed);
   * - available = sellable − reserved (damaged units excluded from quantity and value);
   * - last entry = latest IN movement to sellable stock that is not a return or a count adjustment;
   * - variants are evaluated individually; category/brand fall back to the parent's.
   */
  async report(orgId: string, query: StockAgingQuery, now = new Date()) {
    const f = this.parse(query);
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    const products = await this.db.$queryRaw<Array<{
      id: string; sku: string; name: string; kind: string; active: boolean; onHand: number; reservedQuantity: number;
      damagedQuantity: number; costCents: number; createdAt: Date; categoryId: string | null; brandId: string | null;
      categoryName: string | null; brandName: string | null; lastSaleAt: Date | null; lastEntryAt: Date | null;
    }>>`
      WITH sold_lines AS (
        SELECT l.id, l."productId", p.kind, l."kitRevisionId",
               COALESCE((SELECT max(s."shippedAt") FROM "ShipmentLine" sl JOIN "Shipment" s ON s.id = sl."shipmentId" AND s."orgId" = sl."orgId"
                         WHERE sl."orderLineId" = l.id AND sl."orgId" = l."orgId"), o."fulfilledAt") AS sold_at
        FROM "SalesOrderLine" l
        JOIN "SalesOrder" o ON o.id = l."salesOrderId" AND o."orgId" = l."orgId"
        JOIN "InventoryProduct" p ON p.id = l."productId" AND p."orgId" = l."orgId"
        WHERE l."orgId" = ${orgId} AND l."shippedQuantity" - l."returnedQuantity" > 0
      ),
      last_sale AS (
        SELECT pid, max(sold_at) AS last_sale_at FROM (
          SELECT "productId" AS pid, sold_at FROM sold_lines WHERE kind <> 'KIT'
          UNION ALL
          -- ECOM-03: components of the revision sold (current composition only for kits without history).
          SELECT kc.component_id AS pid, sold.sold_at
          FROM sold_lines sold
          JOIN LATERAL (
            SELECT rc."componentId" AS component_id FROM "KitCompositionRevisionComponent" rc
            WHERE rc."revisionId" = sold."kitRevisionId" AND rc."orgId" = ${orgId}
            UNION ALL
            SELECT ic."componentId" FROM "InventoryKitComponent" ic
            WHERE sold."kitRevisionId" IS NULL AND ic."kitId" = sold."productId" AND ic."orgId" = ${orgId}
          ) kc ON true
          WHERE sold.kind = 'KIT'
        ) all_sales WHERE sold_at IS NOT NULL GROUP BY pid
      ),
      last_entry AS (
        SELECT "productId" AS pid, max("createdAt") AS last_entry_at FROM "StockMovement"
        WHERE "orgId" = ${orgId} AND direction = 'IN' AND bucket = 'SELLABLE' AND "salesReturnId" IS NULL AND "stockAdjustmentId" IS NULL
        GROUP BY "productId"
      )
      SELECT p.id, p.sku, p.name, p.kind, p.active, p."onHand", p."reservedQuantity", p."damagedQuantity", p."costCents", p."createdAt",
             COALESCE(p."categoryId", pp."categoryId") AS "categoryId", COALESCE(p."brandId", pp."brandId") AS "brandId",
             c.name AS "categoryName", b.name AS "brandName", ls.last_sale_at AS "lastSaleAt", le.last_entry_at AS "lastEntryAt"
      FROM "InventoryProduct" p
      LEFT JOIN "InventoryProduct" pp ON pp.id = p."parentId" AND pp."orgId" = p."orgId"
      LEFT JOIN "ProductCategory" c ON c.id = COALESCE(p."categoryId", pp."categoryId") AND c."orgId" = p."orgId"
      LEFT JOIN "ProductBrand" b ON b.id = COALESCE(p."brandId", pp."brandId") AND b."orgId" = p."orgId"
      LEFT JOIN last_sale ls ON ls.pid = p.id
      LEFT JOIN last_entry le ON le.pid = p.id
      WHERE p."orgId" = ${orgId} AND p.kind IN ('SIMPLE', 'VARIANT')`;
    const known = await knownCostProductIds(this.db, orgId, products.map((p) => p.id));
    const counts: Record<AgingClass, number> = { STAGNANT: 0, NEVER_SOLD: 0, NEW: 0, MOVING: 0 };
    let withoutAvailable = 0;
    // Ao custo conhecido e no mesmo recorte: `stockCents` inclui o que vende bem e os recém-cadastrados.
    const value = { STAGNANT: 0, NEVER_SOLD: 0, NEW: 0, MOVING: 0 } as Record<AgingClass, number>;
    let unknownCost = 0;
    const rows = [];
    for (const p of products) {
      if (f.status !== "all" && p.active !== (f.status === "active")) continue;
      if (f.categoryId && p.categoryId !== f.categoryId) continue;
      if (f.brandId && p.brandId !== f.brandId) continue;
      if (f.term && !fold(`${p.name} ${p.sku}`).includes(f.term)) continue;
      const available = p.onHand - p.reservedQuantity;
      if (available <= 0) {
        withoutAvailable++;
        continue;
      }
      const aging = classifyAging({ lastSaleAt: p.lastSaleAt, createdAt: p.createdAt, windowDays: f.days, now });
      counts[aging.class]++;
      const cents = immobilizedCents(available, p.costCents, known.has(p.id));
      value[aging.class] += cents ?? 0;
      if (aging.class === "MOVING") continue;
      if (aging.class !== "NEW" && cents === null) unknownCost++;
      if (f.cls !== "all" && aging.class !== f.cls) continue;
      rows.push({
        productId: p.id, sku: p.sku, name: p.name, kind: p.kind, active: p.active,
        category: p.categoryName, brand: p.brandName,
        class: aging.class, classLabel: AGING_LABELS[aging.class],
        daysWithoutSale: aging.daysWithoutSale, daysSinceCreated: aging.daysSinceCreated,
        lastSaleAt: p.lastSaleAt?.toISOString() ?? null, lastEntryAt: p.lastEntryAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
        available, reserved: p.reservedQuantity, damaged: p.damagedQuantity,
        unitCostCents: known.has(p.id) ? p.costCents : null, immobilizedCents: cents,
      });
    }
    // NEW products always last: they are shown for context, never as stagnant.
    const rank = (r: (typeof rows)[number]) => (r.class === "NEW" ? 1 : 0);
    const age = (r: (typeof rows)[number]) => r.daysWithoutSale ?? r.daysSinceCreated;
    rows.sort((a, b) =>
      rank(a) - rank(b) ||
      (f.sort === "value" ? (b.immobilizedCents ?? -1) - (a.immobilizedCents ?? -1) || age(b) - age(a) : age(b) - age(a) || (b.immobilizedCents ?? -1) - (a.immobilizedCents ?? -1)) ||
      a.sku.localeCompare(b.sku),
    );
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const page = Math.min(f.page ?? 1, pages);
    return {
      generatedAt: now.toISOString(),
      currency: org.currency,
      filters: { days: f.days, status: f.status, sort: f.sort, class: f.cls, categoryId: f.categoryId, brandId: f.brandId },
      summary: {
        stagnant: counts.STAGNANT,
        neverSold: counts.NEVER_SOLD,
        new: counts.NEW,
        moving: counts.MOVING,
        withoutAvailable,
        /** Stagnant + never sold, only where the cost is known. */
        immobilizedCents: value.STAGNANT + value.NEVER_SOLD,
        stagnantCents: value.STAGNANT,
        neverSoldCents: value.NEVER_SOLD,
        stockCents: value.STAGNANT + value.NEVER_SOLD + value.NEW + value.MOVING,
        unknownCostProducts: unknownCost,
      },
      rules: [
        "Venda válida: item de pedido de venda com unidades enviadas e não devolvidas; a data é a do último envio do item.",
        "Kits não têm estoque próprio: a venda de um kit conta como venda dos componentes.",
        "Disponível = saldo vendável − reservado; avariados ficam fora da quantidade e do valor.",
        "Valor imobilizado = disponível × custo, somente quando o custo é conhecido.",
        `Recém-cadastrado: cadastrado há menos de ${f.days} dias e sem venda — não é considerado parado.`,
      ],
      total: rows.length, page, pages: f.page === null ? 1 : pages,
      rows: f.page === null ? rows : rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    };
  }

  async csv(orgId: string, query: StockAgingQuery) {
    const report = await this.report(orgId, { ...query, page: undefined });
    const money = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","));
    const date = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
    const lines = [
      ["sku", "produto", "situacao_analise", "dias_sem_venda", "dias_desde_cadastro", "ultima_venda", "ultima_entrada", "disponivel", "reservado", "avariado", "custo_unitario", "valor_imobilizado", "categoria", "marca", "ativo"].join(";"),
      ...report.rows.map((r) =>
        [r.sku, r.name, r.classLabel, r.daysWithoutSale ?? "", r.daysSinceCreated, date(r.lastSaleAt), date(r.lastEntryAt), r.available, r.reserved, r.damaged, money(r.unitCostCents), money(r.immobilizedCents), r.category ?? "", r.brand ?? "", r.active ? "sim" : "nao"]
          .map((v) => csvCell(v))
          .join(";"),
      ),
    ];
    return { filename: `estoque-parado-${report.filters.days}d.csv`, csv: "﻿" + lines.join("\r\n") + "\r\n" };
  }
}

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class StockAgingController {
  constructor(private readonly service: StockAgingService) {}
  @Get("stock-aging") report(@Org() org: string, @Query() query: StockAgingQuery) {
    return this.service.report(org, query);
  }
  @Get("stock-aging/export") export(@Org() org: string, @Query() query: StockAgingQuery) {
    return this.service.csv(org, query);
  }
}
