import {
  BadRequestException, Body, ConflictException, Controller, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, UnauthorizedException, UseGuards,
} from "@nestjs/common";
import { PaymentMethod, Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { createHash } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { EMPTY_DRAWER, METHODS, operatorNames, posViewer } from "./pos";
import { PosSalesService } from "./pos-sales";
import { returnCredits } from "./order-credits";
import { ReturnLineDto, SalesOrdersService } from "./sales-orders";

const INT_MAX = 2_147_483_647;

export class ReturnQuoteLineDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) @Max(1_000_000) quantity!: number;
}
export class ReturnQuoteDto {
  /** Vazio: o que já foi devolvido e está sem reembolso. */
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ReturnQuoteLineDto) lines!: ReturnQuoteLineDto[];
}
export class PosRefundDto {
  /** Cada reembolso usa a chave com um sufixo; por isso o limite é menor que o da coluna. */
  @IsString() @MinLength(8) @MaxLength(90) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(200) reason!: string;
  /** O valor que a pessoa confirmou na tela. */
  @IsInt() @Min(0) @Max(INT_MAX) expectedCents!: number;
  /** Só quando há dinheiro a devolver: o caixa aberto de onde ele sai. */
  @IsOptional() @IsUUID() sessionId?: string;
}
export class PosReturnDto extends PosRefundDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ReturnLineDto) lines!: ReturnLineDto[];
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
const PLAIN: Record<string, string> = { "O reembolso excede o dinheiro esperado no caixa.": EMPTY_DRAWER, "O estorno excede o dinheiro esperado no caixa.": EMPTY_DRAWER };
function guard(error: unknown): never {
  const text = error instanceof Error ? error.message : String(error);
  const known = GUARDS.find((m) => text.includes(m));
  if (known) throw new ConflictException(PLAIN[known] ?? known);
  throw error;
}

type Tx = Prisma.TransactionClient;
type Part = { salesReturnId: string | null; method: PaymentMethod; amountCents: number };
const total = (parts: Array<{ amountCents: number }>) => parts.reduce((n, p) => n + p.amountCents, 0);

/**
 * Divide valores a reembolsar entre as formas em que a venda foi paga, sem passar do que ainda resta em cada uma.
 * O dinheiro vem primeiro: é o que se resolve no balcão, na hora.
 */
export function allocateRefunds(
  paid: Array<{ method: PaymentMethod; amountCents: number }>,
  refunded: Array<{ method: PaymentMethod; amountCents: number }>,
  owed: Array<{ salesReturnId: string | null; cents: number }>,
): Part[] {
  const left = METHODS.map((method) => ({
    method, cents: total(paid.filter((p) => p.method === method)) - total(refunded.filter((r) => r.method === method)),
  }));
  return owed.flatMap(({ salesReturnId, cents }) => {
    let rest = cents;
    return left.flatMap((source) => {
      const amountCents = Math.min(rest, Math.max(0, source.cents));
      if (amountCents <= 0) return [];
      rest -= amountCents;
      source.cents -= amountCents;
      return [{ salesReturnId, method: source.method, amountCents }];
    });
  });
}

/**
 * ADR 0005 — phase 1, and Comercial · Lote 7. Compensating, immutable refunds of POS sales and reversals of cash
 * entries; ADMIN/MANAGER only.
 * - The return and its refunds are ONE transaction: stock, credit, refunds and audit are all recorded, or nothing is.
 *   The amounts are computed here, never typed: the credit with the prorated discount, split by what was paid.
 * - Cash refunds leave an OPEN cash session and are confirmed at once; Pix, card, transfer and other refunds stay
 *   PENDING_CONFIRMATION, and count as refunded money only after someone confirms them (manual reconciliation).
 * - A reversal compensates a supply or withdrawal of an open session, once, with the same amount; nothing is edited
 *   or deleted. Charge/Payment are never touched.
 */
@Injectable()
export class PosRefundsService {
  constructor(private readonly db: PrismaService, private readonly sales: SalesOrdersService) {}

  private hash(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }

  /** O que se deve a cada devolução ainda sem reembolso, e o que já saiu por forma de pagamento. */
  private async standing(db: Tx | PrismaService, orgId: string, orderId: string) {
    const [payments, refunds, returns] = await Promise.all([
      db.posPayment.findMany({ where: { orgId, salesOrderId: orderId }, select: { method: true, amountCents: true } }),
      db.posRefund.findMany({ where: { orgId, salesOrderId: orderId, status: { not: "CANCELED" } }, select: { method: true, amountCents: true, salesReturnId: true } }),
      db.salesReturn.findMany({ where: { orgId, salesOrderId: orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, creditCents: true } }),
    ]);
    const owed = returns
      .map((r) => ({ salesReturnId: r.id, cents: r.creditCents - total(refunds.filter((x) => x.salesReturnId === r.id)) }))
      .filter((r) => r.cents > 0);
    return { payments, refunds, owed, creditedCents: returns.reduce((n, r) => n + r.creditCents, 0) };
  }

  /** O valor e a divisão de uma devolução, antes de confirmar. Somente leitura, com a mesma conta do registro. */
  async quote(orgId: string, actorUserId: string, orderId: string, input: ReturnQuoteDto) {
    const order = await this.db.salesOrder.findFirst({
      where: { id: orderId, orgId, channel: "POS" },
      select: { subtotalCents: true, discountCents: true, currency: true, lines: { select: { id: true, quantity: true, returnedQuantity: true, canceledQuantity: true, unitPriceCents: true } } },
    });
    if (!order) throw new NotFoundException("Venda do PDV não encontrada.");
    const byId = new Map(order.lines.map((l) => [l.id, l]));
    if (new Set(input.lines.map((l) => l.orderLineId)).size !== input.lines.length || input.lines.some((l) => !byId.has(l.orderLineId))) {
      throw new BadRequestException("Há itens que não pertencem a esta venda.");
    }
    if (input.lines.some((l) => byId.get(l.orderLineId)!.returnedQuantity + l.quantity > byId.get(l.orderLineId)!.quantity)) {
      throw new ConflictException("A devolução passa do que foi vendido. Atualize a venda e tente de novo.");
    }
    const { payments, refunds, owed, creditedCents } = await this.standing(this.db, orgId, orderId);
    const wanted = input.lines.length
      ? [{ salesReturnId: null, cents: returnCredits(order, order.lines, creditedCents, input.lines).reduce((n, cents) => n + cents, 0) }]
      : owed;
    const split = allocateRefunds(payments, refunds, wanted);
    const parts = METHODS.map((method) => ({ method, amountCents: total(split.filter((p) => p.method === method)) })).filter((p) => p.amountCents > 0);
    const cash = parts.find((p) => p.method === "CASH")?.amountCents ?? 0;
    return { totalCents: total(parts), currency: order.currency, parts, drawers: cash ? await this.drawers(orgId, actorUserId, order.currency, cash) : [] };
  }

  /** Caixas abertos de onde o dinheiro pode sair: o da própria pessoa primeiro. Diz se cabe, não quanto há (fechamento cego). */
  private async drawers(orgId: string, actorUserId: string, currency: string, cents: number) {
    const open = await this.db.$queryRaw<Array<{ id: string; operatorUserId: string; enough: boolean }>>`
      SELECT id, "operatorUserId", "nexo_cash_expected"(id) >= ${cents} AS enough FROM "CashRegisterSession"
      WHERE "orgId" = ${orgId} AND status = 'OPEN' AND currency = ${currency} ORDER BY "openedAt", id`;
    const names = await operatorNames(this.db, orgId, open.map((s) => s.operatorUserId));
    return open
      .map((s) => ({ sessionId: s.id, operatorName: names.get(s.operatorUserId) ?? null, own: s.operatorUserId === actorUserId, enough: s.enough }))
      .sort((a, b) => Number(b.own) - Number(a.own));
  }

  /**
   * Trava a gaveta antes de conferir o saldo. A trava é exclusiva: dois reembolsos ao mesmo tempo, ou um reembolso e uma
   * retirada, não podem contar o mesmo dinheiro. Vem antes dos produtos, na mesma ordem da venda.
   */
  private async takeFromDrawer(tx: Tx, orgId: string, actorUserId: string, sessionId: string | undefined, cents: number) {
    const [session] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT id, status::text AS status FROM "CashRegisterSession"
      WHERE "orgId" = ${orgId} AND ${sessionId ? Prisma.sql`id = ${sessionId}` : Prisma.sql`"operatorUserId" = ${actorUserId} AND status = 'OPEN'`} FOR UPDATE`;
    if (!session) {
      if (sessionId) throw new NotFoundException("Caixa não encontrado.");
      throw new ConflictException("Abra um caixa para devolver em dinheiro.");
    }
    if (session.status !== "OPEN") throw new ConflictException("Este caixa já foi fechado. Escolha outro.");
    const [{ enough }] = await tx.$queryRaw<Array<{ enough: boolean }>>`SELECT "nexo_cash_expected"(${session.id}) >= ${cents} AS enough`;
    if (!enough) throw new ConflictException(EMPTY_DRAWER);
    return session.id;
  }

  private confirmed(parts: Part[], expectedCents: number) {
    if (total(parts) !== expectedCents) throw new ConflictException("O valor do reembolso mudou. Confira o novo valor antes de confirmar.");
  }

  private async record(tx: Tx, orgId: string, actorUserId: string, orderId: string, input: PosRefundDto, parts: Array<Part & { salesReturnId: string }>, sessionId: string | null) {
    const requestHash = this.hash([orderId, input.expectedCents, input.reason.trim()]);
    for (const [index, part] of parts.entries()) {
      const cash = part.method === "CASH";
      const refund = await tx.posRefund.create({
        data: {
          orgId, salesOrderId: orderId, salesReturnId: part.salesReturnId, sessionId: cash ? sessionId : null, method: part.method, amountCents: part.amountCents,
          reason: input.reason.trim(), entryKey: `${input.entryKey}:${index}`, requestHash, authorizedByUserId: actorUserId,
          // The database sets the final status from the method (cash: confirmed now; others: pending confirmation).
          status: cash ? "CONFIRMED" : "PENDING_CONFIRMATION",
        },
      });
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, action: "POS_REFUND_RECORDED", entityType: "SalesOrder", entityId: orderId, context: input.reason.trim(),
          metadata: { refundId: refund.id, salesReturnId: part.salesReturnId, method: part.method, amountCents: part.amountCents, status: refund.status, sessionId: refund.sessionId },
        },
      });
    }
  }

  /** Devolução e reembolso em uma única transação: ou grava tudo, ou nada. Repetir a mesma chave não repete nada. */
  async returnAndRefund(orgId: string, actorUserId: string, orderId: string, input: PosReturnDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Escreva o motivo da devolução.");
    const order = await this.db.salesOrder.findFirst({ where: { id: orderId, orgId, channel: "POS" }, select: { id: true } });
    if (!order) throw new NotFoundException("Venda do PDV não encontrada.");
    let parts: Part[] = [], drawer: string | null = null;
    await this.sales
      .returnOrder(orgId, actorUserId, orderId, { entryKey: input.entryKey, reason, lines: input.lines }, {
        verify: async (tx, creditCents) => {
          const { payments, refunds } = await this.standing(tx, orgId, orderId);
          parts = allocateRefunds(payments, refunds, [{ salesReturnId: null, cents: creditCents }]);
          // A soma das formas cobre qualquer crédito; se não cobrir, há um registro incoerente e nada é gravado.
          if (total(parts) !== creditCents) throw new ConflictException("Esta venda tem reembolsos que não batem com as devoluções. Nada foi registrado.");
          this.confirmed(parts, input.expectedCents);
          const cash = total(parts.filter((p) => p.method === "CASH"));
          drawer = cash ? await this.takeFromDrawer(tx, orgId, actorUserId, input.sessionId, cash) : null;
        },
        settle: async (tx, created) => {
          await tx.auditEvent.create({
            data: {
              orgId, actorUserId, action: "POS_RETURN_RECORDED", entityType: "SalesOrder", entityId: orderId, context: reason,
              metadata: { salesReturnId: created.id, creditCents: created.creditCents, units: input.lines.reduce((n, l) => n + l.quantity, 0), damagedUnits: input.lines.reduce((n, l) => n + (l.condition === "DAMAGED" ? l.quantity : 0), 0) },
            },
          });
          await this.record(tx, orgId, actorUserId, orderId, input, parts.map((p) => ({ ...p, salesReturnId: created.id })), drawer);
        },
      })
      .catch(guard);
    return { recorded: true as const };
  }

  /** Reembolsa o que já voltou e ficou sem reembolso: um estorno cancelado ou uma devolução anterior ao Lote 7. */
  async refundReturned(orgId: string, actorUserId: string, orderId: string, input: PosRefundDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Escreva o motivo do reembolso.");
    const replay = async () => {
      const saved = await this.db.posRefund.findUnique({ where: { orgId_entryKey: { orgId, entryKey: `${input.entryKey}:0` } } });
      if (saved && saved.requestHash !== this.hash([orderId, input.expectedCents, reason])) throw new ConflictException("A chave deste reembolso já foi usada com outros dados.");
      return Boolean(saved);
    };
    if (await replay()) return { recorded: true as const };
    try {
      await this.db.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "SalesOrder" WHERE id = ${orderId} AND "orgId" = ${orgId} AND channel = 'POS' FOR UPDATE`;
        if (!locked) throw new NotFoundException("Venda do PDV não encontrada.");
        if (await tx.posRefund.findUnique({ where: { orgId_entryKey: { orgId, entryKey: `${input.entryKey}:0` } }, select: { id: true } })) return;
        const { payments, refunds, owed } = await this.standing(tx, orgId, orderId);
        const parts = allocateRefunds(payments, refunds, owed) as Array<Part & { salesReturnId: string }>;
        if (!parts.length) throw new ConflictException("Não há devolução sem reembolso nesta venda.");
        this.confirmed(parts, input.expectedCents);
        const cash = total(parts.filter((p) => p.method === "CASH"));
        await this.record(tx, orgId, actorUserId, orderId, input, parts, cash ? await this.takeFromDrawer(tx, orgId, actorUserId, input.sessionId, cash) : null);
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || !(await replay())) guard(error);
    }
    if (!(await replay())) throw new ConflictException("O reembolso não foi confirmado. Confira a venda antes de tentar novamente.");
    return { recorded: true as const };
  }

  /** Manual reconciliation of a non-cash refund: confirm (with an optional reference) or cancel. Idempotent. */
  async settle(orgId: string, actorUserId: string, refundId: string, outcome: "CONFIRMED" | "CANCELED", detail: string | null) {
    const current = await this.db.posRefund.findFirst({ where: { id: refundId, orgId } });
    if (!current) throw new NotFoundException("Reembolso não encontrado.");
    if (current.status !== "PENDING_CONFIRMATION") {
      if (current.status === outcome) return { status: current.status };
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
    return { status: outcome };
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
  constructor(private readonly service: PosRefundsService, private readonly reads: PosSalesService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Post("sales/:id/return-quote") @HttpCode(200) quote(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: ReturnQuoteDto) {
    return this.service.quote(org, this.actor(user), id, body);
  }
  @Post("sales/:id/return-refund") async returnAndRefund(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: PosReturnDto) {
    await this.service.returnAndRefund(org, this.actor(user), id, body);
    return this.reads.detail(org, posViewer(user), id);
  }
  @Post("sales/:id/refund-returned") async refundReturned(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: PosRefundDto) {
    await this.service.refundReturned(org, this.actor(user), id, body);
    return this.reads.detail(org, posViewer(user), id);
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
