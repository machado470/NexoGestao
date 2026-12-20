import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { sumKitCost, type KitComponentCost } from "./kit-cost";

type Db = PrismaService | Prisma.TransactionClient;
export type Part = { componentId: string; quantity: number };

/** Latest (current) composition revision of each kit. */
export async function latestKitRevisions(db: Db, orgId: string, kitIds: string[]) {
  const map = new Map<string, { id: string; version: number }>();
  if (!kitIds.length) return map;
  const rows = await db.$queryRaw<Array<{ kitId: string; id: string; version: number }>>`
    SELECT DISTINCT ON ("kitId") "kitId", id, version FROM "KitCompositionRevision"
    WHERE "orgId" = ${orgId} AND "kitId" IN (${Prisma.join(kitIds)})
    ORDER BY "kitId", version DESC`;
  for (const r of rows) map.set(r.kitId, { id: r.id, version: r.version });
  return map;
}

/**
 * Components of the composition recorded on sale lines (ECOM-03). A kit line uses its kitRevisionId; a kit line
 * without revision (only possible for kits written directly in the database) falls back to the current composition.
 * Non-kit lines return their own product. Used by shipping, returns, picking, edits and analyses.
 */
export async function lineParts(
  db: Db,
  orgId: string,
  lines: Array<{ productId: string; kind: string; kitRevisionId: string | null }>,
) {
  const revisionIds = [...new Set(lines.filter((l) => l.kind === "KIT" && l.kitRevisionId).map((l) => l.kitRevisionId!))];
  const fallbackKits = [...new Set(lines.filter((l) => l.kind === "KIT" && !l.kitRevisionId).map((l) => l.productId))];
  const [revisionRows, currentRows] = await Promise.all([
    revisionIds.length
      ? db.kitCompositionRevisionComponent.findMany({ where: { orgId, revisionId: { in: revisionIds } }, orderBy: { componentId: "asc" } })
      : Promise.resolve([]),
    fallbackKits.length
      ? db.inventoryKitComponent.findMany({ where: { orgId, kitId: { in: fallbackKits } }, orderBy: { componentId: "asc" } })
      : Promise.resolve([]),
  ]);
  const byRevision = new Map<string, Part[]>();
  for (const r of revisionRows) byRevision.set(r.revisionId, [...(byRevision.get(r.revisionId) ?? []), { componentId: r.componentId, quantity: r.quantity }]);
  const byKit = new Map<string, Part[]>();
  for (const r of currentRows) byKit.set(r.kitId, [...(byKit.get(r.kitId) ?? []), { componentId: r.componentId, quantity: r.quantity }]);
  return (line: { productId: string; kind: string; kitRevisionId: string | null }, quantity: number): Array<[string, number]> => {
    if (line.kind !== "KIT") return [[line.productId, quantity]];
    const parts = (line.kitRevisionId ? byRevision.get(line.kitRevisionId) : byKit.get(line.productId)) ?? [];
    return parts.map((p) => [p.componentId, p.quantity * quantity]);
  };
}

/**
 * Locks the kits of an operation (FOR SHARE, stable order) and checks that their current revision is still the one
 * used to compute the demand; a concurrent composition change (which takes FOR UPDATE) makes the operation retry.
 */
export async function lockKitRevisions(tx: Prisma.TransactionClient, orgId: string, expected: Map<string, string>) {
  const kitIds = [...expected.keys()].sort();
  if (!kitIds.length) return;
  await tx.$queryRaw`SELECT id FROM "InventoryProduct" WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(kitIds)}) ORDER BY id FOR SHARE`;
  const latest = await latestKitRevisions(tx, orgId, kitIds);
  for (const kitId of kitIds) {
    if (latest.get(kitId)?.id !== expected.get(kitId)) {
      throw new ConflictException("A composição de um kit mudou durante a operação. Revise e tente novamente. Nada foi gravado.");
    }
  }
}

export class KitComponentInputDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
}
export class PreviewKitCompositionDto {
  /** Version of the revision seen when editing started. */
  @IsInt() @Min(1) @Max(2147483647) expectedVersion!: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => KitComponentInputDto) components!: KitComponentInputDto[];
}
export class EditKitCompositionDto extends PreviewKitCompositionDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

const SOURCE_LABEL = { BASELINE: "Composição vigente na ativação do histórico", CREATED: "Criação do kit", EDIT: "Alteração de composição" } as const;

/**
 * ECOM-03 — versioned kit composition. Each change creates an immutable revision (database-stamped effective date)
 * and replaces the materialized current composition in the same transaction; a deferred constraint trigger checks
 * that the current composition always equals the latest revision. Past reservations, sales, shipments and returns
 * keep the revision recorded on their sale line and are never touched by a change.
 */
@Injectable()
export class KitCompositionService {
  constructor(private readonly db: PrismaService) {}

  private hash(kitId: string, input: PreviewKitCompositionDto & { reason?: string }) {
    return createHash("sha256")
      .update(JSON.stringify([kitId, input.expectedVersion, input.reason?.trim() || null,
        [...input.components].map((c) => [c.productId, c.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]))
      .digest("hex");
  }

  private async kit(db: Db, orgId: string, kitId: string, lock = false) {
    const [kit] = lock
      ? await db.$queryRaw<Array<{ id: string; sku: string; name: string; saleCents: number; currency: string }>>`
          SELECT id, sku, name, "saleCents", currency FROM "InventoryProduct" WHERE id = ${kitId} AND "orgId" = ${orgId} AND kind = 'KIT' FOR UPDATE`
      : await db.$queryRaw<Array<{ id: string; sku: string; name: string; saleCents: number; currency: string }>>`
          SELECT id, sku, name, "saleCents", currency FROM "InventoryProduct" WHERE id = ${kitId} AND "orgId" = ${orgId} AND kind = 'KIT'`;
    if (!kit) throw new NotFoundException("Kit não encontrado nesta empresa.");
    return kit;
  }

  /** Cost (known part), completeness and estimated availability of a composition, from current component data. */
  private async evaluate(db: Db, orgId: string, parts: Part[]) {
    const products = parts.length
      ? await db.$queryRaw<Array<{ id: string; sku: string; name: string; kind: string; active: boolean; costCents: number; available: number; known: boolean }>>`
          SELECT id, sku, name, kind::text AS kind, active, "costCents", "onHand" - "reservedQuantity" AS available,
                 "nexo_product_cost_known"("orgId", id) AS known
          FROM "InventoryProduct" WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(parts.map((p) => p.componentId))})`
      : [];
    const byId = new Map(products.map((p) => [p.id, p]));
    const components = parts
      .map((p) => {
        const c = byId.get(p.componentId);
        return { productId: p.componentId, sku: c?.sku ?? "?", name: c?.name ?? "?", quantity: p.quantity, kind: c?.kind ?? null, active: c?.active ?? false,
          unitCostCents: c && c.known ? c.costCents : null, available: c?.available ?? 0 };
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
    const cost = sumKitCost(components.map((c): KitComponentCost => ({
      componentId: c.productId, sku: c.sku, name: c.name, quantity: c.quantity, unitCostCents: c.unitCostCents,
      lineCostCents: c.unitCostCents === null ? null : c.unitCostCents * c.quantity,
    })));
    const availableKits = components.length ? Math.max(0, Math.min(...components.map((c) => Math.floor(Math.max(0, c.available) / c.quantity)))) : 0;
    return { components, totalCents: cost.totalCents, complete: cost.complete, unknownComponents: cost.unknownComponents, availableKits };
  }

  async history(orgId: string, kitId: string) {
    const kit = await this.kit(this.db, orgId, kitId);
    const revisions = await this.db.kitCompositionRevision.findMany({
      where: { orgId, kitId },
      orderBy: { version: "desc" },
      include: { components: { include: { component: { select: { sku: true, name: true } } } } },
    });
    return {
      kit,
      tracked: revisions.length > 0,
      revisions: revisions.map((r) => ({
        id: r.id, version: r.version, source: r.source, sourceLabel: SOURCE_LABEL[r.source], reason: r.reason, actorUserId: r.actorUserId,
        effectiveAt: r.effectiveAt.toISOString(), current: r.version === revisions[0].version,
        components: r.components.map((c) => ({ productId: c.componentId, sku: c.component.sku, name: c.component.name, quantity: c.quantity }))
          .sort((a, b) => a.sku.localeCompare(b.sku)),
      })),
    };
  }

  private async plan(db: Db, orgId: string, kitId: string, input: PreviewKitCompositionDto) {
    const ids = input.components.map((c) => c.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Informe cada componente uma única vez.");
    if (ids.includes(kitId)) throw new BadRequestException("O kit não pode ser componente de si mesmo.");
    const latest = (await latestKitRevisions(db, orgId, [kitId])).get(kitId);
    if (!latest) throw new ConflictException("Este kit não tem histórico de composição. Recarregue a página.");
    const blockers: string[] = [];
    if (latest.version !== input.expectedVersion) blockers.push("A composição foi alterada por outra pessoa. Recarregue antes de editar.");
    const current = await db.inventoryKitComponent.findMany({ where: { orgId, kitId }, select: { componentId: true, quantity: true } });
    const proposed = input.components.map((c) => ({ componentId: c.productId, quantity: c.quantity }));
    const [before, after] = await Promise.all([this.evaluate(db, orgId, current), this.evaluate(db, orgId, proposed)]);
    for (const c of after.components) {
      if (c.kind === null) throw new BadRequestException("Há componentes que não pertencem a esta empresa.");
      if (c.kind !== "SIMPLE") blockers.push(`${c.sku}: use apenas produtos simples como componentes.`);
      else if (!c.active && !current.some((x) => x.componentId === c.productId)) blockers.push(`${c.sku} está inativo e não pode ser incluído.`);
    }
    const currentBy = new Map(current.map((c) => [c.componentId, c.quantity]));
    const proposedBy = new Map(proposed.map((c) => [c.componentId, c.quantity]));
    const skuOf = new Map([...before.components, ...after.components].map((c) => [c.productId, c]));
    const changes = [...new Set([...currentBy.keys(), ...proposedBy.keys()])]
      .map((id) => {
        const b = currentBy.get(id) ?? null;
        const a = proposedBy.get(id) ?? null;
        return { productId: id, sku: skuOf.get(id)!.sku, name: skuOf.get(id)!.name, quantityBefore: b, quantityAfter: a,
          change: b === null ? ("ADDED" as const) : a === null ? ("REMOVED" as const) : a !== b ? ("CHANGED" as const) : ("UNCHANGED" as const) };
      })
      .sort((x, y) => x.sku.localeCompare(y.sku));
    const changed = changes.some((c) => c.change !== "UNCHANGED");
    return {
      currentVersion: latest.version, editable: blockers.length === 0, changed, blockers, changes,
      before, after,
      policy:
        "A nova composição vale para operações a partir da confirmação. Pedidos abertos, vendas, envios e devoluções anteriores continuam com a composição registrada na venda.",
    };
  }

  async preview(orgId: string, kitId: string, input: PreviewKitCompositionDto) {
    const kit = await this.kit(this.db, orgId, kitId);
    return { kit, ...(await this.plan(this.db, orgId, kitId, input)) };
  }

  async apply(orgId: string, actorUserId: string, kitId: string, input: EditKitCompositionDto) {
    const requestHash = this.hash(kitId, input);
    const replay = async () => {
      const saved = await this.db.kitCompositionRevision.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (!saved) return null;
      if (saved.requestHash !== requestHash || saved.kitId !== kitId) {
        throw new ConflictException("A chave desta alteração já foi usada com outros dados. Confira o kit antes de tentar novamente.");
      }
      return this.history(orgId, kitId);
    };
    const previous = await replay();
    if (previous) return previous;
    try {
      await this.db.$transaction(async (tx) => {
        await this.kit(tx, orgId, kitId, true); // FOR UPDATE: serializes with other edits and with sales (FOR SHARE)
        const plan = await this.plan(tx, orgId, kitId, input);
        if (!plan.editable) throw new ConflictException(`${plan.blockers.join(" ")} Nada foi alterado.`);
        if (!plan.changed) throw new BadRequestException("A composição proposta é igual à vigente.");
        const revision = await tx.kitCompositionRevision.create({
          data: {
            orgId, kitId, version: plan.currentVersion + 1, source: "EDIT", entryKey: input.entryKey, requestHash,
            reason: input.reason?.trim() || null, actorUserId,
          },
        });
        await tx.kitCompositionRevisionComponent.createMany({
          data: input.components.map((c) => ({ orgId, revisionId: revision.id, componentId: c.productId, quantity: c.quantity })),
        });
        // Materialized current composition, replaced in the same transaction (checked at commit by the database).
        await tx.inventoryKitComponent.deleteMany({ where: { orgId, kitId } });
        await tx.inventoryKitComponent.createMany({
          data: input.components.map((c) => ({ orgId, kitId, componentId: c.productId, quantity: c.quantity })),
        });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: "KIT_COMPOSITION_UPDATED", entityType: "InventoryProduct", entityId: kitId,
            context: `Composição do kit, versão ${revision.version}`,
            metadata: {
              version: revision.version, revisionId: revision.id, reason: revision.reason,
              changes: plan.changes.filter((c) => c.change !== "UNCHANGED"),
              cost: { before: { totalCents: plan.before.totalCents, complete: plan.before.complete }, after: { totalCents: plan.after.totalCents, complete: plan.after.complete } },
            } as any,
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await replay();
        if (saved) return saved;
        throw new ConflictException("A composição foi alterada por outra edição simultânea. Recarregue e tente novamente.");
      }
      throw error;
    }
    return this.history(orgId, kitId);
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class KitCompositionController {
  constructor(private readonly service: KitCompositionService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get(":id/composition") history(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.history(org, id);
  }
  @Post(":id/composition/preview") preview(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Body() body: PreviewKitCompositionDto) {
    return this.service.preview(org, id, body);
  }
  @Post(":id/composition") apply(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: EditKitCompositionDto) {
    return this.service.apply(org, this.actor(user), id, body);
  }
}
