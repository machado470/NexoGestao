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
const METHODS = ["CASH", "PIX", "CARD", "TRANSFER", "OTHER"] as const;
type Tx = Prisma.TransactionClient;
type Viewer = { userId: string; role: string };
/** Database guards (triggers) raise plain errors; the cash-register ones become 409 with their own message. */
const CASH_GUARD_MESSAGES = ["A sessão de caixa não está aberta.", "A sangria excede o dinheiro esperado no caixa.", "O valor esperado no caixa mudou. Recarregue antes de fechar."];
function cashGuard(error: unknown): never {
  const text = error instanceof Error ? error.message : String(error);
  const known = CASH_GUARD_MESSAGES.find((m) => text.includes(m));
  if (known) throw new ConflictException(known === CASH_GUARD_MESSAGES[0] ? "O caixa não está aberto. Abra o caixa e tente novamente." : known);
  throw error;
}
/** Supervisors see every session and may set prices, discounts and close any session. */
const isSupervisor = (role: string) => role === "ADMIN" || role === "MANAGER";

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
 *   counted cash; expected cash and difference are computed and checked by the database, and a closed session is
 *   immutable.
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

  /** Products that can be sold at the counter, with the available quantity (kits: by current composition). */
  async products(orgId: string, q = "") {
    const text = q.trim().slice(0, 120);
    const products = await this.db.inventoryProduct.findMany({
      where: {
        orgId, active: true, kind: { in: ["SIMPLE", "VARIANT", "KIT"] },
        ...(text ? { OR: [{ sku: { contains: text, mode: "insensitive" } }, { name: { contains: text, mode: "insensitive" } }, { barcode: text }] } : {}),
      },
      orderBy: [{ name: "asc" }, { sku: "asc" }],
      take: 20,
      select: { id: true, sku: true, name: true, barcode: true, kind: true, saleCents: true, currency: true, onHand: true, reservedQuantity: true },
    });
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

  private async operatorNames(orgId: string, userIds: string[]) {
    const people = userIds.length
      ? await this.db.person.findMany({ where: { orgId, userId: { in: userIds } }, select: { userId: true, name: true } })
      : [];
    return new Map(people.map((p) => [p.userId!, p.name]));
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
    const names = await this.operatorNames(orgId, [order.cashSession.operatorUserId]);
    return {
      receiptNumber: `PDV-${order.id.slice(0, 8).toUpperCase()}`,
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

  /** Full session report. Operators see their own session; supervisors see any session of the organization. */
  async report(orgId: string, sessionId: string, viewer: Viewer) {
    const session = await this.db.cashRegisterSession.findFirst({ where: { id: sessionId, orgId } });
    if (!session || (!isSupervisor(viewer.role) && session.operatorUserId !== viewer.userId)) {
      throw new NotFoundException("Sessão de caixa não encontrada.");
    }
    return this.describe(orgId, session, true);
  }

  private async describe(orgId: string, session: Prisma.CashRegisterSessionGetPayload<object>, full: boolean) {
    const [movements, payments, sales, names, expected, cashRefunds] = await Promise.all([
      this.db.cashMovement.findMany({ where: { orgId, sessionId: session.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      this.db.posPayment.findMany({ where: { orgId, sessionId: session.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      this.db.salesOrder.findMany({
        where: { orgId, cashSessionId: session.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, createdAt: true, totalCents: true, discountCents: true, customer: { select: { name: true } }, _count: { select: { lines: true } } },
      }),
      this.operatorNames(orgId, [session.operatorUserId]),
      this.db.$queryRaw<Array<{ expected: bigint }>>`SELECT "nexo_cash_expected"(${session.id}) AS expected`,
      // ADR 0005 phase 1: cash refunds leave this drawer (always confirmed at once).
      this.db.posRefund.findMany({ where: { orgId, sessionId: session.id, method: "CASH", status: { not: "CANCELED" } }, select: { amountCents: true } }),
    ]);
    const byMethod = METHODS.map((method) => {
      const own = payments.filter((p) => p.method === method);
      return { method, count: own.length, amountCents: own.reduce((n, p) => n + p.amountCents, 0) };
    }).filter((m) => m.count > 0);
    const supplies = movements.filter((m) => m.kind === "SUPPLY").reduce((n, m) => n + m.amountCents, 0);
    const withdrawals = movements.filter((m) => m.kind === "WITHDRAWAL").reduce((n, m) => n + m.amountCents, 0);
    // Reversals compensate the original entry (never edit it): reversed supplies leave, reversed withdrawals return.
    const kindOf = new Map(movements.map((m) => [m.id, m.kind]));
    const reversals = movements.filter((m) => m.kind === "REVERSAL");
    const reversedSupplies = reversals.filter((m) => kindOf.get(m.reversesMovementId!) === "SUPPLY").reduce((n, m) => n + m.amountCents, 0);
    const reversedWithdrawals = reversals.filter((m) => kindOf.get(m.reversesMovementId!) === "WITHDRAWAL").reduce((n, m) => n + m.amountCents, 0);
    const reversedIds = new Set(reversals.map((m) => m.reversesMovementId));
    const base = {
      id: session.id,
      status: session.status,
      currency: session.currency,
      operatorUserId: session.operatorUserId,
      operatorName: names.get(session.operatorUserId) ?? null,
      openedAt: session.openedAt.toISOString(),
      closedAt: session.closedAt?.toISOString() ?? null,
      salesCount: sales.length,
      totalSoldCents: sales.reduce((n, o) => n + o.totalCents, 0),
    };
    if (!full) return { ...base, cash: null, byMethod: null, movements: null, sales: null };
    return {
      ...base,
      cash: {
        openingCents: session.openingCashCents,
        suppliesCents: supplies,
        withdrawalsCents: withdrawals,
        reversedSuppliesCents: reversedSupplies,
        reversedWithdrawalsCents: reversedWithdrawals,
        cashRefundsCents: cashRefunds.reduce((n, r) => n + r.amountCents, 0),
        cashSalesCents: byMethod.find((m) => m.method === "CASH")?.amountCents ?? 0,
        changeGivenCents: payments.reduce((n, p) => n + p.changeCents, 0),
        expectedCents: session.expectedCashCents ?? Number(expected[0].expected),
        countedCents: session.countedCashCents,
        differenceCents: session.differenceCents,
      },
      byMethod,
      openingNotes: session.openingNotes,
      closingNotes: session.closingNotes,
      movements: movements.map((m) => ({
        id: m.id, kind: m.kind, amountCents: m.amountCents, reason: m.reason, createdAt: m.createdAt.toISOString(),
        reversesMovementId: m.reversesMovementId, reversed: reversedIds.has(m.id),
      })),
      sales: sales.map((o) => ({
        id: o.id, createdAt: o.createdAt.toISOString(), totalCents: o.totalCents, discountCents: o.discountCents, lineCount: o._count.lines,
        customerName: o.customer?.name ?? null,
        payments: payments.filter((p) => p.salesOrderId === o.id).map((p) => ({ method: p.method, amountCents: p.amountCents, tenderedCents: p.tenderedCents, changeCents: p.changeCents })),
      })),
    };
  }

  /**
   * The operator's open session. While open, the operator sees counts and totals but not the expected cash in the
   * drawer (blind close); supervisors see the full report.
   */
  async current(orgId: string, viewer: Viewer) {
    const session = await this.openSession(this.db, orgId, viewer.userId);
    return { session: session ? await this.describe(orgId, session, isSupervisor(viewer.role)) : null };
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
          if (Number(expected) < input.amountCents) throw new ConflictException("A sangria excede o dinheiro esperado no caixa.");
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
    const currency = await this.currency(orgId, input.expectedCurrency);
    if (input.customerId) {
      // §26: optional customer, only an ACTIVE customer of this organization (the order keeps the link; no charge).
      const customer = await this.db.customer.findFirst({ where: { id: input.customerId, orgId }, select: { active: true } });
      if (!customer) throw new NotFoundException("Cliente não encontrado nesta empresa.");
      if (!customer.active) throw new BadRequestException("Cliente inativo não pode ser vinculado a uma nova venda.");
    }
    const entryKey = `pos:${input.entryKey}`;
    const session = await this.openSession(this.db, orgId, viewer.userId);
    const existing = await this.db.salesOrder.findUnique({ where: { orgId_entryKey: { orgId, entryKey } }, select: { id: true, channel: true, cashSessionId: true } });
    if (existing) {
      const owner = existing.cashSessionId ? await this.db.cashRegisterSession.findFirst({ where: { id: existing.cashSessionId, orgId } }) : null;
      if (existing.channel !== "POS" || owner?.operatorUserId !== viewer.userId) throw new ConflictException("A chave desta venda já foi usada com outros dados.");
    } else if (!session) {
      throw new ConflictException("Abra o caixa antes de vender.");
    }
    const order = await this.sales.create(
      orgId,
      viewer.userId,
      { entryKey, expectedCurrency: currency, customerId: input.customerId, discountCents: input.discountCents ?? 0, shippingCents: 0, lines: input.lines } as any,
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
        },
      },
    ).catch(cashGuard);
    // Replay: the stored payments must be the requested ones.
    const payments = await this.db.posPayment.findMany({ where: { orgId, salesOrderId: order.id } });
    if (this.paymentKey(payments) !== this.paymentKey(input.payments)) throw new ConflictException("A chave desta venda já foi usada com outros pagamentos.");
    return { order, payments: payments.map((p) => ({ method: p.method, amountCents: p.amountCents, tenderedCents: p.tenderedCents, changeCents: p.changeCents })) };
  }

  /** Closes the operator's own open session, or (supervisors) any open session by id. Idempotent for the same count. */
  async close(orgId: string, viewer: Viewer, sessionId: string, input: CloseCashSessionDto) {
    const notes = input.notes?.trim() || null;
    await this.db.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<Array<{ id: string; status: string; operatorUserId: string; countedCashCents: number | null; closingNotes: string | null }>>`
        SELECT id, status::text AS status, "operatorUserId", "countedCashCents", "closingNotes" FROM "CashRegisterSession"
        WHERE id = ${sessionId} AND "orgId" = ${orgId} FOR UPDATE`;
      if (!session || (!isSupervisor(viewer.role) && session.operatorUserId !== viewer.userId)) throw new NotFoundException("Sessão de caixa não encontrada.");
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
          context: "Fechamento de caixa", metadata: { expectedCashCents: expectedCents, countedCashCents: input.countedCashCents, differenceCents, operatorUserId: session.operatorUserId },
        },
      });
    });
    return this.report(orgId, sessionId, viewer);
  }

  /** Supervisors: sessions of the organization, most recent first. */
  async list(orgId: string, status?: string) {
    if (status && status !== "OPEN" && status !== "CLOSED") throw new BadRequestException("Situação inválida.");
    const sessions = await this.db.cashRegisterSession.findMany({
      where: { orgId, ...(status ? { status: status as "OPEN" | "CLOSED" } : {}) },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    const totals = sessions.length
      ? await this.db.salesOrder.groupBy({ by: ["cashSessionId"], where: { orgId, cashSessionId: { in: sessions.map((s) => s.id) } }, _sum: { totalCents: true }, _count: { _all: true } })
      : [];
    const names = await this.operatorNames(orgId, [...new Set(sessions.map((s) => s.operatorUserId))]);
    const by = new Map(totals.map((t) => [t.cashSessionId, t]));
    return {
      items: sessions.map((s) => ({
        id: s.id, status: s.status, operatorUserId: s.operatorUserId, operatorName: names.get(s.operatorUserId) ?? null, currency: s.currency,
        openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null,
        salesCount: by.get(s.id)?._count._all ?? 0, totalSoldCents: by.get(s.id)?._sum.totalCents ?? 0,
        expectedCashCents: s.expectedCashCents, countedCashCents: s.countedCashCents, differenceCents: s.differenceCents,
      })),
    };
  }
}

@Controller("commerce/pos")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN", "MANAGER", "STAFF")
export class PosController {
  constructor(private readonly service: PosService) {}
  private viewer(user: any): Viewer {
    const userId = user?.userId ?? user?.sub;
    if (!userId) throw new ForbiddenException("Usuário não identificado.");
    return { userId: String(userId), role: String(user?.role ?? "") };
  }
  @Get("customers") customers(@Org() org: string, @Query("q") q?: string) {
    return this.service.customers(org, typeof q === "string" ? q : "");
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
  @Get("sessions") @Roles("ADMIN", "MANAGER") list(@Org() org: string, @Query("status") status?: string) {
    return this.service.list(org, status);
  }
}
