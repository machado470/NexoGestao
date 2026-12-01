import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, UnauthorizedException, UseGuards,
} from "@nestjs/common";
import { PaymentMethod, Prisma } from "@prisma/client";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from "class-validator";
import { createHash } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { SalesOrdersService, SalesReturnDto } from "./sales-orders";

const INT_MAX = 2_147_483_647;
const METHODS = ["CASH", "PIX", "CARD", "TRANSFER", "OTHER"] as const;

export class PosRefundDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsUUID() salesOrderId!: string;
  @IsUUID() salesReturnId!: string;
  @IsIn(METHODS as unknown as string[]) method!: PaymentMethod;
  @IsInt() @Min(1) @Max(INT_MAX) amountCents!: number;
  /** Cash only: the OPEN cash session the money leaves from. */
  @IsOptional() @IsUUID() sessionId?: string;
  @IsString() @MinLength(3) @MaxLength(200) reason!: string;
}
export class ConfirmPosRefundDto {
  @IsOptional() @IsString() @MaxLength(120) confirmationRef?: string;
}
export class CancelPosRefundDto {
  @IsString() @MinLength(3) @MaxLength(200) reason!: string;
}
export class CashReversalDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(200) reason!: string;
}

/** Messages raised by the database guards (triggers) that are business conflicts, not server errors. */
const GUARDS = [
  "O reembolso excede o valor devolvido.",
  "O reembolso excede o valor pago nesta forma de pagamento.",
  "O reembolso excede o dinheiro esperado no caixa.",
  "A sessão de caixa não está aberta.",
  "A devolução não pertence a esta venda.",
  "Reembolso compensatório só se aplica a vendas do PDV.",
  "O estorno excede o dinheiro esperado no caixa.",
  "Só é possível estornar suprimento ou sangria desta sessão de caixa.",
  "A moeda do caixa difere da moeda da venda.",
];
function guard(error: unknown): never {
  const text = error instanceof Error ? error.message : String(error);
  const known = GUARDS.find((m) => text.includes(m));
  if (known) throw new ConflictException(known);
  throw error;
}

type Tx = Prisma.TransactionClient;

/**
 * ADR 0005 — phase 1. Compensating, immutable refunds of POS sales and reversals of cash entries; ADMIN/MANAGER only.
 * - A refund always points to a registered return (the stock authority stays in the sales-return routine) and can
 *   never exceed the returned value nor what was paid in that method (checked here and by the database).
 * - Cash refunds leave an OPEN cash session (they reduce its expected cash) and are confirmed at once; Pix, card,
 *   transfer and other refunds stay PENDING_CONFIRMATION until someone confirms them manually (manual reconciliation).
 * - A reversal compensates a supply or withdrawal of an open session, once, with the same amount; nothing is edited
 *   or deleted. Charge/Payment are never touched.
 */
@Injectable()
export class PosRefundsService {
  constructor(private readonly db: PrismaService, private readonly sales: SalesOrdersService) {}

  private hash(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }

  private async posOrder(db: Tx | PrismaService, orgId: string, id: string) {
    const order = await db.salesOrder.findFirst({ where: { id, orgId, channel: "POS" }, select: { id: true, currency: true, totalCents: true, createdAt: true } });
    if (!order) throw new NotFoundException("Venda do PDV não encontrada.");
    return order;
  }

  /** What can still be refunded: payments and refunds per method, and each return with its remaining value. */
  async refundable(orgId: string, orderId: string) {
    const order = await this.posOrder(this.db, orgId, orderId);
    const [payments, refunds, returns, lines] = await Promise.all([
      this.db.posPayment.findMany({ where: { orgId, salesOrderId: orderId } }),
      this.db.posRefund.findMany({ where: { orgId, salesOrderId: orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      this.db.salesReturn.findMany({ where: { orgId, salesOrderId: orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, createdAt: true, creditCents: true, reason: true } }),
      this.db.salesOrderLine.findMany({ where: { orgId, salesOrderId: orderId }, orderBy: [{ sku: "asc" }, { id: "asc" }], select: { id: true, sku: true, name: true, quantity: true, returnedQuantity: true, unitPriceCents: true } }),
    ]);
    const active = refunds.filter((r) => r.status !== "CANCELED");
    return {
      orderId,
      receiptNumber: `PDV-${orderId.slice(0, 8).toUpperCase()}`,
      currency: order.currency,
      totalCents: order.totalCents,
      byMethod: METHODS.map((method) => ({
        method,
        paidCents: payments.filter((p) => p.method === method).reduce((n, p) => n + p.amountCents, 0),
        refundedCents: active.filter((r) => r.method === method).reduce((n, r) => n + r.amountCents, 0),
      })).filter((m) => m.paidCents > 0 || m.refundedCents > 0),
      returns: returns.map((r) => {
        const refunded = active.filter((x) => x.salesReturnId === r.id).reduce((n, x) => n + x.amountCents, 0);
        return { id: r.id, createdAt: r.createdAt.toISOString(), reason: r.reason, creditCents: r.creditCents, refundedCents: refunded, remainingCents: Math.max(0, r.creditCents - refunded) };
      }),
      refunds: refunds.map((r) => this.present(r)),
      lines,
    };
  }

  private present(r: Prisma.PosRefundGetPayload<object>) {
    return {
      id: r.id, salesOrderId: r.salesOrderId, salesReturnId: r.salesReturnId, sessionId: r.sessionId, method: r.method, amountCents: r.amountCents,
      status: r.status, reason: r.reason, createdAt: r.createdAt.toISOString(), authorizedByUserId: r.authorizedByUserId,
      confirmedAt: r.confirmedAt?.toISOString() ?? null, confirmationRef: r.confirmationRef,
      canceledAt: r.canceledAt?.toISOString() ?? null, cancelReason: r.cancelReason,
    };
  }

  /** Registers the return of a POS sale through the existing sales-return routine (stock authority unchanged). */
  async registerReturn(orgId: string, actorUserId: string, orderId: string, input: SalesReturnDto) {
    await this.posOrder(this.db, orgId, orderId);
    await this.sales.returnOrder(orgId, actorUserId, orderId, input);
    return this.refundable(orgId, orderId);
  }

  async refund(orgId: string, actorUserId: string, input: PosRefundDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo do reembolso.");
    if (input.method === "CASH" && !input.sessionId) throw new BadRequestException("Reembolso em dinheiro exige uma sessão de caixa aberta.");
    if (input.method !== "CASH" && input.sessionId) throw new BadRequestException("Somente reembolso em dinheiro sai de uma sessão de caixa.");
    const requestHash = this.hash([input.salesOrderId, input.salesReturnId, input.method, input.amountCents, input.sessionId ?? null, reason]);
    const replay = async () => {
      const saved = await this.db.posRefund.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved) return null;
      if (saved.requestHash !== requestHash) throw new ConflictException("A chave deste reembolso já foi usada com outros dados.");
      return saved;
    };
    const previous = await replay();
    if (previous) return this.refundable(orgId, previous.salesOrderId);
    try {
      await this.db.$transaction(async (tx) => {
        // Same lock order as the database guard: the sale first, then the session.
        const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "SalesOrder" WHERE id = ${input.salesOrderId} AND "orgId" = ${orgId} AND channel = 'POS' FOR UPDATE`;
        if (!locked) throw new NotFoundException("Venda do PDV não encontrada.");
        const ret = await tx.salesReturn.findFirst({ where: { id: input.salesReturnId, orgId, salesOrderId: input.salesOrderId }, select: { creditCents: true } });
        if (!ret) throw new NotFoundException("Devolução não encontrada para esta venda.");
        if (input.sessionId) {
          const session = await tx.cashRegisterSession.findFirst({ where: { id: input.sessionId, orgId }, select: { status: true } });
          if (!session) throw new NotFoundException("Sessão de caixa não encontrada.");
          if (session.status !== "OPEN") throw new ConflictException("A sessão de caixa não está aberta.");
        }
        const refund = await tx.posRefund.create({
          data: {
            orgId, salesOrderId: input.salesOrderId, salesReturnId: input.salesReturnId, sessionId: input.sessionId ?? null, method: input.method,
            amountCents: input.amountCents, reason, entryKey: input.entryKey, requestHash, authorizedByUserId: actorUserId,
            // The database sets the final status from the method (cash: confirmed now; others: pending confirmation).
            status: input.method === "CASH" ? "CONFIRMED" : "PENDING_CONFIRMATION",
          },
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: "POS_REFUND_RECORDED", entityType: "SalesOrder", entityId: input.salesOrderId, context: reason,
            metadata: { refundId: refund.id, salesReturnId: input.salesReturnId, method: input.method, amountCents: input.amountCents, status: refund.status, sessionId: input.sessionId ?? null },
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002" && (await replay())) return this.refundable(orgId, input.salesOrderId);
      guard(error);
    }
    return this.refundable(orgId, input.salesOrderId);
  }

  /** Manual reconciliation of a non-cash refund: confirm (with an optional reference) or cancel. Idempotent. */
  async settle(orgId: string, actorUserId: string, refundId: string, outcome: "CONFIRMED" | "CANCELED", detail: string | null) {
    const current = await this.db.posRefund.findFirst({ where: { id: refundId, orgId } });
    if (!current) throw new NotFoundException("Reembolso não encontrado.");
    if (current.status !== "PENDING_CONFIRMATION") {
      if (current.status === outcome) return this.present(current);
      throw new ConflictException(current.status === "CONFIRMED" ? "Este reembolso já foi confirmado." : "Este reembolso foi cancelado.");
    }
    await this.db.$transaction(async (tx) => {
      const changed = await tx.posRefund.updateMany({
        where: { id: refundId, orgId, status: "PENDING_CONFIRMATION" },
        data: outcome === "CONFIRMED"
          ? { status: "CONFIRMED", confirmedByUserId: actorUserId, confirmedAt: new Date(), confirmationRef: detail }
          : { status: "CANCELED", canceledByUserId: actorUserId, canceledAt: new Date(), cancelReason: detail },
      });
      if (!changed.count) throw new ConflictException("O reembolso mudou durante a operação. Recarregue e tente novamente.");
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, action: outcome === "CONFIRMED" ? "POS_REFUND_CONFIRMED" : "POS_REFUND_CANCELED", entityType: "SalesOrder",
          entityId: current.salesOrderId, context: detail ?? "Confirmação manual", metadata: { refundId, method: current.method, amountCents: current.amountCents },
        },
      });
    });
    return this.present((await this.db.posRefund.findFirst({ where: { id: refundId, orgId } }))!);
  }

  /** Pending non-cash refunds of the organization (manual reconciliation queue). */
  async pending(orgId: string) {
    const rows = await this.db.posRefund.findMany({ where: { orgId, status: "PENDING_CONFIRMATION" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100 });
    return { items: rows.map((r) => ({ ...this.present(r), receiptNumber: `PDV-${r.salesOrderId.slice(0, 8).toUpperCase()}` })) };
  }

  /** Compensating reversal of a supply or withdrawal of an open session (same amount, once). */
  async reverse(orgId: string, actorUserId: string, movementId: string, input: CashReversalDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo do estorno.");
    const requestHash = this.hash([movementId, reason]);
    const replay = async () => {
      const saved = await this.db.cashMovement.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved) return null;
      if (saved.requestHash !== requestHash) throw new ConflictException("A chave deste estorno já foi usada com outros dados.");
      return saved;
    };
    if (await replay()) return { reversed: true };
    const original = await this.db.cashMovement.findFirst({ where: { id: movementId, orgId } });
    if (!original) throw new NotFoundException("Lançamento de caixa não encontrado.");
    if (original.kind === "REVERSAL") throw new BadRequestException("Um estorno não pode ser estornado; registre um novo lançamento.");
    try {
      await this.db.$transaction(async (tx) => {
        const [session] = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status::text AS status FROM "CashRegisterSession" WHERE id = ${original.sessionId} AND "orgId" = ${orgId} FOR UPDATE`;
        if (session?.status !== "OPEN") throw new ConflictException("Só é possível estornar lançamentos de um caixa aberto.");
        if (await tx.cashMovement.findFirst({ where: { orgId, reversesMovementId: movementId }, select: { id: true } })) {
          throw new ConflictException("Este lançamento já foi estornado.");
        }
        const reversal = await tx.cashMovement.create({
          data: {
            orgId, sessionId: original.sessionId, kind: "REVERSAL", amountCents: original.amountCents, reason, actorUserId,
            entryKey: input.entryKey, requestHash, reversesMovementId: movementId,
          },
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: "CASH_MOVEMENT_REVERSED", entityType: "CashRegisterSession", entityId: original.sessionId, context: reason,
            metadata: { movementId, reversalId: reversal.id, originalKind: original.kind, amountCents: original.amountCents },
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        if (await replay()) return { reversed: true };
        throw new ConflictException("Este lançamento já foi estornado.");
      }
      guard(error);
    }
    return { reversed: true };
  }
}

@Controller("commerce/pos")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN", "MANAGER")
export class PosRefundsController {
  constructor(private readonly service: PosRefundsService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get("sales/:id/refunds") refundable(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.refundable(org, id);
  }
  @Post("sales/:id/returns") registerReturn(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: SalesReturnDto) {
    return this.service.registerReturn(org, this.actor(user), id, body);
  }
  @Post("refunds") refund(@Org() org: string, @User() user: any, @Body() body: PosRefundDto) {
    return this.service.refund(org, this.actor(user), body);
  }
  @Get("refunds/pending") pending(@Org() org: string) {
    return this.service.pending(org);
  }
  @Post("refunds/:id/confirm") confirm(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: ConfirmPosRefundDto) {
    return this.service.settle(org, this.actor(user), id, "CONFIRMED", body.confirmationRef?.trim() || null);
  }
  @Post("refunds/:id/cancel") cancel(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: CancelPosRefundDto) {
    const reason = body.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo do cancelamento.");
    return this.service.settle(org, this.actor(user), id, "CANCELED", reason);
  }
  @Post("movements/:id/reverse") reverse(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: CashReversalDto) {
    return this.service.reverse(org, this.actor(user), id, body);
  }
}
