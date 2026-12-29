import { Controller, Get, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { StockOverviewService } from "./stock-overview";

/**
 * TEMPORÁRIO — `GET /commerce/movements`, lido pela Web anterior à PR #1445 enquanto API e Web são publicadas em separado.
 * Só traduz a primeira página do histórico novo para o formato antigo; não tem consulta própria.
 * Remoção: Plano Mestre, seção 21.1 (depois que a Web da PR #1445 estiver na homologação e na produção).
 */
@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class LegacyStockMovementsController {
  constructor(private readonly stock: StockOverviewService) {}
  @Get("movements") async recent(@Org() org: string) {
    const { items } = await this.stock.movements(org, { page: 1, pageSize: 50, q: "" });
    return items.map(({ author: _author, origin, ...movement }) => ({ ...movement, serviceOrderId: origin.type === "SERVICE_ORDER" ? origin.id : null }));
  }
}
