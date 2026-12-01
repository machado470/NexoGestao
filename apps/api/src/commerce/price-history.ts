import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Prisma, ProductPriceSource } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";

/** Kinds that have a sale price; parents have none and raw materials are not sold. */
export const PRICED_KINDS = new Set(["SIMPLE", "VARIANT", "KIT"]);

/**
 * ECOM-06 — appends a price revision. Must run in the same transaction that changes `saleCents`:
 * a deferred database trigger refuses any price change whose latest revision does not match, and the
 * effective date is stamped by the database (no backdated or scheduled revisions).
 * No revision is written when the price did not change (except on creation).
 */
export async function recordPriceRevision(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    productId: string;
    kind: string;
    previousPriceCents: number | null;
    priceCents: number;
    source: ProductPriceSource;
    actorUserId?: string | null;
    reason?: string | null;
  },
) {
  if (!PRICED_KINDS.has(input.kind)) return null;
  if (input.previousPriceCents !== null && input.previousPriceCents === input.priceCents) return null;
  return tx.productPriceRevision.create({
    data: {
      orgId: input.orgId,
      productId: input.productId,
      priceCents: input.priceCents,
      previousPriceCents: input.previousPriceCents,
      source: input.source,
      actorUserId: input.actorUserId ?? null,
      reason: input.reason?.slice(0, 500) ?? null,
    },
  });
}

/** Price in effect at an instant: latest revision with effectiveAt <= instant (null before the history starts). */
export function priceAt(revisions: Array<{ priceCents: number; effectiveAt: Date; sequence: number }>, at: Date) {
  let best: { priceCents: number; effectiveAt: Date; sequence: number } | null = null;
  for (const r of revisions) {
    if (r.effectiveAt.getTime() > at.getTime()) continue;
    if (!best || r.effectiveAt > best.effectiveAt || (r.effectiveAt.getTime() === best.effectiveAt.getTime() && r.sequence > best.sequence)) best = r;
  }
  return best?.priceCents ?? null;
}

const SOURCE_LABEL: Record<ProductPriceSource, string> = {
  BASELINE: "Preço vigente na ativação do histórico",
  CREATED: "Cadastro do produto",
  IMPORTED: "Importação CSV",
  VARIANTS: "Geração de variações",
  MANUAL_EDIT: "Edição manual",
};

@Injectable()
export class PriceHistoryService {
  constructor(private readonly db: PrismaService) {}

  async history(orgId: string, productId: string, at?: string) {
    const product = await this.db.inventoryProduct.findFirst({
      where: { id: productId, orgId },
      select: { id: true, sku: true, name: true, kind: true, saleCents: true, currency: true },
    });
    if (!product) throw new NotFoundException("Produto não encontrado nesta empresa.");
    if (!PRICED_KINDS.has(product.kind)) {
      return { product, tracked: false as const, historyStartsAt: null, revisions: [], priceAt: null };
    }
    let instant: Date | null = null;
    if (at !== undefined) {
      instant = new Date(at);
      if (Number.isNaN(instant.getTime())) throw new BadRequestException("Data inválida.");
    }
    const revisions = await this.db.productPriceRevision.findMany({
      where: { orgId, productId },
      orderBy: [{ effectiveAt: "desc" }, { sequence: "desc" }],
      take: 200,
    });
    const oldest = revisions.at(-1)?.effectiveAt ?? null;
    return {
      product,
      tracked: true as const,
      /** Before this instant there is no price history (nothing is invented). */
      historyStartsAt: oldest?.toISOString() ?? null,
      revisions: revisions.map((r) => ({
        id: r.id,
        sequence: r.sequence,
        priceCents: r.priceCents,
        previousPriceCents: r.previousPriceCents,
        source: r.source,
        sourceLabel: SOURCE_LABEL[r.source],
        reason: r.reason,
        effectiveAt: r.effectiveAt.toISOString(),
        actorUserId: r.actorUserId,
      })),
      priceAt: instant ? { at: instant.toISOString(), priceCents: priceAt(revisions, instant) } : null,
    };
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class PriceHistoryController {
  constructor(private readonly service: PriceHistoryService) {}
  @Get(":id/prices") history(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Query("at") at?: string) {
    return this.service.history(org, id, at);
  }
}
