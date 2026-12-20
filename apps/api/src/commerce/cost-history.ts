import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { Prisma, ProductCostSource } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";

/** Kinds whose cost is tracked; parents have no cost and kits derive it from components. */
export const COSTED_KINDS = new Set(["SIMPLE", "VARIANT", "RAW_MATERIAL"]);

/**
 * ECOM-06 — appends a cost revision. Must run in the same transaction that changes `costCents`:
 * a deferred database trigger refuses any cost change whose latest revision does not match.
 * No revision is written when the cost did not change (except on creation).
 */
export async function recordCostRevision(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    productId: string;
    kind: string;
    previousCostCents: number | null;
    costCents: number;
    source: ProductCostSource;
    actorUserId?: string | null;
    purchaseReceiptId?: string | null;
    reason?: string | null;
  },
) {
  if (!COSTED_KINDS.has(input.kind)) return null;
  if (input.previousCostCents !== null && input.previousCostCents === input.costCents) return null;
  return tx.productCostRevision.create({
    data: {
      orgId: input.orgId,
      productId: input.productId,
      costCents: input.costCents,
      previousCostCents: input.previousCostCents,
      source: input.source,
      actorUserId: input.actorUserId ?? null,
      purchaseReceiptId: input.purchaseReceiptId ?? null,
      reason: input.reason?.slice(0, 500) ?? null,
    },
  });
}

/** Cost in effect at an instant: latest revision with effectiveAt <= instant (null before the history starts). */
export function costAt(revisions: Array<{ costCents: number; effectiveAt: Date; sequence: number }>, at: Date) {
  let best: { costCents: number; effectiveAt: Date; sequence: number } | null = null;
  for (const r of revisions) {
    if (r.effectiveAt.getTime() > at.getTime()) continue;
    if (!best || r.effectiveAt > best.effectiveAt || (r.effectiveAt.getTime() === best.effectiveAt.getTime() && r.sequence > best.sequence)) best = r;
  }
  return best?.costCents ?? null;
}

const SOURCE_LABEL: Record<ProductCostSource, string> = {
  BASELINE: "Custo vigente na ativação do histórico",
  CREATED: "Cadastro do produto",
  IMPORTED: "Importação CSV",
  RECEIPT: "Recebimento de compra (custo médio ponderado)",
  MANUAL_EDIT: "Edição manual",
};

@Injectable()
export class CostHistoryService {
  constructor(private readonly db: PrismaService) {}

  async history(orgId: string, productId: string, at?: string) {
    const product = await this.db.inventoryProduct.findFirst({
      where: { id: productId, orgId },
      select: { id: true, sku: true, name: true, kind: true, costCents: true, currency: true },
    });
    if (!product) throw new NotFoundException("Produto não encontrado nesta empresa.");
    if (!COSTED_KINDS.has(product.kind)) {
      return { product, tracked: false as const, revisions: [], costAt: null };
    }
    let instant: Date | null = null;
    if (at !== undefined) {
      instant = new Date(at);
      if (Number.isNaN(instant.getTime())) throw new BadRequestException("Data inválida.");
    }
    const revisions = await this.db.productCostRevision.findMany({
      where: { orgId, productId },
      orderBy: [{ sequence: "desc" }],
      take: 200,
      select: {
        id: true, sequence: true, costCents: true, previousCostCents: true, source: true, reason: true,
        effectiveAt: true, actorUserId: true, purchaseReceiptId: true,
        purchaseReceipt: { select: { invoiceKey: true, purchaseOrder: { select: { supplier: { select: { name: true } } } } } },
      },
    });
    return {
      product,
      tracked: true as const,
      revisions: revisions.map(({ purchaseReceipt, ...r }) => ({
        ...r,
        sourceLabel: SOURCE_LABEL[r.source],
        supplierName: purchaseReceipt?.purchaseOrder.supplier.name ?? null,
      })),
      costAt: instant ? { at: instant.toISOString(), costCents: costAt(revisions, instant) } : null,
    };
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class CostHistoryController {
  constructor(private readonly service: CostHistoryService) {}
  @Get(":id/costs") history(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Query("at") at?: string) {
    return this.service.history(org, id, at);
  }
}
