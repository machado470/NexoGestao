import { createHash } from "node:crypto";
import {
  BadRequestException, Body, ConflictException, Controller, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post,
  UnauthorizedException, UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { Org } from "../auth/decorators/org.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { User } from "../auth/decorators/user.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { writeAudit } from "../common/commercial/authorship";
import { CLOSING_WRITES_OFF, closingWritesEnabled } from "../common/commercial/closing-writes";
import { orderMoney, readOrdersFacts } from "../common/finance/order-money";
import { ReconcileChargeDto } from "../finance/dto/order-closing.dto";
import { FinanceService } from "../finance/finance.service";
import { lockSalesOrder } from "../finance/order-charges";
import { PrismaService } from "../prisma/prisma.service";
import { cancelInTx, checkReason } from "./order-cancel";
import { returnCredits } from "./order-credits";
import { SalesOrdersService } from "./sales-orders";

const INT_MAX = 2147483647;
export class ClosingLineDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
}
export class ClosingPreviewDto {
  @IsIn(["CANCEL", "RETURN"]) action!: "CANCEL" | "RETURN";
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ClosingLineDto) lines!: ClosingLineDto[];
}
export class CancelItemsDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ClosingLineDto) lines!: ClosingLineDto[];
  /** A cobrança só muda com a escolha de quem cancela. Sem ajuste, ela fica suspensa enquanto passar do correto. */
  @IsBoolean() adjustCharge!: boolean;
  /** O valor correto da cobrança que a tela mostrou. Se mudou, nada é registrado. */
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) expectedChargeCents?: number;
}
export class SalesOrderCustomerDto {
  @IsUUID() customerId!: string;
  @IsInt() @Min(0) @Max(INT_MAX) expectedVersion!: number;
}

/** Comercial · Lote A — o que encerra um pedido: cancelar o que não foi enviado e identificar o cliente para cobrar. */
@Injectable()
export class OrderClosingService {
  constructor(private readonly db: PrismaService, private readonly orders: SalesOrdersService, private readonly finance: FinanceService) {}

  /** Como o pedido e a cobrança ficam depois de cancelar ou devolver. Só leitura, com a mesma conta do registro. */
  async preview(orgId: string, id: string, input: ClosingPreviewDto) {
    const [order, facts] = await Promise.all([
      this.db.salesOrder.findFirst({
        where: { id, orgId },
        select: {
          status: true, subtotalCents: true, discountCents: true,
          lines: { select: { id: true, sku: true, quantity: true, shippedQuantity: true, returnedQuantity: true, canceledQuantity: true, pendingQuantity: true, unitPriceCents: true } },
        },
      }),
      readOrdersFacts(this.db, orgId, [id]).then((found) => found.get(id)),
    ]);
    if (!order || !facts) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    const byId = new Map(order.lines.map((line) => [line.id, line]));
    const lines = input.lines;
    if (new Set(lines.map((line) => line.orderLineId)).size !== lines.length || lines.some((line) => !byId.has(line.orderLineId))) {
      throw new BadRequestException("Informe cada item deste pedido uma única vez.");
    }
    const canceling = input.action === "CANCEL";
    for (const { orderLineId, quantity } of lines) {
      const line = byId.get(orderLineId)!;
      const limit = canceling ? (order.status === "OPEN" ? line.pendingQuantity : 0) : line.shippedQuantity - line.returnedQuantity;
      if (quantity > limit) throw new ConflictException(`${line.sku}: no máximo ${limit} un. O pedido pode ter mudado; atualize a tela.`);
    }
    const valueCents = returnCredits(order, order.lines, facts.returnedCents + facts.canceledItemsCents, lines).reduce((sum, cents) => sum + cents, 0);
    const left = order.lines.reduce((sum, line) => sum + line.pendingQuantity, 0) - lines.reduce((sum, line) => sum + line.quantity, 0);
    const status = canceling && left === 0 ? (order.lines.some((line) => line.shippedQuantity > 0) ? "FULFILLED" as const : "CANCELED" as const) : order.status;
    const after = orderMoney({
      ...facts, status,
      ...(canceling ? { canceledItemsCents: facts.canceledItemsCents + valueCents } : { returnedCents: facts.returnedCents + valueCents }),
    });
    return { valueCents, status, before: orderMoney(facts), after };
  }

  /** Cancela itens ainda não enviados, inclusive o restante de um pedido enviado em parte. */
  async cancelItems(orgId: string, actorUserId: string, id: string, input: CancelItemsDto) {
    if (!closingWritesEnabled()) throw new ConflictException(CLOSING_WRITES_OFF);
    const reason = checkReason(input.reason, "Informe o motivo do cancelamento.");
    const requestHash = createHash("sha256")
      .update(JSON.stringify([id, reason, input.adjustCharge, [...input.lines].map((l) => [l.orderLineId, l.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]))
      .digest("hex");
    const announce = await this.db.$transaction(async (tx) => {
      const status = await lockSalesOrder(tx, orgId, id);
      if (!status) throw new NotFoundException("Pedido não encontrado nesta empresa.");
      const saved = await tx.salesOrderCancellation.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (saved) {
        if (saved.requestHash !== requestHash) throw new ConflictException("A chave deste cancelamento já foi usada com outros dados. Confira o pedido antes de tentar novamente.");
        return null;
      }
      return cancelInTx(tx, this.finance, {
        orgId, actorUserId, orderId: id, status, reason, lines: input.lines, adjustCharge: input.adjustCharge, expectedChargeCents: input.expectedChargeCents,
        record: { entryKey: input.entryKey, requestHash },
      });
    });
    await announce?.();
    return this.orders.get(orgId, id);
  }

  /** O ajuste do Financeiro, aberto a partir do pedido: quem tem Vendas resolve a suspensão sem depender de outro módulo. */
  async adjustCharge(orgId: string, actorUserId: string, id: string, chargeId: string, expectedChargeCents: number) {
    if (!await this.db.charge.findFirst({ where: { id: chargeId, orgId, salesOrderId: id }, select: { id: true } })) throw new NotFoundException("Cobrança não encontrada neste pedido.");
    await this.finance.reconcileCharge({ orgId, id: chargeId, actorUserId, expectedChargeCents });
    return this.orders.get(orgId, id);
  }

  /** Identifica, uma única vez, o cliente de um pedido registrado sem ele, para que possa ser cobrado. */
  async setCustomer(orgId: string, actorUserId: string, id: string, input: SalesOrderCustomerDto) {
    if (!closingWritesEnabled()) throw new ConflictException(CLOSING_WRITES_OFF);
    await this.db.$transaction(async (tx) => {
      const status = await lockSalesOrder(tx, orgId, id);
      const order = status && await tx.salesOrder.findFirst({
        where: { id, orgId, channel: { not: "POS" } },
        select: { customerId: true, version: true, charges: { where: { status: { not: "CANCELED" } }, select: { id: true } } },
      });
      if (!order) throw new NotFoundException("Pedido não encontrado nesta empresa.");
      if (order.customerId === input.customerId) return;
      if (order.customerId) throw new ConflictException("Este pedido já tem cliente. Para vender a outro cliente, registre um novo pedido.");
      if (status === "CANCELED") throw new ConflictException("Pedido cancelado não pode ser alterado.");
      if (order.charges.length) throw new ConflictException("Este pedido já tem cobrança. O cliente não pode mais ser informado.");
      if (order.version !== input.expectedVersion) throw new ConflictException("O pedido foi alterado por outra pessoa. Atualize a tela antes de informar o cliente.");
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, orgId }, select: { id: true, name: true } });
      if (!customer) throw new NotFoundException("Cliente não encontrado nesta empresa.");
      await tx.salesOrder.update({ where: { id_orgId: { id, orgId } }, data: { customerId: customer.id, version: order.version + 1 } });
      await writeAudit(tx, {
        orgId, actorUserId, action: "SALES_ORDER_CUSTOMER_SET", entityType: "SalesOrder", entityId: id, context: "Cliente informado no pedido",
        metadata: { before: { customerId: null }, after: { customerId: customer.id, customerName: customer.name } },
      });
    });
    return this.orders.get(orgId, id);
  }
}

@Controller("commerce/sales-orders")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class OrderClosingController {
  constructor(private readonly service: OrderClosingService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Post(":id/closing-preview") preview(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Body() body: ClosingPreviewDto) {
    return this.service.preview(org, id, body);
  }
  @Post(":id/cancellations") cancelItems(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: CancelItemsDto) {
    return this.service.cancelItems(org, this.actor(user), id, body);
  }
  @Post(":id/charges/:chargeId/reconcile") adjustCharge(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Param("chargeId", ParseUUIDPipe) chargeId: string, @Body() body: ReconcileChargeDto) {
    return this.service.adjustCharge(org, this.actor(user), id, chargeId, body.expectedChargeCents);
  }
  @Patch(":id/customer") setCustomer(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: SalesOrderCustomerDto) {
    return this.service.setCustomer(org, this.actor(user), id, body);
  }
}
