import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { costAt } from "./cost-history";

const INT_MAX = 2147483647;
type Db = PrismaService | Prisma.TransactionClient;

/**
 * ECOM-03 — "known" cost, distinguishing zero from unknown with the cost authority (ECOM-06 history):
 * a cost is known when it was informed at some point (creation, import, edit or receipt — even if zero),
 * or when the baseline recorded a non-zero value. A product whose only record is a zero baseline (the old
 * default, never informed) or that has no record at all has an UNKNOWN cost.
 */
export async function knownCostProductIds(db: Db, orgId: string, productIds: string[]): Promise<Set<string>> {
  if (!productIds.length) return new Set();
  const rows = await db.$queryRaw<Array<{ productId: string }>>`
    SELECT DISTINCT "productId" FROM "ProductCostRevision"
    WHERE "orgId" = ${orgId} AND "productId" IN (${Prisma.join(productIds)})
      AND ("source" <> 'BASELINE' OR "costCents" > 0)`;
  return new Set(rows.map((r) => r.productId));
}

export type KitComponentCost = {
  componentId: string;
  sku: string;
  name: string;
  quantity: number;
  /** Unit cost of the component, null when unknown. */
  unitCostCents: number | null;
  /** quantity × unit cost, null when unknown. */
  lineCostCents: number | null;
};

/**
 * Sums the components (integer cents × integer quantities: exact, no rounding). Unknown components are
 * listed and the kit cost is flagged incomplete; `totalCents` is then the sum of the KNOWN part only.
 */
export function sumKitCost(components: KitComponentCost[]) {
  let total = 0n;
  const unknown: string[] = [];
  for (const c of components) {
    if (c.unitCostCents === null) unknown.push(c.sku);
    else total += BigInt(c.unitCostCents) * BigInt(c.quantity);
  }
  const safe = total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
  return {
    totalCents: safe,
    complete: components.length > 0 && unknown.length === 0,
    unknownComponents: unknown.sort(),
    /** Fits the integer columns used to snapshot the cost on a sale line. */
    fitsSaleLine: safe !== null && safe <= INT_MAX,
  };
}

/**
 * Current cost of the given kits from ONE statement (consistent snapshot of the components' costs).
 * Used by the product list and by sales orders, which record the result on the line (history preserved).
 */
export async function currentKitCosts(db: Db, orgId: string, kitIds: string[]) {
  const result = new Map<string, ReturnType<typeof sumKitCost> & { components: KitComponentCost[] }>();
  if (!kitIds.length) return result;
  const rows = await db.$queryRaw<Array<{ kitId: string; componentId: string; quantity: number; sku: string; name: string; costCents: number; known: boolean }>>`
    SELECT kc."kitId", kc."componentId", kc.quantity, c.sku, c.name, c."costCents",
           EXISTS (
             SELECT 1 FROM "ProductCostRevision" r
             WHERE r."orgId" = c."orgId" AND r."productId" = c.id AND (r."source" <> 'BASELINE' OR r."costCents" > 0)
           ) AS known
    FROM "InventoryKitComponent" kc
    JOIN "InventoryProduct" c ON c.id = kc."componentId" AND c."orgId" = kc."orgId"
    WHERE kc."orgId" = ${orgId} AND kc."kitId" IN (${Prisma.join(kitIds)})
    ORDER BY kc."kitId", c.sku`;
  const byKit = new Map<string, KitComponentCost[]>();
  for (const r of rows) {
    const unit = r.known ? r.costCents : null;
    const list = byKit.get(r.kitId) ?? [];
    list.push({
      componentId: r.componentId, sku: r.sku, name: r.name, quantity: r.quantity,
      unitCostCents: unit, lineCostCents: unit === null ? null : safeProduct(unit, r.quantity),
    });
    byKit.set(r.kitId, list);
  }
  for (const id of kitIds) {
    const components = byKit.get(id) ?? [];
    result.set(id, { ...sumKitCost(components), components });
  }
  return result;
}

function safeProduct(a: number, b: number) {
  const value = BigInt(a) * BigInt(b);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

@Injectable()
export class KitCostService {
  constructor(private readonly db: PrismaService) {}

  /** Composition with individual and total cost, now or at a past date (from the components' cost history). */
  async breakdown(orgId: string, kitId: string, at?: string) {
    const kit = await this.db.inventoryProduct.findFirst({
      where: { id: kitId, orgId, kind: "KIT" },
      select: { id: true, sku: true, name: true, currency: true, saleCents: true },
    });
    if (!kit) throw new NotFoundException("Kit não encontrado nesta empresa.");
    if (at === undefined) {
      const current = (await currentKitCosts(this.db, orgId, [kitId])).get(kitId)!;
      return { kit, at: null, ...current, marginCents: current.complete && current.totalCents !== null ? kit.saleCents - current.totalCents : null };
    }
    const instant = new Date(at);
    if (Number.isNaN(instant.getTime())) throw new BadRequestException("Data inválida.");
    const components = await this.db.inventoryKitComponent.findMany({
      where: { orgId, kitId },
      select: { quantity: true, component: { select: { id: true, sku: true, name: true } } },
      orderBy: { component: { sku: "asc" } },
    });
    const revisions = await this.db.productCostRevision.findMany({
      where: { orgId, productId: { in: components.map((c) => c.component.id) }, effectiveAt: { lte: instant } },
      select: { productId: true, costCents: true, effectiveAt: true, sequence: true, source: true },
    });
    const list: KitComponentCost[] = components.map((c) => {
      const own = revisions.filter((r) => r.productId === c.component.id);
      // Same "known" rule at that date: a zero baseline alone is not a cost.
      const informed = own.some((r) => r.source !== "BASELINE" || r.costCents > 0);
      const unit = informed ? costAt(own, instant) : null;
      return {
        componentId: c.component.id, sku: c.component.sku, name: c.component.name, quantity: c.quantity,
        unitCostCents: unit, lineCostCents: unit === null ? null : safeProduct(unit, c.quantity),
      };
    });
    const sum = sumKitCost(list);
    return { kit, at: instant.toISOString(), ...sum, components: list, marginCents: null };
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class KitCostController {
  constructor(private readonly service: KitCostService) {}
  @Get(":id/kit-cost") breakdown(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Query("at") at?: string) {
    return this.service.breakdown(org, id, at);
  }
}
