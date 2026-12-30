import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param,
  ParseUUIDPipe, Post, Query, UseGuards,
} from "@nestjs/common";
import { PaymentMethod, Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
  ValidateNested,
} from "class-validator";
import { createHash } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { SalesOrdersService } from "./sales-orders";
import { latestKitRevisions, lineParts } from "./kit-revisions";

const INT_MAX = 2_147_483_647;
export const METHODS = ["CASH", "PIX", "CARD", "TRANSFER", "OTHER"] as const;
const USED_KEY = "Esta tentativa já registrou outra venda. Confira a venda registrada antes de fazer uma nova.";
const SHOWCASE = 20;
const BEST_SELLER_DAYS = 30;
type Tx = Prisma.TransactionClient;
export type Viewer = { userId: string; role: string };
/** Database guards (triggers) raise plain errors; the cash-register ones become 409 with their own message. */
const CASH_GUARD_MESSAGES = ["A sessão de caixa não está aberta.", "A sangria excede o dinheiro esperado no caixa.", "O valor esperado no caixa mudou. Recarregue antes de fechar."];
export const EMPTY_DRAWER = "A gaveta não tem esse valor em dinheiro.";
function cashGuard(error: unknown): never {
  const text = error instanceof Error ? error.message : String(error);
  const known = CASH_GUARD_MESSAGES.find((m) => text.includes(m));
  if (known) throw new ConflictException(known === CASH_GUARD_MESSAGES[0] ? "O caixa não está aberto. Abra o caixa e tente novamente." : known === CASH_GUARD_MESSAGES[1] ? EMPTY_DRAWER : known);
  throw error;
}
export const receiptNumber = (orderId: string) => `PDV-${orderId.slice(0, 8).toUpperCase()}`;
export async function operatorNames(db: PrismaService, orgId: string, userIds: string[]) {
  const people = userIds.length ? await db.person.findMany({ where: { orgId, userId: { in: userIds } }, select: { userId: true, name: true } }) : [];
  return new Map(people.map((p) => [p.userId!, p.name]));
}
/** Quem já abriu caixa nesta empresa, para os filtros do supervisor. */
export async function posOperators(db: PrismaService, orgId: string) {
  const ids = (await db.$queryRaw<Array<{ id: string }>>`SELECT DISTINCT "operatorUserId" AS id FROM "CashRegisterSession" WHERE "orgId" = ${orgId}`).map((x) => x.id);
  const names = await operatorNames(db, orgId, ids);
  return ids.map((id) => ({ id, name: names.get(id) ?? null })).sort((a, b) => Number(!a.name) - Number(!b.name) || (a.name ?? "").localeCompare(b.name ?? "", "pt-BR") || a.id.localeCompare(b.id));
}
/** Supervisors see every sale and session and may set prices, discounts and close any session. */
export const isSupervisor = (role: string) => role === "ADMIN" || role === "MANAGER";

export class OpenCashSessionDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsInt() @Min(0) @Max(INT_MAX) openingCashCents!: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CashMovementDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsIn(["SUPPLY", "WITHDRAWAL"]) kind!: "SUPPLY" | "WITHDRAWAL";
  @IsInt() @Min(1) @Max(INT_MAX) amountCents!: number;
  @IsString() @MinLength(3) @MaxLength(200) reason!: string;
}

export class CloseCashSessionDto {
  @IsInt() @Min(0) @Max(INT_MAX) countedCashCents!: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class PosLineDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1_000_000) quantity!: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) unitPriceCents?: number;
}

export class PosPaymentDto {
  @IsIn(METHODS as unknown as string[]) method!: PaymentMethod;
  @IsInt() @Min(1) @Max(INT_MAX) amountCents!: number;
  /** Cash handed over by the customer (CASH only); the change is computed. */
  @IsOptional() @IsInt() @Min(1) @Max(INT_MAX) tenderedCents?: number;
}

export class PosSaleDto {
  @IsString() @MinLength(8) @MaxLength(92) entryKey!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) discountCents?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PosLineDto) lines!: PosLineDto[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => PosPaymentDto) payments!: PosPaymentDto[];
}

/**
 * ECOM-20 — native POS on top of the existing sales-order authority.
 * - Cash session per operator (one open at a time): opening float, supplies, withdrawals and a blind close with
 *   counted cash, for every role; expected cash and difference are computed and checked by the database and only shown
 *   after the close. A closed session is immutable.
 * - A POS sale is a sales order with channel POS created, reserved, shipped (stock OUT) and paid in ONE transaction;
 *   kits use their current composition revision and lines keep cost/category snapshots exactly like other orders.
 * - Payments (several methods, change for cash) belong to the session and must add up to the order total (deferred
 *   database check). No fiscal document, card terminal or offline mode.
 */
@Injectable()
export class PosService {
  constructor(private readonly db: PrismaService, private readonly sales: SalesOrdersService) {}

  private hash(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }

  private async currency(orgId: string, expected: string) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    if (org.currency !== expected) throw new ConflictException("A moeda da empresa mudou. Atualize a página antes de continuar.");
    return org.currency;
  }

  private openSession(db: Tx | PrismaService, orgId: string, operatorUserId: string) {
    return db.cashRegisterSession.findFirst({ where: { orgId, operatorUserId, status: "OPEN" } });
  }

  private async lockOwnOpenSession(tx: Tx, orgId: string, operatorUserId: string, mode: "UPDATE" | "SHARE") {
    const rows = mode === "UPDATE"
      ? await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "CashRegisterSession" WHERE "orgId" = ${orgId} AND "operatorUserId" = ${operatorUserId} AND status = 'OPEN' FOR UPDATE`
      : await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "CashRegisterSession" WHERE "orgId" = ${orgId} AND "operatorUserId" = ${operatorUserId} AND status = 'OPEN' FOR SHARE`;
    if (!rows[0]) throw new ConflictException("Abra o caixa antes de continuar.");
    return rows[0].id;
  }

  /**
   * Products that can be sold at the counter, with the available quantity (kits: by current composition). Without a
   * search, the showcase: best sellers of the last 30 days (units sold minus returned, any channel), in stock first.
   */
  async products(orgId: string, q = "") {
    const text = q.trim().slice(0, 120);
    const sellable: Prisma.InventoryProductWhereInput = { orgId, active: true, kind: { in: ["SIMPLE", "VARIANT", "KIT"] } };
    const select = { id: true, sku: true, name: true, barcode: true, kind: true, saleCents: true, currency: true, onHand: true, reservedQuantity: true } as const;
    const orderBy: Prisma.InventoryProductOrderByWithRelationInput[] = [{ name: "asc" }, { sku: "asc" }];
    if (text) {
      const found = await this.db.inventoryProduct.findMany({
        where: { ...sellable, OR: [{ sku: { contains: text, mode: "insensitive" } }, { name: { contains: text, mode: "insensitive" } }, { barcode: text }] },
        orderBy, take: SHOWCASE, select,
      });
      return this.withAvailable(orgId, found);
    }
    const sold = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT l."productId" AS id
      FROM "SalesOrder" o
      JOIN "SalesOrderLine" l ON l."salesOrderId" = o.id AND l."orgId" = o."orgId"
      JOIN "InventoryProduct" p ON p.id = l."productId" AND p."orgId" = l."orgId" AND p.active AND p.kind IN ('SIMPLE', 'VARIANT', 'KIT')
      WHERE o."orgId" = ${orgId} AND o.status <> 'CANCELED' AND o."createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${BEST_SELLER_DAYS}::int)
      GROUP BY l."productId" HAVING sum(l.quantity - l."returnedQuantity") > 0
      ORDER BY sum(l.quantity - l."returnedQuantity") DESC, l."productId" LIMIT ${SHOWCASE * 3}`;
    const rank = new Map(sold.map((x, index) => [x.id, index]));
    const [best, others] = await Promise.all([
      this.db.inventoryProduct.findMany({ where: { ...sellable, id: { in: sold.map((x) => x.id) } }, select }),
      // Empresa nova ou com pouca venda: completa com os produtos por nome.
      sold.length >= SHOWCASE * 3 ? [] : this.db.inventoryProduct.findMany({ where: { ...sellable, id: { notIn: sold.map((x) => x.id) } }, orderBy, take: SHOWCASE * 3, select }),
    ]);
    const listed = await this.withAvailable(orgId, [...best.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!), ...others]);
    return [...listed.filter((p) => p.available > 0), ...listed.filter((p) => p.available <= 0)].slice(0, SHOWCASE);
  }

  private async withAvailable<P extends { id: string; kind: string; onHand: number; reservedQuantity: number }>(orgId: string, products: P[]) {
    const kits = products.filter((p) => p.kind === "KIT");
    const revisions = await latestKitRevisions(this.db, orgId, kits.map((k) => k.id));
    const partsOf = await lineParts(this.db, orgId, kits.map((k) => ({ productId: k.id, kind: "KIT", kitRevisionId: revisions.get(k.id)?.id ?? null })));
    const componentIds = [...new Set(kits.flatMap((k) => partsOf({ productId: k.id, kind: "KIT", kitRevisionId: revisions.get(k.id)?.id ?? null }, 1).map(([id]) => id)))];
    const components = new Map(
      (await this.db.inventoryProduct.findMany({ where: { orgId, id: { in: componentIds } }, select: { id: true, onHand: true, reservedQuantity: true } }))
        .map((c) => [c.id, c.onHand - c.reservedQuantity]),
    );
    return products.map(({ onHand, reservedQuantity, ...p }) => {
      if (p.kind !== "KIT") return { ...p, available: Math.max(0, onHand - reservedQuantity) };
      const parts = partsOf({ productId: p.id, kind: "KIT", kitRevisionId: revisions.get(p.id)?.id ?? null }, 1);
      const available = parts.length ? Math.max(0, Math.min(...parts.map(([id, qty]) => Math.floor(Math.max(0, components.get(id) ?? 0) / qty)))) : 0;
      return { ...p, available };
    });
  }

  /**
   * §26 — customer lookup for the counter: active customers of the organization only, minimal data (name and the last
   * four digits of the phone, never e-mail or document) — enough to tell homonyms apart.
   */
  async customers(orgId: string, q = "") {
    const text = q.trim().slice(0, 120);
    if (text.length < 2) return [];
    const digits = text.replace(/\D/g, "");
    const customers = await this.db.customer.findMany({
      where: {
        orgId, active: true,
        OR: [{ name: { contains: text, mode: "insensitive" } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])],
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 10,
      select: { id: true, name: true, phone: true },
    });
    return customers.map((c) => {
      const phoneDigits = c.phone.replace(/\D/g, "");
      return { id: c.id, name: c.name, phoneHint: phoneDigits.length >= 4 ? `final ${phoneDigits.slice(-4)}` : null };
    });
  }

  /**
   * §26 — non-fiscal receipt of a POS sale, built only from recorded data (order lines, payments, session). Operators
   * get receipts of their own sessions; supervisors of any session. Read-only: printing never changes the sale.
   */
  async receipt(orgId: string, orderId: string, viewer: Viewer) {
    const order = await this.db.salesOrder.findFirst({
      where: { id: orderId, orgId, channel: "POS" },
      include: {
        lines: { orderBy: [{ sku: "asc" }, { id: "asc" }] },
        customer: { select: { name: true } },
        cashSession: { select: { id: true, operatorUserId: true } },
        posPayments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        org: { select: { name: true } },
      },
    });
    if (!order || !order.cashSession || (!isSupervisor(viewer.role) && order.cashSession.operatorUserId !== viewer.userId)) {
      throw new NotFoundException("Venda do PDV não encontrada.");
    }
    const names = await operatorNames(this.db, orgId, [order.cashSession.operatorUserId]);
    return {
      receiptNumber: receiptNumber(order.id),
      orderId: order.id,
      issuedAt: order.createdAt.toISOString(),
      organizationName: order.org.name,
      operatorName: names.get(order.cashSession.operatorUserId) ?? null,
      sessionId: order.cashSession.id,
      customerName: order.customer?.name ?? null,
      currency: order.currency,
      lines: order.lines.map((l) => ({
        sku: l.sku, name: l.name, quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.totalCents, returnedQuantity: l.returnedQuantity,
      })),
      subtotalCents: order.subtotalCents,
      discountCents: order.discountCents,
      totalCents: order.totalCents,
      payments: order.posPayments.map((p) => ({ method: p.method, amountCents: p.amountCents, tenderedCents: p.tenderedCents, changeCents: p.changeCents })),
      changeCents: order.posPayments.reduce((n, p) => n + p.changeCents, 0),
      hasReturns: order.lines.some((l) => l.returnedQuantity > 0),
      notice: "Documento sem valor fiscal. Não substitui nota fiscal ou cupom fiscal.",
    };
  }

  /** One session. Operators see their own; supervisors see any session of the organization. */
  async report(orgId: string, sessionId: string, viewer: Viewer) {
    const session = await this.db.cashRegisterSession.findFirst({ where: { id: sessionId, orgId } });
    if (!session || (!isSupervisor(viewer.role) && session.operatorUserId !== viewer.userId)) {
      throw new NotFoundException("Sessão de caixa não encontrada.");
    }
    return this.describe(orgId, session);
  }

  /**
   * Blind close for every role (Lote 7): while the session is open, the response carries the float, supplies and
   * withdrawals, but not the expected cash nor what would reveal it (cash sales, methods, cash refunds).
   */
  private async describe(orgId: string, session: Prisma.CashRegisterSessionGetPayload<object>) {
    const where = { orgId, sessionId: session.id };
    const open = session.status === "OPEN";
    const [movements, sales, names, payments, cashRefunds] = await Promise.all([
      this.db.cashMovement.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      this.db.salesOrder.aggregate({ where: { orgId, cashSessionId: session.id }, _count: { _all: true }, _sum: { totalCents: true } }),
      operatorNames(this.db, orgId, [session.operatorUserId, ...(session.closedByUserId ? [session.closedByUserId] : [])]),
      open ? [] : this.db.posPayment.groupBy({ by: ["method"], where, _count: { _all: true }, _sum: { amountCents: true, changeCents: true } }),
      // ADR 0005 phase 1: cash refunds leave this drawer (always confirmed at once).
      open ? null : this.db.posRefund.aggregate({ where: { ...where, method: "CASH", status: { not: "CANCELED" } }, _sum: { amountCents: true } }),
    ]);
    const byMethod = METHODS.flatMap((method) => {
      const own = payments.find((p) => p.method === method);
      return own ? [{ method, count: own._count._all, amountCents: own._sum.amountCents ?? 0 }] : [];
    });
    let changeGivenCents = 0;
    for (const p of payments) changeGivenCents += p._sum.changeCents ?? 0;
    // Reversals compensate the original entry (never edit it): reversed supplies leave, reversed withdrawals return.
    const kindOf = new Map(movements.map((m) => [m.id, m.kind]));
    const sum = (list: typeof movements) => list.reduce((n, m) => n + m.amountCents, 0);
    const reversals = movements.filter((m) => m.kind === "REVERSAL");
    const reversedIds = new Set(reversals.map((m) => m.reversesMovementId));
    const drawer = {
      openingCents: session.openingCashCents,
      suppliesCents: sum(movements.filter((m) => m.kind === "SUPPLY")),
      withdrawalsCents: sum(movements.filter((m) => m.kind === "WITHDRAWAL")),
      reversedSuppliesCents: sum(reversals.filter((m) => kindOf.get(m.reversesMovementId!) === "SUPPLY")),
      reversedWithdrawalsCents: sum(reversals.filter((m) => kindOf.get(m.reversesMovementId!) === "WITHDRAWAL")),
    };
    return {
      id: session.id,
      status: session.status,
      currency: session.currency,
      operatorUserId: session.operatorUserId,
      operatorName: names.get(session.operatorUserId) ?? null,
      openedAt: session.openedAt.toISOString(),
      closedAt: session.closedAt?.toISOString() ?? null,
      closedByName: session.closedByUserId && session.closedByUserId !== session.operatorUserId ? names.get(session.closedByUserId) ?? "Outra pessoa" : null,
      salesCount: sales._count._all,
      totalSoldCents: sales._sum.totalCents ?? 0,
      drawer,
      cash: open ? null : {
        ...drawer,
        cashRefundsCents: cashRefunds?._sum.amountCents ?? 0,
        cashSalesCents: byMethod.find((m) => m.method === "CASH")?.amountCents ?? 0,
        changeGivenCents,
        expectedCents: session.expectedCashCents!,
        countedCents: session.countedCashCents,
        differenceCents: session.differenceCents,
      },
      byMethod: open ? null : byMethod,
      openingNotes: session.openingNotes,
      closingNotes: session.closingNotes,
      movements: movements.map((m) => ({
        id: m.id, kind: m.kind, amountCents: m.amountCents, reason: m.reason, createdAt: m.createdAt.toISOString(),
        reversesMovementId: m.reversesMovementId, reversed: reversedIds.has(m.id),
      })),
      /** As vendas do caixa saem de `GET sales?sessionId=`. A Web anterior exige o campo: remover conforme o Plano Mestre, 25.9. */
      sales: null,
    };
  }

  /** The operator's open session. */
  async current(orgId: string, viewer: Viewer) {
    const session = await this.openSession(this.db, orgId, viewer.userId);
    return { session: session ? await this.describe(orgId, session) : null };
  }

  async open(orgId: string, viewer: Viewer, input: OpenCashSessionDto) {
    const currency = await this.currency(orgId, input.expectedCurrency);
    const notes = input.notes?.trim() || null;
    const replay = async () => {
      const saved = await this.db.cashRegisterSession.findUnique({ where: { orgId_openEntryKey: { orgId, openEntryKey: input.entryKey } } });
      if (!saved) return null;
      if (saved.operatorUserId !== viewer.userId || saved.openingCashCents !== input.openingCashCents || saved.openingNotes !== notes) {
        throw new ConflictException("A chave desta abertura já foi usada com outros dados.");
      }
      return saved;
    };
    if (await replay()) return this.current(orgId, viewer);
    if (await this.openSession(this.db, orgId, viewer.userId)) throw new ConflictException("Você já tem um caixa aberto. Feche-o antes de abrir outro.");
    try {
      await this.db.$transaction(async (tx) => {
        const session = await tx.cashRegisterSession.create({
          data: { orgId, operatorUserId: viewer.userId, currency, openingCashCents: input.openingCashCents, openEntryKey: input.entryKey, openingNotes: notes },
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId: viewer.userId, action: "CASH_SESSION_OPENED", entityType: "CashRegisterSession", entityId: session.id,
            context: "Abertura de caixa", metadata: { openingCashCents: input.openingCashCents },
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      if (!(await replay())) throw new ConflictException("Você já tem um caixa aberto. Feche-o antes de abrir outro.");
    }
    return this.current(orgId, viewer);
  }

  async movement(orgId: string, viewer: Viewer, input: CashMovementDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo (mínimo de 3 caracteres).");
    const requestHash = this.hash([input.kind, input.amountCents, reason]);
    const replay = async () => {
      const saved = await this.db.cashMovement.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved) return false;
      if (saved.requestHash !== requestHash || saved.actorUserId !== viewer.userId) throw new ConflictException("A chave deste lançamento já foi usada com outros dados.");
      return true;
    };
    if (await replay()) return this.current(orgId, viewer);
    try {
      await this.db.$transaction(async (tx) => {
        // Serializes withdrawals of the same session (the drawer can never go negative).
        const sessionId = await this.lockOwnOpenSession(tx, orgId, viewer.userId, "UPDATE");
        if (input.kind === "WITHDRAWAL") {
          const [{ expected }] = await tx.$queryRaw<Array<{ expected: bigint }>>`SELECT "nexo_cash_expected"(${sessionId}) AS expected`;
          if (Number(expected) < input.amountCents) throw new ConflictException(EMPTY_DRAWER);
        }
        const movement = await tx.cashMovement.create({
          data: { orgId, sessionId, kind: input.kind, amountCents: input.amountCents, reason, actorUserId: viewer.userId, entryKey: input.entryKey, requestHash },
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId: viewer.userId, action: input.kind === "SUPPLY" ? "CASH_SUPPLY_RECORDED" : "CASH_WITHDRAWAL_RECORDED",
            entityType: "CashRegisterSession", entityId: sessionId, context: reason,
            metadata: { movementId: movement.id, amountCents: input.amountCents },
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || !(await replay())) cashGuard(error);
    }
    return this.current(orgId, viewer);
  }

  private paymentKey(payments: Array<{ method: string; amountCents: number; tenderedCents?: number | null }>) {
    return JSON.stringify(payments.map((p) => [p.method, p.amountCents, p.tenderedCents ?? null]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  }

  async sale(orgId: string, viewer: Viewer, input: PosSaleDto) {
    if (!isSupervisor(viewer.role) && (input.lines.some((l) => l.unitPriceCents !== undefined) || (input.discountCents ?? 0) > 0)) {
      throw new ForbiddenException("Somente gerente ou administrador pode alterar preço ou conceder desconto no PDV.");
    }
    for (const p of input.payments) {
      if (p.tenderedCents !== undefined && p.method !== "CASH") throw new BadRequestException("Valor entregue só se aplica a pagamento em dinheiro.");
      if (p.tenderedCents !== undefined && p.tenderedCents < p.amountCents) throw new BadRequestException("O valor entregue em dinheiro é menor que o valor do pagamento.");
    }
    if (input.payments.filter((p) => p.method === "CASH").length > 1) throw new BadRequestException("Informe o dinheiro em um único pagamento.");
    const entryKey = `pos:${input.entryKey}`;
    const existing = await this.db.salesOrder.findUnique({
      where: { orgId_entryKey: { orgId, entryKey } },
      select: { channel: true, cashSessionId: true, currency: true, cashSession: { select: { operatorUserId: true } }, lines: { select: { productId: true, unitPriceCents: true } } },
    });
    if (existing && (existing.channel !== "POS" || existing.cashSession?.operatorUserId !== viewer.userId)) throw new ConflictException(USED_KEY);
    // Repetição: o que foi gravado decide. Preço, cliente ou moeda alterados depois não transformam a mesma venda em outra.
    const currency = existing?.currency ?? (await this.currency(orgId, input.expectedCurrency));
    if (input.customerId && !existing) {
      // §26: optional customer, only an ACTIVE customer of this organization (the order keeps the link; no charge).
      const customer = await this.db.customer.findFirst({ where: { id: input.customerId, orgId }, select: { active: true } });
      if (!customer) throw new NotFoundException("Cliente não encontrado nesta empresa.");
      if (!customer.active) throw new BadRequestException("Cliente inativo não pode ser vinculado a uma nova venda.");
    }
    const session = existing ? null : await this.openSession(this.db, orgId, viewer.userId);
    if (!existing && !session) throw new ConflictException("Abra o caixa antes de vender.");
    const soldAt = new Map(existing?.lines.map((l) => [l.productId, l.unitPriceCents]));
    const lines = input.lines.map((l) => ({ ...l, unitPriceCents: l.unitPriceCents ?? soldAt.get(l.productId) }));
    let recorded = false;
    const order = await this.sales.create(
      orgId,
      viewer.userId,
      { entryKey, expectedCurrency: currency, customerId: input.customerId, discountCents: input.discountCents ?? 0, shippingCents: 0, lines } as any,
      {
        cashSessionId: existing?.cashSessionId ?? session!.id,
        settle: async (tx, created) => {
          // Blocks a concurrent close of this session until the sale commits (the triggers re-check it is open).
          const sessionId = await this.lockOwnOpenSession(tx, orgId, viewer.userId, "SHARE");
          const paid = input.payments.reduce((n, p) => n + p.amountCents, 0);
          if (paid !== created.totalCents) {
            throw new BadRequestException(`Os pagamentos (${(paid / 100).toFixed(2)}) devem somar exatamente o total da venda (${(created.totalCents / 100).toFixed(2)}).`);
          }
          await tx.posPayment.createMany({
            data: input.payments.map((p) => ({
              orgId, sessionId, salesOrderId: created.id, method: p.method, amountCents: p.amountCents,
              tenderedCents: p.method === "CASH" ? p.tenderedCents ?? null : null,
              changeCents: p.method === "CASH" && p.tenderedCents !== undefined ? p.tenderedCents - p.amountCents : 0,
            })),
          });
          await tx.auditEvent.create({
            data: {
              orgId, actorUserId: viewer.userId, action: "POS_SALE_COMPLETED", entityType: "SalesOrder", entityId: created.id,
              context: "Venda no PDV", metadata: { sessionId, totalCents: created.totalCents, payments: input.payments.map((p) => ({ method: p.method, amountCents: p.amountCents })) },
            },
          });
          recorded = true;
        },
      },
    ).catch(cashGuard);
    // Replay: the stored payments must be the requested ones.
    const payments = await this.db.posPayment.findMany({ where: { orgId, salesOrderId: order.id } });
    if (this.paymentKey(payments) !== this.paymentKey(input.payments)) throw new ConflictException(USED_KEY);
    return { order, replayed: !recorded, payments: payments.map((p) => ({ method: p.method, amountCents: p.amountCents, tenderedCents: p.tenderedCents, changeCents: p.changeCents })) };
  }

  /**
   * O que aconteceu com uma tentativa de venda cuja resposta se perdeu. Só o próprio operador consulta. Sem registro, a
   * mesma chave continua valendo: se a primeira tentativa ainda chegar, a segunda não grava outra venda.
   */
  async attempt(orgId: string, viewer: Viewer, key: string) {
    if (key.length < 8 || key.length > 92) throw new BadRequestException("Tentativa inválida.");
    const order = await this.db.salesOrder.findFirst({
      where: { orgId, entryKey: `pos:${key}`, channel: "POS", cashSession: { operatorUserId: viewer.userId } },
      select: { id: true, totalCents: true, currency: true, createdAt: true, posPayments: { select: { changeCents: true } } },
    });
    return {
      sale: order && {
        orderId: order.id, receiptNumber: receiptNumber(order.id), totalCents: order.totalCents, currency: order.currency,
        createdAt: order.createdAt.toISOString(), changeCents: order.posPayments.reduce((n, p) => n + p.changeCents, 0),
      },
    };
  }

  /** Closes the operator's own open session, or (supervisors) any open session by id, with a reason. Idempotent for the same count. */
  async close(orgId: string, viewer: Viewer, sessionId: string, input: CloseCashSessionDto) {
    const notes = input.notes?.trim() || null;
    await this.db.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<Array<{ id: string; status: string; operatorUserId: string; countedCashCents: number | null; closingNotes: string | null }>>`
        SELECT id, status::text AS status, "operatorUserId", "countedCashCents", "closingNotes" FROM "CashRegisterSession"
        WHERE id = ${sessionId} AND "orgId" = ${orgId} FOR UPDATE`;
      if (!session || (!isSupervisor(viewer.role) && session.operatorUserId !== viewer.userId)) throw new NotFoundException("Sessão de caixa não encontrada.");
      const forAnother = session.operatorUserId !== viewer.userId;
      if (forAnother && (notes?.length ?? 0) < 3) throw new BadRequestException("Escreva por que você está fechando o caixa de outra pessoa.");
      if (session.status === "CLOSED") {
        if (session.countedCashCents === input.countedCashCents && session.closingNotes === notes) return;
        throw new ConflictException("Este caixa já foi fechado.");
      }
      const [{ expected }] = await tx.$queryRaw<Array<{ expected: bigint }>>`SELECT "nexo_cash_expected"(${sessionId}) AS expected`;
      const expectedCents = Number(expected);
      if (!Number.isSafeInteger(expectedCents) || expectedCents > INT_MAX) throw new ConflictException("Valores do caixa acima do limite.");
      const differenceCents = input.countedCashCents - expectedCents;
      await tx.cashRegisterSession.update({
        where: { id: sessionId },
        data: { status: "CLOSED", closedByUserId: viewer.userId, closedAt: new Date(), expectedCashCents: expectedCents, countedCashCents: input.countedCashCents, differenceCents, closingNotes: notes },
      });
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId: viewer.userId, action: "CASH_SESSION_CLOSED", entityType: "CashRegisterSession", entityId: sessionId,
          context: forAnother ? `Fechamento do caixa de outra pessoa: ${notes}`.slice(0, 500) : "Fechamento de caixa",
          metadata: { expectedCashCents: expectedCents, countedCashCents: input.countedCashCents, differenceCents, operatorUserId: session.operatorUserId, forAnother, reason: notes },
        },
      });
    });
    return this.report(orgId, sessionId, viewer);
  }
}

export function posViewer(user: any): Viewer {
  const userId = user?.userId ?? user?.sub;
  if (!userId) throw new ForbiddenException("Usuário não identificado.");
  return { userId: String(userId), role: String(user?.role ?? "") };
}

@Controller("commerce/pos")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN", "MANAGER", "STAFF")
export class PosController {
  constructor(private readonly service: PosService) {}
  private viewer = posViewer;
  @Get("customers") customers(@Org() org: string, @Query("q") q?: string) {
    return this.service.customers(org, typeof q === "string" ? q : "");
  }
  @Get("attempts/:key") attempt(@Org() org: string, @User() user: any, @Param("key") key: string) {
    return this.service.attempt(org, this.viewer(user), key);
  }
  @Get("sales/:id/receipt") receipt(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.receipt(org, id, this.viewer(user));
  }
  @Get("products") products(@Org() org: string, @Query("q") q?: string) {
    return this.service.products(org, typeof q === "string" ? q : "");
  }
  @Get("session") current(@Org() org: string, @User() user: any) {
    return this.service.current(org, this.viewer(user));
  }
  @Post("session") open(@Org() org: string, @User() user: any, @Body() body: OpenCashSessionDto) {
    return this.service.open(org, this.viewer(user), body);
  }
  @Post("session/movements") movement(@Org() org: string, @User() user: any, @Body() body: CashMovementDto) {
    return this.service.movement(org, this.viewer(user), body);
  }
  @Post("sales") sale(@Org() org: string, @User() user: any, @Body() body: PosSaleDto) {
    return this.service.sale(org, this.viewer(user), body);
  }
  @Post("sessions/:id/close") close(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: CloseCashSessionDto) {
    return this.service.close(org, this.viewer(user), id, body);
  }
  @Get("sessions/:id") report(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.report(org, id, this.viewer(user));
  }
}
