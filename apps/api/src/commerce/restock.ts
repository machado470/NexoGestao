import { BadRequestException, Controller, Get, Injectable, Query, UseGuards } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";

export type RestockStatus = "RUPTURE" | "BELOW_LEAD_TIME" | "BELOW_MINIMUM" | "OK" | "NO_DEMAND";

export interface RestockInput {
  onHand: number;
  reservedQuantity: number;
  minQuantity: number;
  /** Net units consumed in the window (sales/O.S./kits minus sellable returns), never negative. */
  demandUnits: number;
  windowDays: number;
  reviewDays: number;
  openPurchaseUnits: number;
  leadTimeDays: number | null;
}

/**
 * ECOM-18 — Sugestão de reposição explicável (nunca cria compras).
 * alvo = ⌈média diária × (prazo do fornecedor + dias de revisão)⌉ + estoque mínimo
 * sugerido = max(0, alvo − disponível − em compra aberta)
 */
export function computeRestock(input: RestockInput) {
  const available = input.onHand - input.reservedQuantity;
  const demand = Math.max(0, input.demandUnits);
  const dailyAverage = demand / input.windowDays;
  const leadTime = input.leadTimeDays ?? 0;
  const coverageDays = dailyAverage > 0 ? Math.floor((available / dailyAverage) * 10) / 10 : null;
  const target = Math.ceil(dailyAverage * (leadTime + input.reviewDays)) + input.minQuantity;
  const suggestedQuantity = Math.max(0, target - available - input.openPurchaseUnits);
  const status: RestockStatus =
    demand > 0 && available <= 0
      ? "RUPTURE"
      : coverageDays !== null && input.leadTimeDays !== null && coverageDays < input.leadTimeDays
        ? "BELOW_LEAD_TIME"
        : available < input.minQuantity
          ? "BELOW_MINIMUM"
          : demand === 0
            ? "NO_DEMAND"
            : "OK";
  const reasons: string[] = [];
  reasons.push(
    demand > 0
      ? `Consumo de ${demand} un. em ${input.windowDays} dias (média ${br(dailyAverage)} un./dia).`
      : `Sem consumo nos últimos ${input.windowDays} dias.`,
  );
  reasons.push(`Disponível ${available} un. (${input.onHand} vendável − ${input.reservedQuantity} reservado).`);
  if (input.openPurchaseUnits) reasons.push(`${input.openPurchaseUnits} un. já em compras abertas.`);
  reasons.push(
    input.leadTimeDays === null
      ? "Prazo do fornecedor não informado: considerado 0 dia."
      : `Prazo do fornecedor: ${input.leadTimeDays} dia(s).`,
  );
  if (input.minQuantity) reasons.push(`Estoque mínimo: ${input.minQuantity} un.`);
  reasons.push(
    `Alvo ${target} un. = ⌈${br(dailyAverage)} × (${leadTime} + ${input.reviewDays})⌉ + ${input.minQuantity}.`,
  );
  return { available, dailyAverage: round(dailyAverage), coverageDays, target, suggestedQuantity, status, reasons };
}

const round = (value: number) => Math.round(value * 100) / 100;
/** Explanatory texts are in Portuguese: use the pt-BR decimal separator. */
const br = (value: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(round(value));
const urgency: Record<RestockStatus, number> = { RUPTURE: 0, BELOW_LEAD_TIME: 1, BELOW_MINIMUM: 2, OK: 3, NO_DEMAND: 4 };

export const parseDays = (value: string | undefined, fallback: number) =>
  value === undefined ? fallback : /^\d{1,3}$/.test(value) ? Number(value) : NaN;

@Injectable()
export class RestockService {
  constructor(private readonly db: PrismaService) {}

  /** `productId` calcula só um produto, com a mesma regra (detalhe do Estoque). */
  async suggestions(orgId: string, windowDays = 30, reviewDays = 7, now = new Date(), productId?: string) {
    if (!Number.isInteger(windowDays) || windowDays < 7 || windowDays > 180) {
      throw new BadRequestException("Janela inválida: use de 7 a 180 dias.");
    }
    if (!Number.isInteger(reviewDays) || reviewDays < 0 || reviewDays > 90) {
      throw new BadRequestException("Dias de revisão inválidos: use de 0 a 90.");
    }
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const [products, consumption, returns, openLines, leadTimes] = await Promise.all([
      this.db.inventoryProduct.findMany({
        // Produto inativo não pode ser comprado (Compras recusa): fica fora da sugestão.
        where: { orgId, id: productId, active: true, kind: { in: ["SIMPLE", "VARIANT"] } },
        select: { id: true, sku: true, name: true, onHand: true, reservedQuantity: true, damagedQuantity: true, minQuantity: true, costCents: true },
        orderBy: [{ sku: "asc" }],
      }),
      // Demand = real exits caused by sales, service orders and kit withdrawals (not manual adjustments).
      this.db.stockMovement.groupBy({
        by: ["productId"],
        where: {
          orgId, productId, direction: "OUT", bucket: "SELLABLE", createdAt: { gte: since, lt: now },
          OR: [{ salesOrderId: { not: null } }, { serviceOrderId: { not: null } }, { kitWithdrawalId: { not: null } }],
        },
        _sum: { quantity: true },
      }),
      this.db.stockMovement.groupBy({
        by: ["productId"],
        where: { orgId, productId, direction: "IN", bucket: "SELLABLE", salesReturnId: { not: null }, createdAt: { gte: since, lt: now } },
        _sum: { quantity: true },
      }),
      this.db.purchaseOrderLine.findMany({
        where: { orgId, productId, purchaseOrder: { orgId, status: { in: ["OPEN", "PARTIALLY_RECEIVED"] } } },
        select: { productId: true, quantityOrdered: true, quantityReceived: true },
      }),
      this.db.supplierProduct.findMany({
        where: { orgId, productId, leadTimeDays: { not: null }, supplier: { orgId, active: true } },
        select: { productId: true, leadTimeDays: true, supplier: { select: { id: true, name: true } } },
      }),
    ]);
    const out = new Map(consumption.map((c) => [c.productId, c._sum.quantity ?? 0]));
    const back = new Map(returns.map((r) => [r.productId, r._sum.quantity ?? 0]));
    const open = new Map<string, number>();
    for (const l of openLines) open.set(l.productId, (open.get(l.productId) ?? 0) + l.quantityOrdered - l.quantityReceived);
    // Fastest active supplier with a known lead time.
    const lead = new Map<string, { days: number; supplier: string; supplierId: string }>();
    for (const l of leadTimes) {
      const current = lead.get(l.productId);
      if (!current || l.leadTimeDays! < current.days) lead.set(l.productId, { days: l.leadTimeDays!, supplier: l.supplier.name, supplierId: l.supplier.id });
    }
    const items = products.map((p) => {
      const supplier = lead.get(p.id) ?? null;
      const result = computeRestock({
        onHand: p.onHand,
        reservedQuantity: p.reservedQuantity,
        minQuantity: p.minQuantity,
        demandUnits: (out.get(p.id) ?? 0) - (back.get(p.id) ?? 0),
        windowDays,
        reviewDays,
        openPurchaseUnits: open.get(p.id) ?? 0,
        leadTimeDays: supplier?.days ?? null,
      });
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        onHand: p.onHand,
        reservedQuantity: p.reservedQuantity,
        damagedQuantity: p.damagedQuantity,
        minQuantity: p.minQuantity,
        openPurchaseUnits: open.get(p.id) ?? 0,
        leadTimeDays: supplier?.days ?? null,
        supplierName: supplier?.supplier ?? null,
        // F2 · Lote 6/7: identificador do mesmo fornecedor (mesma empresa, ativo), para a compra não depender do nome.
        supplierId: supplier?.supplierId ?? null,
        costCents: p.costCents,
        ...result,
      };
    });
    items.sort((a, b) => urgency[a.status] - urgency[b.status] || (a.coverageDays ?? Infinity) - (b.coverageDays ?? Infinity) || a.sku.localeCompare(b.sku));
    return {
      generatedAt: now.toISOString(),
      windowDays,
      reviewDays,
      formula: "sugerido = max(0, ⌈média diária × (prazo + revisão)⌉ + mínimo − disponível − em compra aberta)",
      demandDefinition: "Saídas vendáveis por pedidos de venda, O.S. e kits na janela, menos devoluções vendáveis; ajustes e avariados não contam.",
      automaticPurchases: false as const,
      items,
    };
  }
}

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class RestockController {
  constructor(private readonly service: RestockService) {}
  @Get("restock") suggestions(@Org() org: string, @Query("windowDays") windowDays?: string, @Query("reviewDays") reviewDays?: string) {
    return this.service.suggestions(org, parseDays(windowDays, 30), parseDays(reviewDays, 7));
  }
}
