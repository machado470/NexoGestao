import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { PurchasesService } from "./purchases";

/**
 * TEMPORÁRIO — `GET /commerce/suppliers` com todos os produtos vinculados, lido pela Web anterior à PR #1446 e pelas abas
 * que já estavam abertas. A tela atual usa `/commerce/suppliers/directory`, sem produtos.
 * Remoção: Plano Mestre, seção 22.2.
 */
@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class LegacySuppliersController {
  constructor(private readonly purchases: PurchasesService, private readonly db: PrismaService) {}
  @Get("suppliers") async list(@Org() orgId: string, @Query("page") page?: string, @Query("q") q?: string) {
    const { items, ...result } = await this.purchases.suppliers(orgId, page ? Number(page) : 1, q);
    const links = await this.db.supplierProduct.findMany({
      where: { orgId, supplierId: { in: items.map((supplier) => supplier.id) } },
      orderBy: { productId: "asc" },
      select: { supplierId: true, productId: true, supplierSku: true, leadTimeDays: true, lastCostCents: true, product: { select: { sku: true, name: true } } },
    });
    return {
      ...result,
      items: items.map(({ linkedProducts: _linked, openPurchaseOrders: _open, ...supplier }) => ({
        ...supplier,
        products: links.filter((link) => link.supplierId === supplier.id).map(({ supplierId: _supplier, ...product }) => product),
      })),
    };
  }
}
