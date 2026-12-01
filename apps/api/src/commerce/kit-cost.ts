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
 * ECOM-03 — "known" cost, distinguishing zero from unknown with the cost authority (ECOM-06 history). Same rule as
 * the database function nexo_product_cost_known (used to flag sale lines): the current cost is positive, or a cost
 * was informed at some point (creation, import, edit or receipt — even if zero). A product whose cost is zero and
 * whose only record is the baseline (the old default, never informed), or that has no record, is UNKNOWN.
 */
export async function knownCostProductIds(db: Db, orgId: string, productIds: string[]): Promise<Set<string>> {
  if (!productIds.length) return new Set();
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT p.id FROM "InventoryProduct" p
    WHERE p."orgId" = ${orgId} AND p.id IN (${Prisma.join(productIds)}) AND "nexo_product_cost_known"(p."orgId", p.id)`;
  return new Set(rows.map((r) => r.id));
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
           "nexo_product_cost_known"(c."orgId", c.id) AS known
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

/**
 * ECOM-03 — cost of specific composition revisions (immutable components) with the components' CURRENT cost; used
 * when a sale records the revision it reserved, so demand and cost come from the same composition.
 */
export async function revisionKitCosts(db: Db, orgId: string, revisions: Map<string, string>) {
  const result = new Map<string, ReturnType<typeof sumKitCost> & { components: KitComponentCost[] }>();
  const revisionIds = [...new Set(revisions.values())];
  if (!revisionIds.length) return result;
  const rows = await db.$queryRaw<Array<{ revisionId: string; componentId: string; quantity: number; sku: string; name: string; costCents: number; known: boolean }>>`
    SELECT rc."revisionId", rc."componentId", rc.quantity, c.sku, c.name, c."costCents", "nexo_product_cost_known"(c."orgId", c.id) AS known
    FROM "KitCompositionRevisionComponent" rc
    JOIN "InventoryProduct" c ON c.id = rc."componentId" AND c."orgId" = rc."orgId"
    WHERE rc."orgId" = ${orgId} AND rc."revisionId" IN (${Prisma.join(revisionIds)})
    ORDER BY rc."revisionId", c.sku`;
  const byRevision = new Map<string, KitComponentCost[]>();
  for (const r of rows) {
    const unit = r.known ? r.costCents : null;
    byRevision.set(r.revisionId, [...(byRevision.get(r.revisionId) ?? []), {
      componentId: r.componentId, sku: r.sku, name: r.name, quantity: r.quantity,
      unitCostCents: unit, lineCostCents: unit === null ? null : safeProduct(unit, r.quantity),
    }]);
  }
  for (const [kitId, revisionId] of revisions) {
    const components = byRevision.get(revisionId) ?? [];
    result.set(kitId, { ...sumKitCost(components), components });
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
    // ECOM-03: composition in effect at the date (revision with effectiveAt <= date). Before the BASELINE the
    // composition was immutable, so the baseline applies; a kit CREATED after the date did not exist then.
    const revisionsOfKit = await this.db.kitCompositionRevision.findMany({
      where: { orgId, kitId },
      orderBy: { version: "desc" },
      select: { id: true, version: true, source: true, effectiveAt: true },
    });
    const inEffect = revisionsOfKit.find((r) => r.effectiveAt <= instant)
      ?? (revisionsOfKit.at(-1)?.source === "BASELINE" ? revisionsOfKit.at(-1) : undefined);
    if (revisionsOfKit.length && !inEffect) {
      return { kit, at: instant.toISOString(), totalCents: null, complete: false, unknownComponents: [], fitsSaleLine: false, components: [], marginCents: null, revision: null, existed: false };
    }
    const components = inEffect
      ? (await this.db.kitCompositionRevisionComponent.findMany({
          where: { orgId, revisionId: inEffect.id },
          select: { quantity: true, component: { select: { id: true, sku: true, name: true } } },
          orderBy: { component: { sku: "asc" } },
        }))
      : await this.db.inventoryKitComponent.findMany({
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
    return { kit, at: instant.toISOString(), ...sum, components: list, marginCents: null, revision: inEffect ? { id: inEffect.id, version: inEffect.version } : null, existed: true };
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
