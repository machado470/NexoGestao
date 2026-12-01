import { Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { effectiveSheet } from "./product-content";

/**
 * ECOM-02 — effective technical sheet with the origin of each entry (inherited from the parent, overridden by the
 * variant or the variant's own). Read-only: overriding and restoring are edits of the variant's OWN sheet through
 * the existing product edit (optimistic version, audit); the parent's data is never copied.
 */
@Injectable()
export class TechnicalSheetService {
  constructor(private readonly db: PrismaService) {}

  async get(orgId: string, productId: string) {
    const product = await this.db.inventoryProduct.findFirst({
      where: { id: productId, orgId },
      select: {
        id: true, sku: true, name: true, kind: true, version: true, attributes: true, technicalSheet: true,
        // Same organization guaranteed by the composite FK (parentId, orgId).
        parent: { select: { id: true, sku: true, name: true, technicalSheet: true } },
      },
    });
    if (!product) throw new NotFoundException("Produto não encontrado nesta empresa.");
    const axes = product.attributes && typeof product.attributes === "object" && !Array.isArray(product.attributes) ? Object.keys(product.attributes) : [];
    const inherits = product.kind === "VARIANT" && product.parent !== null;
    const { items, hidden } = effectiveSheet(inherits ? product.parent!.technicalSheet : null, product.technicalSheet, axes);
    return {
      product: { id: product.id, sku: product.sku, name: product.name, kind: product.kind, version: product.version },
      parent: inherits ? { id: product.parent!.id, sku: product.parent!.sku, name: product.parent!.name } : null,
      items: items.map(({ key: _key, ...item }) => item),
      hiddenParentItems: hidden,
      policy: inherits
        ? "A ficha do produto-pai é a base. Itens da variante com o mesmo nome (sem diferenciar maiúsculas e acentos) substituem o herdado; itens só da variante aparecem ao final. Alterações no pai valem para itens não sobrescritos. Itens do pai com o nome de um atributo da variação não são exibidos."
        : "Este produto não herda ficha técnica.",
    };
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class TechnicalSheetController {
  constructor(private readonly service: TechnicalSheetService) {}
  @Get(":id/technical-sheet") get(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.get(org, id);
  }
}
