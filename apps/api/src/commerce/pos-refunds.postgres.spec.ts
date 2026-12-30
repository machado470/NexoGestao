import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PosController, PosService } from "./pos";
import { PosRefundsController, PosRefundsService } from "./pos-refunds";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { SalesIndicatorsService } from "./sales-indicators";
import { CommerceService } from "./commerce.service";
import { FinanceService } from "../finance/finance.service";
import { ExpensesService } from "../expenses/expenses.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

/**
 * ADR 0005 phase 1 — compensating POS refunds, cash reversals and the read-only composition of POS receipts in
 * Finance reports (no Charge/Payment written, nothing counted twice).
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.POS_REFUNDS_TEST_DATABASE_URL === url ? describe : describe.skip)("POS refunds, cash reversals and Finance composition (ADR 0005 phase 1)", () => {
  let app: any, db: PrismaClient, purchases: PurchasesService, commerce: CommerceService, finance: FinanceService, expenses: ExpensesService;
  const org = uuid(), foreign = uuid();
  const staff = uuid(), manager = uuid(), admin = uuid();
  const p: Record<string, any> = {};
  const s: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, who = manager, role = "MANAGER", tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/pos/" + path).set("x-test-actor", who).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const expected = async (sessionId: string) => Number((await db.$queryRaw<Array<{ e: bigint }>>`SELECT "nexo_cash_expected"(${sessionId}) AS e`)[0].e);
  const refund = (body: object, who = manager, role = "MANAGER") => call("post", "refunds", { entryKey: "rf-" + uuid(), reason: "Devolução fictícia", ...body }, who, role);
  const month = () => new Date().toISOString().slice(0, 7);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    purchases = new PurchasesService(db as any);
    commerce = new CommerceService(db as any);
    finance = new FinanceService(db as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    expenses = new ExpensesService(db as any, {} as any);
    p.cabo = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 } as any, admin);
    p.fita = await commerce.createProduct(org, { sku: "FITA", name: "Fita", expectedCurrency: "BRL", minQuantity: 0, costCents: 100, saleCents: 350 } as any, admin);
    const supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor fictício" } });
    for (const [prod, qty] of [[p.cabo, 30], [p.fita, 30]] as const) {
      const po = await purchases.create(org, admin, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: prod.id, quantity: qty, unitCostCents: 100 }] } as any);
      await purchases.receive(org, admin, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity: qty }] } as any);
    }
    const module = await Test.createTestingModule({
      controllers: [PosController, PosRefundsController],
      providers: [PosService, PosRefundsService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          if (!req.headers["x-test-actor"]) throw new UnauthorizedException();
          req.user = { sub: req.headers["x-test-actor"], orgId: req.headers["x-test-org"], role: req.headers["x-test-role"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    s.staff = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 10000 }, staff, "STAFF").expect(201)).body.session.id;
    s.manager = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }).expect(201)).body.session.id;
    // Sale A (staff): 2 CABO + 1 FITA = 2350 → cash 1350 (tendered 2000) + Pix 1000.
    s.saleA = (await call("post", "sales", { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 2 }, { productId: p.fita.id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 1350, tenderedCents: 2000 }, { method: "PIX", amountCents: 1000 }] }, staff, "STAFF").expect(201)).body.order;
    // Sale B (staff): 1 CABO paid by card.
    s.saleB = (await call("post", "sales", { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "CARD", amountCents: 1000 }] }, staff, "STAFF").expect(201)).body.order;
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const model of [
      "auditEvent", "posRefund", "payment", "charge", "posPayment", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder",
    ]) await (db as any)[model].deleteMany({ where });
    await db.cashMovement.deleteMany({ where: { ...where, kind: "REVERSAL" } });
    for (const model of [
      "cashMovement", "cashRegisterSession", "productCostRevision", "productPriceRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("restricts refunds, returns and reversals to ADMIN/MANAGER of the organization", async () => {
    for (const [who, role] of [[staff, "STAFF"], [uuid(), "VIEWER"]] as const) {
      await call("get", `sales/${s.saleA.id}/refunds`, undefined, who, role).expect(403);
      await refund({ salesOrderId: s.saleA.id, salesReturnId: uuid(), method: "PIX", amountCents: 1 }, who, role).expect(403);
      await call("post", `sales/${s.saleA.id}/returns`, { entryKey: "ret-" + uuid(), reason: "x", lines: [] }, who, role).expect(403);
      await call("post", `movements/${uuid()}/reverse`, { entryKey: "rv-" + uuid(), reason: "Erro" }, who, role).expect(403);
      await call("get", "refunds/pending", undefined, who, role).expect(403);
    }
    await call("get", `sales/${s.saleA.id}/refunds`, undefined, admin, "ADMIN", foreign).expect(404);
    await call("get", `sales/${s.saleA.id}/refunds`, undefined, admin, "ADMIN").expect(200);
  });

  it("registers the return through the existing stock authority and refunds within the returned and paid values", async () => {
    const before = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).onHand;
    const line = (await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.saleA.id, productId: p.cabo.id } }));
    const info = (await call("post", `sales/${s.saleA.id}/returns`, { entryKey: "ret-" + uuid(), reason: "Cliente desistiu", lines: [{ orderLineId: line.id, quantity: 2, condition: "SELLABLE" }] }).expect(201)).body;
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).onHand).toBe(before + 2);
    s.returnA = info.returns[0];
    expect(s.returnA).toMatchObject({ creditCents: 2000, refundedCents: 0, remainingCents: 2000 });
    expect(info.byMethod).toEqual([{ method: "CASH", paidCents: 1350, refundedCents: 0 }, { method: "PIX", paidCents: 1000, refundedCents: 0 }]);
    const base = { salesOrderId: s.saleA.id, salesReturnId: s.returnA.id };
    await refund({ ...base, method: "CASH", amountCents: 1351, sessionId: s.staff }).expect(409); // more than paid in cash
    await refund({ ...base, method: "CASH", amountCents: 100 }).expect(400); // cash needs a session
    await refund({ ...base, method: "PIX", amountCents: 100, sessionId: s.staff }).expect(400); // only cash has a session
    await refund({ ...base, method: "BOLETO", amountCents: 100 }).expect(400);
    // Concurrent cash refunds of the whole cash paid: only one fits.
    const drawer = await expected(s.staff);
    const race = await Promise.all([1, 2].map(() => refund({ ...base, method: "CASH", amountCents: 1350, sessionId: s.staff })));
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await expected(s.staff)).toBe(drawer - 1350); // cash leaves the drawer at once, confirmed
    const key = "rf-" + uuid();
    const pix = { entryKey: key, reason: "Devolução fictícia", ...base, method: "PIX", amountCents: 600 };
    const r = (await call("post", "refunds", pix).expect(201)).body;
    expect(r.refunds.find((x: any) => x.method === "PIX")).toMatchObject({ status: "PENDING_CONFIRMATION", amountCents: 600 });
    expect((await call("post", "refunds", pix).expect(201)).body.refunds).toHaveLength(2); // replay
    await call("post", "refunds", { ...pix, amountCents: 601 }).expect(409); // same key, other data
    await refund({ ...base, method: "PIX", amountCents: 51 }).expect(409); // 1350 + 600 + 51 > 2000 returned
    // Sale B was paid by card: a Pix refund exceeds what was paid in Pix.
    const lineB = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.saleB.id } });
    s.returnB = (await call("post", `sales/${s.saleB.id}/returns`, { entryKey: "ret-" + uuid(), reason: "Defeito", lines: [{ orderLineId: lineB.id, quantity: 1, condition: "DAMAGED" }] }).expect(201)).body.returns[0];
    expect((await refund({ salesOrderId: s.saleB.id, salesReturnId: s.returnB.id, method: "PIX", amountCents: 100 }).expect(409)).body.message).toMatch(/nesta forma de pagamento/);
    await refund({ salesOrderId: s.saleA.id, salesReturnId: s.returnB.id, method: "PIX", amountCents: 1 }).expect(404); // return of another sale
    s.cardRefund = (await refund({ salesOrderId: s.saleB.id, salesReturnId: s.returnB.id, method: "CARD", amountCents: 1000 }).expect(201)).body.refunds[0];
  });

  it("confirms or cancels pending refunds manually, once, and keeps refunds immutable", async () => {
    const pending = (await call("get", "refunds/pending").expect(200)).body.items;
    expect(pending.map((x: any) => [x.method, x.amountCents]).sort()).toEqual([["CARD", 1000], ["PIX", 600]]);
    const pix = pending.find((x: any) => x.method === "PIX");
    const confirmed = (await call("post", `refunds/${pix.id}/confirm`, { confirmationRef: "E2E-FICTICIO-1" }).expect(201)).body;
    expect(confirmed).toMatchObject({ status: "CONFIRMED", confirmationRef: "E2E-FICTICIO-1" });
    await call("post", `refunds/${pix.id}/confirm`, { confirmationRef: "E2E-FICTICIO-1" }).expect(201); // idempotent
    await call("post", `refunds/${pix.id}/cancel`, { reason: "Engano" }).expect(409);
    const results = await Promise.all([
      call("post", `refunds/${s.cardRefund.id}/confirm`, {}), call("post", `refunds/${s.cardRefund.id}/cancel`, { reason: "Estorno negado pela operadora" }),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([201, 409]); // exactly one outcome
    await expect(db.$executeRaw`UPDATE "PosRefund" SET "amountCents" = 1 WHERE id = ${pix.id}`).rejects.toThrow(/não pode ser alterado/);
    await expect(db.$executeRaw`UPDATE "PosRefund" SET status = 'PENDING_CONFIRMATION' WHERE id = ${pix.id}`).rejects.toThrow(/não pode ser alterado/);
    await call("post", `refunds/${pix.id}/confirm`, {}, admin, "ADMIN", foreign).expect(404);
    await expect(db.posRefund.create({ data: { orgId: org, salesOrderId: s.saleA.id, salesReturnId: s.returnA.id, method: "CASH", amountCents: 1, status: "CONFIRMED", reason: "x", entryKey: uuid(), requestHash: "h", authorizedByUserId: admin } })).rejects.toThrow(); // cash without a session never passes the database
  });

  it("reverses supplies and withdrawals by compensation, once, within an open session", async () => {
    await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "SUPPLY", amountCents: 500, reason: "Troco extra" }, staff, "STAFF").expect(201);
    await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "WITHDRAWAL", amountCents: 300, reason: "Cofre" }, staff, "STAFF").expect(201);
    const [supply, withdrawal] = await Promise.all(["SUPPLY", "WITHDRAWAL"].map((kind) => db.cashMovement.findFirstOrThrow({ where: { sessionId: s.staff, kind: kind as any } })));
    const before = await expected(s.staff);
    const key = "rv-" + uuid();
    await call("post", `movements/${supply.id}/reverse`, { entryKey: key, reason: "Lançado em duplicidade" }).expect(201);
    expect(await expected(s.staff)).toBe(before - 500);
    await call("post", `movements/${supply.id}/reverse`, { entryKey: key, reason: "Lançado em duplicidade" }).expect(201); // replay
    await call("post", `movements/${supply.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "De novo" }).expect(409); // once
    await call("post", `movements/${withdrawal.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "Sangria não realizada" }).expect(201);
    expect(await expected(s.staff)).toBe(before - 500 + 300);
    const reversal = await db.cashMovement.findFirstOrThrow({ where: { reversesMovementId: supply.id } });
    await call("post", `movements/${reversal.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "Estorno do estorno" }).expect(400);
    await expect(db.$executeRaw`UPDATE "CashMovement" SET reason = 'x' WHERE id = ${reversal.id}`).rejects.toThrow(/não podem ser alterados/);
    await expect(db.cashMovement.create({ data: { orgId: org, sessionId: s.staff, kind: "REVERSAL", amountCents: 1, reason: "Valor diferente", actorUserId: manager, entryKey: uuid(), requestHash: "h", reversesMovementId: withdrawal.id } })).rejects.toThrow();
    await call("post", `movements/${supply.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "Outra empresa" }, admin, "ADMIN", foreign).expect(404);
    const report = (await call("get", `sessions/${s.staff}`).expect(200)).body;
    expect(report.cash).toMatchObject({ suppliesCents: 500, withdrawalsCents: 300, reversedSuppliesCents: 500, reversedWithdrawalsCents: 300, cashRefundsCents: 1350 });
    expect(report.movements.find((m: any) => m.id === supply.id).reversed).toBe(true);
  });

  it("closes with every compensation in the expected cash and refuses cash refunds or reversals afterwards", async () => {
    // 10000 + 1350 cash sale − 1350 cash refund + 500 − 500 (reversed supply) − 300 + 300 (reversed withdrawal)
    const report = (await call("post", `sessions/${s.staff}/close`, { countedCashCents: 10000 }, staff, "STAFF").expect(201)).body;
    expect(report.cash).toMatchObject({ expectedCents: 10000, differenceCents: 0 });
    await refund({ salesOrderId: s.saleA.id, salesReturnId: s.returnA.id, method: "CASH", amountCents: 1, sessionId: s.staff }).expect(409);
    const withdrawal = await db.cashMovement.findFirstOrThrow({ where: { sessionId: s.staff, kind: "WITHDRAWAL" } });
    await call("post", `movements/${withdrawal.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "Depois" }).expect(409);
  });

  it("composes POS receipts read-only in Finance reports and the monthly result, by origin and without double counting", async () => {
    const customer = await db.customer.create({ data: { orgId: org, name: "Cliente fictício", phone: "11900000000" } });
    const charge = await db.charge.create({ data: { orgId: org, customerId: customer.id, amountCents: 500, currency: "BRL", status: "PAID", dueDate: new Date(), paidAt: new Date() } });
    await db.payment.create({ data: { orgId: org, chargeId: charge.id, amountCents: 500, method: "PIX" } });
    const charges = await db.charge.count({ where: { orgId: org } });
    const payments = await db.payment.count({ where: { orgId: org } });
    // POS: received 2350 + 1000 = 3350; confirmed refunds 1350 (cash) + 600 (Pix) + card (1000 if confirmed by the race).
    const card = await db.posRefund.findUniqueOrThrow({ where: { id: s.cardRefund.id } });
    const cardRefunded = card.status === "CONFIRMED" ? 1000 : 0;
    const posNet = 3350 - 1350 - 600 - cardRefunded;
    const overview = await finance.overview(org);
    expect(overview).toMatchObject({ paidAmountCents: 500, totalReceivedAmountCents: 500 + posNet });
    expect(overview.posReceipts).toMatchObject({ origin: "POS", receivedCents: 3350, refundedCents: 1950 + cardRefunded, pendingRefundCents: 0, netCents: posNet });
    expect(overview.receivedByOrigin).toEqual([{ origin: "CHARGES", netCents: 500 }, { origin: "POS", netCents: posNet }]);
    const result = await expenses.getMonthlyFinancialResult(org, month());
    expect(result).toMatchObject({ totalRevenueMonth: 500 + 3350, refundedAmountMonth: 1950 + cardRefunded, netRevenueMonth: 500 + posNet, netMonthlyResult: 500 + posNet });
    expect(result.revenueByOrigin).toEqual({
      charges: { receivedCents: 500, refundedCents: 0, netCents: 500 },
      pos: { receivedCents: 3350, refundedCents: 1950 + cardRefunded, netCents: posNet, pendingRefundCents: 0, pendingRefundCount: 0 },
    });
    const byMonth = (await finance.getRevenueByMonth(org)).find((m: any) => m.month === month())!;
    expect(byMonth).toMatchObject({ amountCents: 500, netAmountCents: 500, posAmountCents: 3350, posNetAmountCents: posNet, totalNetAmountCents: 500 + posNet });
    // A pending refund is reported, not deducted.
    const lineB = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.saleB.id } });
    if (cardRefunded === 0) {
      await refund({ salesOrderId: s.saleB.id, salesReturnId: s.returnB.id, method: "CARD", amountCents: 400 }).expect(201);
      const withPending = await expenses.getMonthlyFinancialResult(org, month());
      expect(withPending.revenueByOrigin.pos).toMatchObject({ pendingRefundCents: 400, pendingRefundCount: 1, netCents: posNet });
    }
    expect(lineB.returnedQuantity).toBe(1);
    // Comercial · Lote 6: os indicadores leem as mesmas vendas, sem frete nem cobrança, e o estorno a confirmar não desconta.
    const { indicators } = await new SalesIndicatorsService(db as any).summary(org, { month: month() });
    expect(indicators.registered).toMatchObject({ cents: 3350, records: 2, byOrigin: { orders: 0, pos: 3350 } });
    expect(indicators.shipped).toMatchObject({ cents: 3350, records: 2 });
    expect(indicators.received).toMatchObject({ cents: posNet, byOrigin: { orders: 0, pos: posNet } });
    expect(indicators.returned).toMatchObject({ cents: 3000, records: 2 });
    // Read-only: nothing was written to Charge/Payment by the composition.
    expect(await db.charge.count({ where: { orgId: org } })).toBe(charges);
    expect(await db.payment.count({ where: { orgId: org } })).toBe(payments);
    expect((await finance.overview(foreign)).posReceipts).toMatchObject({ receivedCents: 0, refundedCents: 0 });
  });
});
