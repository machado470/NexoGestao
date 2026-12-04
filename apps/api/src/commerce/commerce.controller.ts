import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { CommerceService } from "./commerce.service";
import { ExpensesService } from "../expenses/expenses.service";
import { compareHealthWithAuthority } from "./financial-health-authority";
import {
  ProductDto,
  KitDto,
  WithdrawKitDto,
  MovementDto,
  ReserveStockDto,
  FiscalDraftDto,
  RecordedExpenseDto,
  ExpenseCurrencyDto,
} from "./commerce.dto";
@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class CommerceController {
  constructor(
    private readonly service: CommerceService,
    @Optional() private readonly expenses?: ExpensesService,
  ) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Get("products") products(
    @Org() org: string,
    @Query("page") page?: string,
    @Query("q") q?: string,
    @Query("categoryId") categoryId?: string,
  ) {
    return this.service.products(org, page ? Number(page) : 1, q, categoryId || undefined);
  }
  @Post("products") createProduct(
    @Org() org: string,
    @User() user: any,
    @Body() body: ProductDto,
  ) {
    return this.service.createProduct(org, body, this.actor(user));
  }
  @Post("kits") createKit(@Org() org: string, @User() user: any, @Body() body: KitDto) {
    return this.service.createKit(org, body, this.actor(user));
  }
  @Post("kits/:id/withdrawals") withdrawKit(
    @Org() org: string,
    @User() user: any,
    @Param("id") id: string,
    @Body() body: WithdrawKitDto,
  ) {
    return this.service.withdrawKit(org, this.actor(user), id, body);
  }

  @Get("reservations/:serviceOrderId") reservations(
    @Org() org: string,
    @Param("serviceOrderId") serviceOrderId: string,
  ) {
    return this.service.reservations(org, serviceOrderId);
  }

  @Post("reservations") reserve(
    @Org() org: string,
    @User() user: any,
    @Body() body: ReserveStockDto,
  ) {
    return this.service.reserve(org, this.actor(user), body);
  }

  @Post("reservations/:id/release") releaseReservation(
    @Org() org: string,
    @User() user: any,
    @Param("id") id: string,
  ) {
    return this.service.releaseReservation(org, this.actor(user), id);
  }

  @Post("reservations/:id/consume") consumeReservation(
    @Org() org: string,
    @User() user: any,
    @Param("id") id: string,
  ) {
    return this.service.consumeReservation(org, this.actor(user), id);
  }

  @Get("movements") movements(@Org() org: string) {
    return this.service.movements(org);
  }
  @Post("movements") move(
    @Org() org: string,
    @User() user: any,
    @Body() body: MovementDto,
  ) {
    return this.service.move(org, this.actor(user), body);
  }
  @Get("fiscal-drafts") fiscalDrafts(@Org() org: string) {
    return this.service.fiscalDrafts(org);
  }
  @Post("fiscal-drafts") createDraft(
    @Org() org: string,
    @User() user: any,
    @Body() body: FiscalDraftDto,
  ) {
    return this.service.createFiscalDraft(org, this.actor(user), body);
  }
  /** §36 (G3): operational view + the official monthly result side by side, differences explained (numbers unchanged). */
  @Get("health") async health(@Org() org: string, @Query("month") month?: string) {
    const health = await this.service.health(org, month);
    if (!this.expenses) return health;
    const official = await this.expenses.getMonthlyFinancialResult(org, health.month);
    return { ...health, ...compareHealthWithAuthority(health.currencies, official) };
  }
  @Post("expenses/currency") classify(
    @Org() org: string,
    @Body() body: ExpenseCurrencyDto,
  ) {
    return this.service.classifyExpenseCurrency(org, body.id, body.currency);
  }
  @Post("expenses") expense(
    @Org() org: string,
    @User() user: any,
    @Body() body: RecordedExpenseDto,
  ) {
    return this.service.recordExpense(org, this.actor(user), body);
  }
}
