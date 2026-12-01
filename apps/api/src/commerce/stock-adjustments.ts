import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";

const INT_MAX = 2147483647;

export class CountLineDto {
  @IsUUID() productId!: string;
  /** Saldo vendável que a pessoa viu ao contar (concorrência otimista). */
  @IsInt() @Min(0) @Max(INT_MAX) expectedSellable!: number;
  @IsInt() @Min(0) @Max(INT_MAX) countedSellable!: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) expectedDamaged?: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) countedDamaged?: number;
}

export class StockCountDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CountLineDto)
  lines!: CountLineDto[];
}

export class DamageDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsIn(["MARK_DAMAGED", "RESTORE", "WRITE_OFF"]) kind!: "MARK_DAMAGED" | "RESTORE" | "WRITE_OFF";
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
}

type Bucket = "SELLABLE" | "DAMAGED";
type Change = { productId: string; bucket: Bucket; previousQuantity: number; newQuantity: number };
type Locked = { id: string; sku: string; onHand: number; reservedQuantity: number; damagedQuantity: number };

const adjustmentInclude = {
  lines: {
    orderBy: [{ productId: "asc" }, { bucket: "asc" }],
    select: {
      productId: true,
      bucket: true,
      previousQuantity: true,
      newQuantity: true,
      product: { select: { sku: true, name: true, rawMaterialUnit: true } },
    },
  },
} satisfies Prisma.StockAdjustmentInclude;

/**
 * ECOM-04 — Ajustes de estoque sobre a autoridade existente (InventoryProduct + StockMovement).
 * - `onHand` continua sendo o saldo VENDÁVEL; `damagedQuantity` guarda avariados, fora de reservas e vendas.
 * - Nenhum ajuste deixa reservas sem cobertura (`onHand >= reservedQuantity`, também garantido por CHECK).
 * - Contagem usa concorrência otimista: se o saldo mudou desde a leitura, nada é gravado (409).
 * - Idempotente por `entryKey` com verificação de conteúdo; tudo ou nada por ajuste.
 */
@Injectable()
export class StockAdjustmentsService {
  constructor(private readonly db: PrismaService) {}

  async list(orgId: string) {
    return this.db.stockAdjustment.findMany({
      where: { orgId },
      include: adjustmentInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
  }

  private hash(kind: string, reason: string, payload: unknown) {
    return createHash("sha256").update(JSON.stringify([kind, reason, payload])).digest("hex");
  }

  private async replay(orgId: string, entryKey: string, requestHash: string) {
    const saved = await this.db.stockAdjustment.findUnique({
      where: { orgId_entryKey: { orgId, entryKey } },
      include: adjustmentInclude,
    });
    if (!saved) return null;
    if (saved.requestHash !== requestHash) {
      throw new ConflictException("A chave deste ajuste já foi usada com outros dados. Confira o histórico antes de tentar novamente.");
    }
    return saved;
  }

  /** After acquiring the product locks, an identical request may already have committed: reuse it. */
  private async committedWhileWaiting(tx: Prisma.TransactionClient, orgId: string, entryKey: string, requestHash: string) {
    const saved = await tx.stockAdjustment.findUnique({ where: { orgId_entryKey: { orgId, entryKey } } });
    if (!saved) return null;
    if (saved.requestHash !== requestHash) {
      throw new ConflictException("A chave deste ajuste já foi usada com outros dados. Confira o histórico antes de tentar novamente.");
    }
    return saved;
  }

  private async lockProducts(tx: Prisma.TransactionClient, orgId: string, ids: string[]) {
    const sorted = [...new Set(ids)].sort();
    const rows = await tx.$queryRaw<Locked[]>`
      SELECT id, sku, "onHand", "reservedQuantity", "damagedQuantity" FROM "InventoryProduct"
      WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(sorted)})
        AND kind IN ('SIMPLE', 'VARIANT', 'RAW_MATERIAL')
      ORDER BY id
      FOR UPDATE
    `;
    if (rows.length !== sorted.length) throw new NotFoundException("Produto não encontrado nesta empresa ou sem saldo próprio.");
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Persists the adjustment, its lines and one movement per bucket change, then sets the balances. */
  private async persist(
    tx: Prisma.TransactionClient,
    orgId: string,
    actorUserId: string,
    entryKey: string,
    kind: "COUNT" | "MARK_DAMAGED" | "RESTORE" | "WRITE_OFF",
    reason: string,
    requestHash: string,
    changes: Change[],
  ) {
    const adjustment = await tx.stockAdjustment.create({ data: { orgId, entryKey, kind, reason, requestHash, actorUserId } });
    for (const change of changes) {
      await tx.stockAdjustmentLine.create({ data: { orgId, adjustmentId: adjustment.id, ...change } });
      const delta = change.newQuantity - change.previousQuantity;
      await tx.inventoryProduct.update({
        where: { id_orgId: { id: change.productId, orgId } },
        data: change.bucket === "SELLABLE" ? { onHand: change.newQuantity } : { damagedQuantity: change.newQuantity },
      });
      await tx.stockMovement.create({
        data: {
          orgId,
          productId: change.productId,
          stockAdjustmentId: adjustment.id,
          bucket: change.bucket,
          direction: delta > 0 ? "IN" : "OUT",
          quantity: Math.abs(delta),
          actorUserId,
          entryKey: randomUUID(),
          reason: `${kindLabel[kind]} · ${reason}`.slice(0, 500),
        },
      });
    }
    return adjustment;
  }

  private assertReservationsCovered(product: Locked, newOnHand: number) {
    if (newOnHand < product.reservedQuantity) {
      throw new ConflictException(
        `O ajuste deixaria ${product.reservedQuantity - newOnHand} unidade(s) reservada(s) de ${product.sku} sem cobertura. ` +
          "Libere ou consuma as reservas antes. Nada foi gravado.",
      );
    }
  }

  async count(orgId: string, actorUserId: string, input: StockCountDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo da contagem.");
    const ids = input.lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Informe cada produto uma única vez.");
    for (const l of input.lines) {
      if ((l.expectedDamaged === undefined) !== (l.countedDamaged === undefined)) {
        throw new BadRequestException("Para contar avariados informe o saldo esperado e o contado.");
      }
    }
    const requestHash = this.hash(
      "COUNT",
      reason,
      [...input.lines]
        .sort((a, b) => (a.productId < b.productId ? -1 : 1))
        .map((l) => [l.productId, l.expectedSellable, l.countedSellable, l.expectedDamaged ?? null, l.countedDamaged ?? null]),
    );
    const existing = await this.replay(orgId, input.entryKey, requestHash);
    if (existing) return existing;
    try {
      const created = await this.db.$transaction(async (tx) => {
        const products = await this.lockProducts(tx, orgId, ids);
        const committed = await this.committedWhileWaiting(tx, orgId, input.entryKey, requestHash);
        if (committed) return committed;
        const changes: Change[] = [];
        for (const line of input.lines) {
          const product = products.get(line.productId)!;
          if (product.onHand !== line.expectedSellable) {
            throw new ConflictException(
              `O saldo vendável de ${product.sku} mudou desde a contagem (agora ${product.onHand}). Recarregue e conte novamente. Nada foi gravado.`,
            );
          }
          if (line.expectedDamaged !== undefined && product.damagedQuantity !== line.expectedDamaged) {
            throw new ConflictException(
              `O saldo avariado de ${product.sku} mudou desde a contagem (agora ${product.damagedQuantity}). Nada foi gravado.`,
            );
          }
          this.assertReservationsCovered(product, line.countedSellable);
          if (line.countedSellable !== product.onHand) {
            changes.push({ productId: product.id, bucket: "SELLABLE", previousQuantity: product.onHand, newQuantity: line.countedSellable });
          }
          if (line.countedDamaged !== undefined && line.countedDamaged !== product.damagedQuantity) {
            changes.push({ productId: product.id, bucket: "DAMAGED", previousQuantity: product.damagedQuantity, newQuantity: line.countedDamaged });
          }
        }
        return this.persist(tx, orgId, actorUserId, input.entryKey, "COUNT", reason, requestHash, changes);
      });
      return this.db.stockAdjustment.findUniqueOrThrow({ where: { id: created.id }, include: adjustmentInclude });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await this.replay(orgId, input.entryKey, requestHash);
        if (saved) return saved;
      }
      throw error;
    }
  }

  async damage(orgId: string, actorUserId: string, input: DamageDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo.");
    const requestHash = this.hash(input.kind, reason, [input.productId, input.quantity]);
    const existing = await this.replay(orgId, input.entryKey, requestHash);
    if (existing) return existing;
    try {
      const created = await this.db.$transaction(async (tx) => {
        const product = (await this.lockProducts(tx, orgId, [input.productId])).get(input.productId)!;
        const committed = await this.committedWhileWaiting(tx, orgId, input.entryKey, requestHash);
        if (committed) return committed;
        const q = input.quantity;
        const changes: Change[] = [];
        if (input.kind === "MARK_DAMAGED") {
          if (product.onHand - product.reservedQuantity < q) {
            throw new ConflictException(
              `Só ${Math.max(0, product.onHand - product.reservedQuantity)} unidade(s) livres de ${product.sku}; unidades reservadas não podem ser marcadas como avariadas.`,
            );
          }
          if (product.damagedQuantity > INT_MAX - q) throw new ConflictException("Limite de estoque excedido.");
          changes.push(
            { productId: product.id, bucket: "SELLABLE", previousQuantity: product.onHand, newQuantity: product.onHand - q },
            { productId: product.id, bucket: "DAMAGED", previousQuantity: product.damagedQuantity, newQuantity: product.damagedQuantity + q },
          );
        } else {
          if (product.damagedQuantity < q) {
            throw new ConflictException(`Só há ${product.damagedQuantity} unidade(s) avariada(s) de ${product.sku}.`);
          }
          changes.push({ productId: product.id, bucket: "DAMAGED", previousQuantity: product.damagedQuantity, newQuantity: product.damagedQuantity - q });
          if (input.kind === "RESTORE") {
            if (product.onHand > INT_MAX - q) throw new ConflictException("Limite de estoque excedido.");
            changes.push({ productId: product.id, bucket: "SELLABLE", previousQuantity: product.onHand, newQuantity: product.onHand + q });
          }
        }
        return this.persist(tx, orgId, actorUserId, input.entryKey, input.kind, reason, requestHash, changes);
      });
      return this.db.stockAdjustment.findUniqueOrThrow({ where: { id: created.id }, include: adjustmentInclude });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await this.replay(orgId, input.entryKey, requestHash);
        if (saved) return saved;
      }
      throw error;
    }
  }
}

const kindLabel = {
  COUNT: "Contagem de estoque",
  MARK_DAMAGED: "Marcado como avariado",
  RESTORE: "Avariado recuperado",
  WRITE_OFF: "Baixa de avariado",
} as const;

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class StockAdjustmentsController {
  constructor(private readonly service: StockAdjustmentsService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get("stock-adjustments") list(@Org() org: string) {
    return this.service.list(org);
  }
  @Post("stock-counts") count(@Org() org: string, @User() user: any, @Body() body: StockCountDto) {
    return this.service.count(org, this.actor(user), body);
  }
  @Post("stock-damage") damage(@Org() org: string, @User() user: any, @Body() body: DamageDto) {
    return this.service.damage(org, this.actor(user), body);
  }
}
