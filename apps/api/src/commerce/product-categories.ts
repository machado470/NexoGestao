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
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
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
}
export class UpdateCategoryDto {
  @IsInt() @Min(0) @Max(2147483647) expectedVersion!: number;
  @IsOptional() @IsString() @MinLength(CATEGORY_NAME_MIN) @MaxLength(CATEGORY_NAME_MAX * 2) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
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
        select: { id: true, name: true, active: true, version: true, createdAt: true, updatedAt: true },
      }),
      (this.db.inventoryProduct.groupBy as any)({ by: [field], where: { orgId, [field]: { not: null } }, _count: { _all: true } }),
    ]);
    const byId = new Map<string, number>(counts.map((c: any) => [c[field], c._count._all]));
    return (items as Array<{ id: string }>).map((c) => ({ ...c, productCount: byId.get(c.id) ?? 0 }));
  }

  /** Idempotent by normalized name: creating the same name twice returns the same row. */
  async create(orgId: string, actorUserId: string, input: CreateCategoryDto) {
    const { name, normalizedName } = validName(input.name, this.kind.noun);
    const existing = () => this.model.findUnique({ where: { orgId_normalizedName: { orgId, normalizedName } } });
    const found = await existing();
    if (found) return this.sameOrConflict(found, name);
    try {
      return await this.db.$transaction(async (tx) => {
        const created = await (tx as any)[this.kind.delegate].create({ data: { orgId, name, normalizedName } });
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: `${this.kind.action}_CREATED`, entityType: this.kind.entityType, entityId: created.id,
            context: name, metadata: { name },
          },
        });
        return created;
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const raced = await existing();
      if (!raced) throw error;
      return this.sameOrConflict(raced, name);
    }
  }

  private sameOrConflict(found: { name: string; active: boolean }, name: string) {
    if (found.name === name && found.active) return found;
    throw new ConflictException(
      found.active
        ? `Já existe a ${this.kind.noun} "${found.name}". Use-a em vez de criar outra.`
        : `A ${this.kind.noun} "${found.name}" existe e está inativa. Reative-a em vez de criar outra.`,
    );
  }

  async update(orgId: string, actorUserId: string, id: string, input: UpdateCategoryDto) {
    return this.db.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<Array<{ id: string; name: string; normalizedName: string; active: boolean; version: number }>>`
        SELECT id, name, "normalizedName", active, version FROM ${Prisma.raw(`"${this.kind.table}"`)} WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE
      `;
      if (!current) throw new NotFoundException(`${this.cap(this.kind.noun)} não encontrada nesta empresa.`);
      if (current.version !== input.expectedVersion) {
        throw new ConflictException(`A ${this.kind.noun} foi alterada por outra pessoa. Recarregue antes de salvar. Nada foi gravado.`);
      }
      const renamed = input.name !== undefined ? validName(input.name, this.kind.noun) : { name: current.name, normalizedName: current.normalizedName };
      const next = { ...renamed, active: input.active ?? current.active };
      const changed = (["name", "active"] as const).filter((key) => next[key] !== current[key]);
      const delegate = (tx as any)[this.kind.delegate];
      if (!changed.length) return delegate.findUniqueOrThrow({ where: { id } });
      let updated;
      try {
        updated = await delegate.update({ where: { id_orgId: { id, orgId } }, data: { ...next, version: { increment: 1 } } });
      } catch (error) {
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
    action: "PRODUCT_CATEGORY", noun: "categoria",
  };
  constructor(db: PrismaService) {
    super(db);
  }
}

@Injectable()
export class ProductBrandsService extends CatalogListService {
  protected readonly kind: ListKind = {
    delegate: "productBrand", table: "ProductBrand", productField: "brandId", entityType: "ProductBrand",
    action: "PRODUCT_BRAND", noun: "marca",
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
