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
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";

export const CATEGORY_NAME_MIN = 2;
export const CATEGORY_NAME_MAX = 60;

/** Display form: trimmed, single spaces. */
export const cleanCategoryName = (value: string) => value.trim().replace(/\s+/g, " ");
/** Uniqueness key: no accents, uppercase, single spaces ("Elétrica" ≡ "eletrica"). */
export const normalizeCategoryName = (value: string) =>
  cleanCategoryName(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

export class CreateCategoryDto {
  @IsString() @MinLength(CATEGORY_NAME_MIN) @MaxLength(CATEGORY_NAME_MAX * 2) name!: string;
  /** ECOM-01 (categories only): parent category; omitted or empty = main category. */
  @IsOptional() @IsString() @Matches(/^$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) parentId?: string;
}
export class UpdateCategoryDto {
  @IsInt() @Min(0) @Max(2147483647) expectedVersion!: number;
  @IsOptional() @IsString() @MinLength(CATEGORY_NAME_MIN) @MaxLength(CATEGORY_NAME_MAX * 2) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  /** ECOM-01 (categories only): new parent; empty string moves it to the top level. */
  @IsOptional() @IsString() @Matches(/^$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) parentId?: string;
}

/** Maps the tree guard (database trigger) messages to a 409 with the same Portuguese text. */
function treeError(error: unknown) {
  const message = String((error as Error)?.message ?? "");
  for (const text of [
    "A categoria não pode ficar abaixo dela mesma ou de uma subcategoria sua.",
    "A hierarquia de categorias admite até 5 níveis.",
    "A categoria principal está inativa. Reative-a antes.",
    "Inative antes as subcategorias ativas desta categoria.",
  ]) if (message.includes(text)) return new ConflictException(`${text} Nada foi gravado.`);
  if (message.includes("ProductCategory_parent_check")) return new ConflictException("A categoria não pode ser pai de si mesma. Nada foi gravado.");
  return null;
}

type ListKind = {
  /** Prisma delegate and table (constants, never user input). */
  delegate: "productCategory" | "productBrand";
  table: "ProductCategory" | "ProductBrand";
  productField: "categoryId" | "brandId";
  entityType: "ProductCategory" | "ProductBrand";
  action: "PRODUCT_CATEGORY" | "PRODUCT_BRAND";
  /** Feminine noun in Portuguese ("categoria", "marca"). */
  noun: string;
  /** Only categories form a hierarchy; brands stay flat. */
  hierarchical: boolean;
};

function validName(raw: string, noun: string) {
  const name = cleanCategoryName(raw);
  if (name.length < CATEGORY_NAME_MIN || name.length > CATEGORY_NAME_MAX) {
    throw new BadRequestException(`O nome da ${noun} deve ter de ${CATEGORY_NAME_MIN} a ${CATEGORY_NAME_MAX} caracteres.`);
  }
  if (/^[=+\-@]/.test(name)) throw new BadRequestException(`O nome da ${noun} não pode começar com =, +, - ou @.`);
  return { name, normalizedName: normalizeCategoryName(name) };
}

/**
 * ECOM-01 — flat lists of the catalog (categories and brands) per organization, sharing the same rules:
 * name unique without accents/case, idempotent creation, optimistic version, audit in the same transaction,
 * no deletion (deactivating keeps history and blocks new assignments).
 */
abstract class CatalogListService {
  protected abstract readonly kind: ListKind;
  constructor(protected readonly db: PrismaService) {}
  private get model(): any {
    return (this.db as any)[this.kind.delegate];
  }
  private cap(text: string) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  async list(orgId: string) {
    const field = this.kind.productField;
    const [items, counts] = await Promise.all([
      this.model.findMany({
        where: { orgId },
        orderBy: [{ active: "desc" }, { normalizedName: "asc" }],
        select: { id: true, name: true, active: true, version: true, createdAt: true, updatedAt: true, ...(this.kind.hierarchical ? { parentId: true } : {}) },
      }),
      (this.db.inventoryProduct.groupBy as any)({ by: [field], where: { orgId, [field]: { not: null } }, _count: { _all: true } }),
    ]);
    const byId = new Map<string, number>(counts.map((c: any) => [c[field], c._count._all]));
    const rows = items as Array<{ id: string; name: string; parentId?: string | null }>;
    if (!this.kind.hierarchical) return rows.map((c) => ({ ...c, productCount: byId.get(c.id) ?? 0 }));
    // ECOM-01: full path ("Elétrica › Cabos") and depth, in tree order (parents before their children).
    const index = new Map(rows.map((c) => [c.id, c]));
    const pathOf = (c: (typeof rows)[number]) => {
      const names: string[] = [];
      for (let node: typeof c | undefined = c, guard = 0; node && guard < 10; node = node.parentId ? index.get(node.parentId) : undefined, guard++) names.unshift(node.name);
      return names;
    };
    return rows
      .map((c) => {
        const names = pathOf(c);
        return { ...c, parentId: c.parentId ?? null, path: names.join(" › "), depth: names.length, productCount: byId.get(c.id) ?? 0 };
      })
      .sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
  }

  /** Idempotent by normalized name: creating the same name twice returns the same row. */
  async create(orgId: string, actorUserId: string, input: CreateCategoryDto) {
    const { name, normalizedName } = validName(input.name, this.kind.noun);
    if (!this.kind.hierarchical && input.parentId) throw new BadRequestException(`A ${this.kind.noun} não tem hierarquia.`);
    const parentId = input.parentId?.toLowerCase() || null;
    if (parentId) {
      const parent = await this.model.findFirst({ where: { id: parentId, orgId }, select: { id: true } });
      if (!parent) throw new NotFoundException("Categoria principal não encontrada nesta empresa.");
    }
    const existing = () => this.model.findUnique({ where: { orgId_normalizedName: { orgId, normalizedName } } });
    const found = await existing();
    if (found) return this.sameOrConflict(found, name, parentId);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockTree(tx, orgId);
        const created = await (tx as any)[this.kind.delegate].create({ data: { orgId, name, normalizedName, ...(this.kind.hierarchical ? { parentId } : {}) } });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: `${this.kind.action}_CREATED`, entityType: this.kind.entityType, entityId: created.id,
            context: name, metadata: this.kind.hierarchical ? { name, parentId } : { name },
          },
        });
        return created;
      });
    } catch (error) {
      const tree = treeError(error);
      if (tree) throw tree;
      if ((error as { code?: string }).code !== "P2002") throw error;
      const raced = await existing();
      if (!raced) throw error;
      return this.sameOrConflict(raced, name, parentId);
    }
  }

  /**
   * Category tree changes are serialized per organization with the SAME advisory lock taken by the database guard,
   * acquired before any row lock: otherwise the foreign-key check of one move could wait for a row locked by a
   * concurrent move that is itself waiting for the tree lock (deadlock).
   */
  private async lockTree(tx: Prisma.TransactionClient, orgId: string) {
    if (!this.kind.hierarchical) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"product-category-tree:" + orgId}))`;
  }

  private sameOrConflict(found: { name: string; active: boolean; parentId?: string | null }, name: string, parentId: string | null = null) {
    if (found.name === name && found.active && (!this.kind.hierarchical || (found.parentId ?? null) === parentId)) return found;
    if (found.active && found.name === name) {
      throw new ConflictException(`A ${this.kind.noun} "${found.name}" já existe em outro ponto da hierarquia. Os nomes são únicos na empresa.`);
    }
    throw new ConflictException(
      found.active
        ? `Já existe a ${this.kind.noun} "${found.name}". Use-a em vez de criar outra.`
        : `A ${this.kind.noun} "${found.name}" existe e está inativa. Reative-a em vez de criar outra.`,
    );
  }

  async update(orgId: string, actorUserId: string, id: string, input: UpdateCategoryDto) {
    return this.db.$transaction(async (tx) => {
      await this.lockTree(tx, orgId);
      if (!this.kind.hierarchical && input.parentId !== undefined) throw new BadRequestException(`A ${this.kind.noun} não tem hierarquia.`);
      const [current] = await tx.$queryRaw<Array<{ id: string; name: string; normalizedName: string; active: boolean; version: number; parentId: string | null }>>`
        SELECT id, name, "normalizedName", active, version, ${Prisma.raw(this.kind.hierarchical ? '"parentId"' : "NULL::text")} AS "parentId"
        FROM ${Prisma.raw(`"${this.kind.table}"`)} WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE
      `;
      if (!current) throw new NotFoundException(`${this.cap(this.kind.noun)} não encontrada nesta empresa.`);
      if (current.version !== input.expectedVersion) {
        throw new ConflictException(`A ${this.kind.noun} foi alterada por outra pessoa. Recarregue antes de salvar. Nada foi gravado.`);
      }
      const renamed = input.name !== undefined ? validName(input.name, this.kind.noun) : { name: current.name, normalizedName: current.normalizedName };
      const parentId = input.parentId === undefined ? current.parentId : input.parentId.toLowerCase() || null;
      if (parentId && parentId !== current.parentId) {
        const parent = await (tx as any)[this.kind.delegate].findFirst({ where: { id: parentId, orgId }, select: { id: true } });
        if (!parent) throw new NotFoundException("Categoria principal não encontrada nesta empresa.");
      }
      const next = { ...renamed, active: input.active ?? current.active, parentId };
      const changed = (["name", "active", "parentId"] as const).filter((key) => next[key] !== current[key]);
      const delegate = (tx as any)[this.kind.delegate];
      if (!changed.length) return delegate.findUniqueOrThrow({ where: { id } });
      let updated;
      try {
        const { parentId: nextParent, ...plain } = next;
        updated = await delegate.update({
          where: { id_orgId: { id, orgId } },
          data: { ...plain, ...(this.kind.hierarchical ? { parentId: nextParent } : {}), version: { increment: 1 } },
        });
      } catch (error) {
        const tree = treeError(error);
        if (tree) throw tree;
        if ((error as Prisma.PrismaClientKnownRequestError).code === "P2002") {
          throw new ConflictException(`Já existe outra ${this.kind.noun} com esse nome. Nada foi gravado.`);
        }
        throw error;
      }
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, action: `${this.kind.action}_UPDATED`, entityType: this.kind.entityType, entityId: id, context: next.name,
          metadata: {
            version: updated.version,
            changes: Object.fromEntries(changed.map((key) => [key, { before: current[key], after: next[key] }])),
          },
        },
      });
      return updated;
    });
  }
}

@Injectable()
export class ProductCategoriesService extends CatalogListService {
  protected readonly kind: ListKind = {
    delegate: "productCategory", table: "ProductCategory", productField: "categoryId", entityType: "ProductCategory",
    action: "PRODUCT_CATEGORY", noun: "categoria", hierarchical: true,
  };
  constructor(db: PrismaService) {
    super(db);
  }
}

@Injectable()
export class ProductBrandsService extends CatalogListService {
  protected readonly kind: ListKind = {
    delegate: "productBrand", table: "ProductBrand", productField: "brandId", entityType: "ProductBrand",
    action: "PRODUCT_BRAND", noun: "marca", hierarchical: false,
  };
  constructor(db: PrismaService) {
    super(db);
  }
}

@Controller("commerce/product-categories")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class ProductCategoriesController {
  constructor(private readonly service: ProductCategoriesService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get() list(@Org() org: string) {
    return this.service.list(org);
  }
  @Post() create(@Org() org: string, @User() user: any, @Body() body: CreateCategoryDto) {
    return this.service.create(org, this.actor(user), body);
  }
  @Post(":id/edit") update(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateCategoryDto) {
    return this.service.update(org, this.actor(user), id, body);
  }
}

@Controller("commerce/product-brands")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class ProductBrandsController {
  constructor(private readonly service: ProductBrandsService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get() list(@Org() org: string) {
    return this.service.list(org);
  }
  @Post() create(@Org() org: string, @User() user: any, @Body() body: CreateCategoryDto) {
    return this.service.create(org, this.actor(user), body);
  }
  @Post(":id/edit") update(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateCategoryDto) {
    return this.service.update(org, this.actor(user), id, body);
  }
}
