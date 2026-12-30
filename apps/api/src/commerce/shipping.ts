import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Query,
  UnauthorizedException, UseGuards,
} from "@nestjs/common";
import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from "class-validator";
import { Prisma } from "@prisma/client";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { Org } from "../auth/decorators/org.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { User } from "../auth/decorators/user.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { shiftCivilDay } from "../common/equivalent-periods";
import { PrismaService } from "../prisma/prisma.service";
import { packageEstimate } from "./product-physical";
import { existingPage, pagesOf } from "./purchases";
import { orderIdentifier, pendingOrders, pendingOrdersMatching, pickingLines, pickingSelect } from "./sales-orders";

const PAGE_SIZE = 30;
const DAY = 86_400_000;
/** Conferências guardadas no aparelho que a tela pode pedir de uma vez. */
export const CHECKING_LIMIT = 50;
const SITUATIONS = ["NEW", "PARTIAL", "CHECKING"] as const;
const CHARGES = ["NONE", "PENDING", "OVERDUE", "PAID"] as const;

class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @IsString() @MaxLength(120) q?: string;
}
export class ShippingQueueDto extends PageDto {
  @IsOptional() @IsIn(SITUATIONS) situation?: (typeof SITUATIONS)[number];
  /** Pedidos com pelo menos tantos dias de espera, no calendário da empresa. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) waitDays?: number;
  @IsOptional() @IsIn(CHARGES) charge?: (typeof CHARGES)[number];
  /** Pedidos com conferência guardada no aparelho de quem consulta. Só identificadores, sempre dentro da empresa. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.split(",").filter(Boolean) : value))
  @IsArray() @ArrayMaxSize(CHECKING_LIMIT) @IsUUID(undefined, { each: true })
  checking?: string[];
}
export class BenchQueryDto {
  /** Chave de um envio cuja resposta a tela não recebeu: a leitura do pedido diz se ele foi registrado. */
  @IsOptional() @IsString() @MinLength(8) @MaxLength(100) attempt?: string;
}
export class ShipmentsQueryDto extends PageDto {
  @IsOptional() @IsIn(["with", "without"]) tracking?: "with" | "without";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) days?: number;
}
/** Os valores que a pessoa viu acompanham os novos: duas correções simultâneas não se sobrescrevem em silêncio. */
export class ShipmentTrackingDto {
  @IsString() @MaxLength(80) carrier!: string;
  @IsString() @MaxLength(100) trackingCode!: string;
  @ValidateIf((_, value) => value !== null) @IsString() @MaxLength(80) expectedCarrier!: string | null;
  @ValidateIf((_, value) => value !== null) @IsString() @MaxLength(100) expectedTrackingCode!: string | null;
}

const activeCharge = {
  where: { status: { not: "CANCELED" as const } },
  orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  take: 1,
  select: { status: true },
};
const WITHOUT_TRACKING: Prisma.ShipmentWhereInput = { OR: [{ trackingCode: null }, { trackingCode: "" }] };

/**
 * Comercial · Lote 5 — Separação e envio. Só leituras e a correção de transportadora e rastreio: o envio continua em
 * `POST /commerce/sales-orders/:id/shipments`, o único caminho que baixa estoque.
 */
@Injectable()
export class ShippingService {
  constructor(private readonly db: PrismaService) {}

  /** Fila compacta: filtros, contagens e páginas valem para todos os pedidos a enviar, do mais antigo ao mais novo. */
  async queue(orgId: string, query: ShippingQueueDto, now = new Date()) {
    const term = query.q?.trim() ?? "";
    const checking = [...new Set(query.checking ?? [])];
    if (query.situation === "CHECKING" && !checking.length) throw new BadRequestException("Informe os pedidos em conferência.");
    const and: Prisma.SalesOrderWhereInput[] = [pendingOrders(this.db, orgId)];
    if (term) {
      const identifier = orderIdentifier(term);
      and.push({ OR: [...pendingOrdersMatching(this.db, orgId, term), ...(identifier ? [{ id: { startsWith: identifier } }] : [])] });
    }
    if (query.waitDays) {
      const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
      if (!org) throw new NotFoundException("Empresa não encontrada");
      // Espera de N dias: registrado até o fim do dia civil de N dias atrás, no fuso da empresa.
      and.push({ createdAt: { lt: shiftCivilDay(now, org.timezone, 1 - query.waitDays) } });
    }
    if (query.charge === "NONE") and.push({ charges: { none: { orgId, status: { not: "CANCELED" } } } });
    else if (query.charge) and.push({ charges: { some: { orgId, status: query.charge } } });
    const base: Prisma.SalesOrderWhereInput = { AND: and };
    const partial: Prisma.SalesOrderWhereInput = { lines: { some: { orgId, shippedQuantity: { gt: 0 } } } };
    const situations: Record<(typeof SITUATIONS)[number], Prisma.SalesOrderWhereInput> = {
      NEW: { NOT: partial }, PARTIAL: partial, CHECKING: { id: { in: checking } },
    };
    const where: Prisma.SalesOrderWhereInput = query.situation ? { AND: [base, situations[query.situation]] } : base;
    const [all, partially, inChecking, units] = await Promise.all([
      this.db.salesOrder.count({ where: base }),
      this.db.salesOrder.count({ where: { AND: [base, partial] } }),
      checking.length ? this.db.salesOrder.count({ where: { AND: [base, situations.CHECKING] } }) : 0,
      this.db.salesOrderLine.aggregate({ where: { orgId, salesOrder: where }, _sum: { quantity: true, shippedQuantity: true } }),
    ]);
    const totals = { ALL: all, NEW: all - partially, PARTIAL: partially, CHECKING: inChecking };
    const total = totals[query.situation ?? "ALL"];
    const pages = pagesOf(total, PAGE_SIZE);
    return existingPage(query.page, async (page) => {
      const rows = page > pages ? [] : await this.db.salesOrder.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true, createdAt: true, notes: true,
          customer: { select: { id: true, name: true } },
          lines: { select: { quantity: true, shippedQuantity: true } },
          charges: activeCharge,
        },
      });
      return {
        items: rows.map(({ lines, charges, notes, ...order }) => ({
          ...order,
          hasNotes: Boolean(notes?.trim()),
          charge: charges[0]?.status ?? null,
          lineCount: lines.length,
          quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
          shippedQuantity: lines.reduce((sum, line) => sum + line.shippedQuantity, 0),
        })),
        totals,
        pendingUnits: (units._sum.quantity ?? 0) - (units._sum.shippedQuantity ?? 0),
        total, page, pages,
      };
    });
  }

  /** Bancada: um pedido pelo identificador. `order` é nulo quando não há o que separar; `status` diz por quê. */
  async order(orgId: string, id: string, attempt?: string) {
    // Antes do pedido: se o envio for registrado entre as duas leituras, a tela vê o pedido novo e pergunta de novo.
    const found = attempt
      ? await this.db.shipment.findFirst({ where: { orgId, salesOrderId: id, entryKey: attempt }, select: { id: true, lines: { select: { quantity: true } } } })
      : null;
    const row = await this.db.salesOrder.findFirst({
      where: { id, orgId },
      select: { ...pickingSelect, notes: true, customer: { select: { id: true, name: true, address: true } }, charges: activeCharge },
    });
    if (!row) throw new NotFoundException("Pedido não encontrado nesta empresa.");
    const registered = found && {
      shipmentId: found.id,
      units: found.lines.reduce((sum, line) => sum + line.quantity, 0),
      toCharge: row.status === "FULFILLED" && Boolean(row.customer) && !row.charges.length,
    };
    const pending = row.status === "OPEN" && row.lines.some((line) => line.shippedQuantity < line.quantity);
    if (!pending) return { id: row.id, status: row.status, order: null, registered };
    const lines = pickingLines(row.lines);
    return {
      id: row.id,
      status: row.status,
      registered,
      order: {
        id: row.id, createdAt: row.createdAt, notes: row.notes, customer: row.customer, charge: row.charges[0]?.status ?? null,
        lines: lines.map(({ weightGrams: _w, lengthMm: _l, widthMm: _wd, heightMm: _h, components, ...line }) => ({
          ...line,
          components: components.map(({ weightGrams: _cw, lengthMm: _cl, widthMm: _cwd, heightMm: _ch, ...component }) => component),
        })),
        packageEstimate: packageEstimate(lines),
        sharedBarcodes: await this.sharedBarcodes(orgId, lines),
      },
    };
  }

  /**
   * Códigos de barras deste pedido que mais de um produto da empresa usa (o cadastro não impede). A bancada pede para
   * identificar o produto, inclusive quando o outro nem está no pedido.
   */
  private async sharedBarcodes(orgId: string, lines: ReturnType<typeof pickingLines>) {
    const codes = new Set(
      lines.filter((line) => line.pending > 0)
        .flatMap((line) => [line.barcode, ...line.components.map((component) => component.barcode)])
        .map((code) => code?.trim().toUpperCase())
        .filter((code): code is string => Boolean(code)),
    );
    if (!codes.size) return [];
    const products = await this.db.inventoryProduct.findMany({
      where: { orgId, barcode: { in: [...codes], mode: "insensitive" } },
      orderBy: { sku: "asc" },
      select: { id: true, sku: true, name: true, barcode: true },
    });
    const groups = new Map<string, Array<{ productId: string; sku: string; name: string }>>();
    for (const { id, sku, name, barcode } of products) {
      const code = barcode!.trim().toUpperCase();
      groups.set(code, [...(groups.get(code) ?? []), { productId: id, sku, name }]);
    }
    return [...groups].filter(([, group]) => group.length > 1).map(([barcode, group]) => ({ barcode, products: group }));
  }

  /** Vendas do PDV são entregues no balcão e não entram no histórico de envios. */
  private readonly shipped = (orgId: string): Prisma.ShipmentWhereInput => ({ orgId, salesOrder: { orgId, channel: { not: "POS" } } });

  async shipments(orgId: string, query: ShipmentsQueryDto, now = new Date()) {
    const term = query.q?.trim() ?? "";
    const and: Prisma.ShipmentWhereInput[] = [this.shipped(orgId)];
    if (query.days) and.push({ shippedAt: { gte: new Date(now.getTime() - query.days * DAY) } });
    if (term) {
      const contains = { contains: term, mode: "insensitive" as const };
      const identifier = orderIdentifier(term);
      and.push({
        OR: [
          { trackingCode: contains }, { carrier: contains }, { salesOrder: { customer: { name: contains } } },
          { lines: { some: { orgId, orderLine: { OR: [{ sku: contains }, { name: contains }, { product: { barcode: contains } }] } } } },
          ...(identifier ? [{ salesOrderId: { startsWith: identifier } }] : []),
        ],
      });
    }
    const base: Prisma.ShipmentWhereInput = { AND: and };
    const [all, without] = await Promise.all([
      this.db.shipment.count({ where: base }),
      this.db.shipment.count({ where: { AND: [base, WITHOUT_TRACKING] } }),
    ]);
    const totals = { ALL: all, WITH: all - without, WITHOUT: without };
    const where: Prisma.ShipmentWhereInput = !query.tracking ? base : { AND: [base, query.tracking === "without" ? WITHOUT_TRACKING : { NOT: WITHOUT_TRACKING }] };
    const total = query.tracking === "without" ? without : query.tracking === "with" ? totals.WITH : all;
    const pages = pagesOf(total, PAGE_SIZE);
    return existingPage(query.page, async (page) => {
      const rows = page > pages ? [] : await this.db.shipment.findMany({
        where,
        orderBy: [{ shippedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true, shippedAt: true, carrier: true, trackingCode: true, actorUserId: true,
          lines: { select: { quantity: true } },
          salesOrder: { select: { id: true, customer: { select: { id: true, name: true } }, lines: { select: { quantity: true } } } },
        },
      });
      const names = await this.authors(orgId, rows.map((row) => row.actorUserId));
      return {
        items: rows.map(({ actorUserId, lines, salesOrder: { lines: ordered, ...order }, carrier, trackingCode, ...row }) => {
          const units = lines.reduce((sum, line) => sum + line.quantity, 0);
          return {
            ...row, carrier: carrier || null, trackingCode: trackingCode || null, author: names.get(actorUserId) ?? null, order,
            units, partial: units < ordered.reduce((sum, line) => sum + line.quantity, 0),
          };
        }),
        totals, total, page, pages,
      };
    });
  }

  async shipment(orgId: string, id: string) {
    const row = await this.db.shipment.findFirst({
      where: { AND: [{ id }, this.shipped(orgId)] },
      select: {
        id: true, shippedAt: true, carrier: true, trackingCode: true, notes: true, actorUserId: true,
        lines: { orderBy: { orderLine: { sku: "asc" } }, select: { id: true, quantity: true, orderLine: { select: { sku: true, name: true, productId: true } } } },
        salesOrder: {
          select: {
            id: true, status: true, customer: { select: { id: true, name: true } }, charges: activeCharge,
            lines: { select: { quantity: true, shippedQuantity: true } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException("Envio não encontrado nesta empresa.");
    const changes = await this.db.auditEvent.findMany({
      where: { orgId, action: "SHIPMENT_TRACKING_UPDATED", entityType: "Shipment", entityId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, createdAt: true, actorUserId: true, metadata: true },
    });
    const names = await this.authors(orgId, [row.actorUserId, ...changes.map((change) => change.actorUserId)]);
    const { actorUserId, lines, salesOrder: { lines: ordered, charges, ...order }, carrier, trackingCode, ...shipment } = row;
    return {
      ...shipment,
      carrier: carrier || null,
      trackingCode: trackingCode || null,
      author: names.get(actorUserId) ?? null,
      lines: lines.map(({ orderLine, ...line }) => ({ ...line, ...orderLine })),
      order: { ...order, charge: charges[0]?.status ?? null, pendingUnits: ordered.reduce((sum, line) => sum + line.quantity - line.shippedQuantity, 0) },
      changes: changes.map((change) => ({
        id: change.id, createdAt: change.createdAt, author: names.get(change.actorUserId ?? "") ?? null,
        before: (change.metadata as any)?.before ?? null,
      })),
    };
  }

  /**
   * Corrige só transportadora e rastreio. Itens, quantidades, estoque, reservas, cobrança e a chave de idempotência do
   * envio ficam como estão. Repetir a mesma correção não registra outra vez na Auditoria.
   */
  async updateTracking(orgId: string, actorUserId: string, id: string, input: ShipmentTrackingDto) {
    const clean = (value: string | null) => value?.trim() || null;
    const after = { carrier: clean(input.carrier), trackingCode: clean(input.trackingCode) };
    await this.db.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<Array<{ carrier: string | null; trackingCode: string | null; salesOrderId: string }>>`
        SELECT s.carrier, s."trackingCode", s."salesOrderId" FROM "Shipment" s
        JOIN "SalesOrder" o ON o.id = s."salesOrderId" AND o."orgId" = s."orgId"
        WHERE s.id = ${id} AND s."orgId" = ${orgId} AND o.channel <> 'POS'
        FOR UPDATE OF s
      `;
      if (!current) throw new NotFoundException("Envio não encontrado nesta empresa.");
      const before = { carrier: clean(current.carrier), trackingCode: clean(current.trackingCode) };
      if (before.carrier === after.carrier && before.trackingCode === after.trackingCode) return;
      if (before.carrier !== clean(input.expectedCarrier) || before.trackingCode !== clean(input.expectedTrackingCode)) {
        throw new ConflictException("O rastreio foi alterado por outra pessoa. Confira o valor atual antes de corrigir.");
      }
      await tx.shipment.update({ where: { id_orgId: { id, orgId } }, data: after });
      // A Auditoria mostra e filtra o autor pela pessoa da empresa, não pelo usuário.
      const person = await tx.person.findFirst({ where: { orgId, userId: actorUserId }, select: { id: true } });
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, personId: person?.id ?? null, actorPersonId: person?.id ?? null, action: "SHIPMENT_TRACKING_UPDATED", entityType: "Shipment", entityId: id,
          context: "Transportadora e rastreio corrigidos", metadata: { salesOrderId: current.salesOrderId, before, after },
        },
      });
    });
    return this.shipment(orgId, id);
  }

  /** O nome vem do cadastro da própria empresa: um identificador de outra empresa nunca vira nome. */
  private async authors(orgId: string, userIds: Array<string | null>) {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map<string, string>();
    const people = await this.db.person.findMany({ where: { orgId, userId: { in: ids } }, select: { userId: true, name: true } });
    return new Map(people.map((person) => [person.userId!, person.name]));
  }
}

@Controller("commerce/shipping")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class ShippingController {
  constructor(private readonly service: ShippingService) {}
  @Get("queue") queue(@Org() org: string, @Query() query: ShippingQueueDto) {
    return this.service.queue(org, query);
  }
  @Get("orders/:id") order(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Query() query: BenchQueryDto) {
    return this.service.order(org, id, query.attempt);
  }
  @Get("shipments") shipments(@Org() org: string, @Query() query: ShipmentsQueryDto) {
    return this.service.shipments(org, query);
  }
  @Get("shipments/:id") shipment(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.shipment(org, id);
  }
  @Patch("shipments/:id") updateTracking(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: ShipmentTrackingDto) {
    const actor = user?.userId ?? user?.sub;
    if (!actor) throw new UnauthorizedException();
    return this.service.updateTracking(org, String(actor), id, body);
  }
}
