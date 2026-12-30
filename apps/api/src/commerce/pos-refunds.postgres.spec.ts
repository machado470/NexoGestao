import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PosController, PosService } from "./pos";
import { PosSalesController, PosSalesService } from "./pos-sales";
import { PosRefundsController, PosRefundsService, allocateRefunds } from "./pos-refunds";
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
 * Comercial · Lote 7 — the return and its refunds are one transaction, with the amounts computed by the server.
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
  const giveBack = (orderId: string, body: object, who = manager, role = "MANAGER", tenant = org) =>
    call("post", `sales/${orderId}/return-refund`, { entryKey: "ret-" + uuid(), reason: "Devolução fictícia", ...body }, who, role, tenant);
  const units = (line: { id: string }, quantity: number, condition = "SELLABLE") => ({ orderLineId: line.id, quantity, condition });
  const quote = async (orderId: string, lines: Array<{ orderLineId: string; quantity: number }>, who = manager) =>
    (await call("post", `sales/${orderId}/return-quote`, { lines: lines.map(({ orderLineId, quantity }) => ({ orderLineId, quantity })) }, who).expect(200)).body;
  const lineOf = (orderId: string, product: any) => db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: orderId, productId: product.id } });
  const onHand = async (product: any) => (await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } })).onHand;
  /** Tudo que uma devolução grava: se algo falhar, nada disto pode mudar. */
  const written = async () => JSON.stringify([
    await onHand(p.cabo), await onHand(p.fita), await db.salesReturn.count({ where: { orgId: org } }), await db.salesReturnLine.count({ where: { orgId: org } }),
    await db.stockMovement.count({ where: { orgId: org } }), await db.posRefund.count({ where: { orgId: org } }), await db.auditEvent.count({ where: { orgId: org } }),
    await db.financialReceiptEntry.count({ where: { orgId: org } }), (await db.salesOrderLine.aggregate({ where: { orgId: org }, _sum: { returnedQuantity: true } }))._sum.returnedQuantity,
  ]);
  const sell = async (lines: Array<[any, number]>, payments: object[], extra: object = {}, who = staff, role = "STAFF") =>
    (await call("post", "sales", { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: lines.map(([product, quantity]) => ({ productId: product.id, quantity })), payments, ...extra }, who, role).expect(201)).body.order;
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
      controllers: [PosController, PosSalesController, PosRefundsController],
      providers: [PosService, PosSalesService, PosRefundsService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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

  it("splits an amount by what was paid and is still left in each method, cash first", () => {
    const paid = [{ method: "CARD" as const, amountCents: 700 }, { method: "CASH" as const, amountCents: 300 }];
    const owed = (cents: number) => [{ salesReturnId: null, cents }];
    expect(allocateRefunds(paid, [], owed(200))).toEqual([{ salesReturnId: null, method: "CASH", amountCents: 200 }]);
    expect(allocateRefunds(paid, [], owed(1000)).map((x) => [x.method, x.amountCents])).toEqual([["CASH", 300], ["CARD", 700]]);
    expect(allocateRefunds(paid, [{ method: "CASH", amountCents: 250 }], owed(100)).map((x) => [x.method, x.amountCents])).toEqual([["CASH", 50], ["CARD", 50]]);
    expect(allocateRefunds(paid, [], owed(0))).toEqual([]);
    // Duas devoluções sem reembolso nunca usam o mesmo centavo.
    expect(allocateRefunds(paid, [], [{ salesReturnId: "a", cents: 400 }, { salesReturnId: "b", cents: 600 }]).map((x) => [x.salesReturnId, x.method, x.amountCents]))
      .toEqual([["a", "CASH", 300], ["a", "CARD", 100], ["b", "CARD", 600]]);
  });

  it("restricts refunds, returns and reversals to ADMIN/MANAGER of the organization", async () => {
    const line = await lineOf(s.saleA.id, p.cabo);
    const before = await written();
    for (const [who, role] of [[staff, "STAFF"], [uuid(), "VIEWER"]] as const) {
      await call("post", `sales/${s.saleA.id}/return-quote`, { lines: [] }, who, role).expect(403);
      await giveBack(s.saleA.id, { expectedCents: 1000, lines: [units(line, 1)] }, who, role).expect(403);
      await call("post", `sales/${s.saleA.id}/refund-returned`, { entryKey: "rf-" + uuid(), reason: "Teste", expectedCents: 1 }, who, role).expect(403);
      await call("post", `refunds/${uuid()}/confirm`, {}, who, role).expect(403);
      await call("post", `movements/${uuid()}/reverse`, { entryKey: "rv-" + uuid(), reason: "Erro" }, who, role).expect(403);
    }
    await call("post", `sales/${s.saleA.id}/return-quote`, { lines: [] }, admin, "ADMIN", foreign).expect(404);
    await giveBack(s.saleA.id, { expectedCents: 1000, lines: [units(line, 1)] }, admin, "ADMIN", foreign).expect(404);
    const internal = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: staff } });
    await giveBack(internal.id, { expectedCents: 0, lines: [units(line, 1)] }).expect(404); // só vendas do PDV
    expect(await written()).toBe(before);
  });

  it("returns and refunds in one transaction, with the quoted amount: cash leaves the drawer, Pix waits (Lote 7)", async () => {
    // Sale A: 2 CABO + 1 FITA = 2350, cash 1350 + Pix 1000.
    const line = await lineOf(s.saleA.id, p.cabo), stock = await onHand(p.cabo), drawer = await expected(s.staff);
    const q = await quote(s.saleA.id, [units(line, 2)]);
    expect(q).toMatchObject({ totalCents: 2000, parts: [{ method: "CASH", amountCents: 1350 }, { method: "PIX", amountCents: 650 }] });
    // O caixa do gerente vem primeiro, mas está vazio. A resposta diz se cabe, nunca quanto há.
    expect(q.drawers).toEqual([{ sessionId: s.manager, operatorName: null, own: true, enough: false }, { sessionId: s.staff, operatorName: null, own: false, enough: true }]);

    const before = await written();
    const body = { reason: "Cliente desistiu", expectedCents: 2000, lines: [units(line, 2)] };
    expect((await giveBack(s.saleA.id, body).expect(409)).body.message).toMatch(/gaveta não tem/); // o caixa do próprio gerente
    await giveBack(s.saleA.id, { ...body, sessionId: s.staff, expectedCents: 1999 }).expect(409); // não é o valor que a pessoa viu
    await giveBack(s.saleA.id, { ...body, sessionId: uuid() }).expect(404);
    await giveBack(s.saleA.id, { ...body, sessionId: s.staff, lines: [units(line, 3)] }).expect(409);
    await giveBack(s.saleA.id, { ...body, sessionId: s.staff, reason: "  x " }).expect(400);
    await giveBack(s.saleA.id, { ...body, sessionId: s.staff, method: "PIX" }).expect(400); // a forma não é escolhida por quem chama
    expect(await written()).toBe(before); // nem estoque, nem devolução, nem auditoria

    const key = "ret-" + uuid();
    const copies = await Promise.all([1, 2, 3].map(() => giveBack(s.saleA.id, { ...body, entryKey: key, sessionId: s.staff })));
    expect(copies.map((r) => r.status)).toEqual([201, 201, 201]);
    await giveBack(s.saleA.id, { ...body, entryKey: key, sessionId: s.staff, reason: "Outro motivo" }).expect(409);
    const sale = (await call("get", `sales/${s.saleA.id}`).expect(200)).body;
    expect(sale.returns).toMatchObject([{ creditCents: 2000, reason: "Cliente desistiu", lines: [{ name: "Cabo", quantity: 2, damaged: false }] }]);
    expect(sale.refunds.map((x: any) => [x.method, x.amountCents, x.status])).toEqual([["CASH", 1350, "CONFIRMED"], ["PIX", 650, "PENDING_CONFIRMATION"]]);
    expect(sale.unrefundedCents).toBe(0);
    expect(await onHand(p.cabo)).toBe(stock + 2);
    expect(await expected(s.staff)).toBe(drawer - 1350);
    // O Pix ainda não saiu: o razão só conhece o dinheiro.
    expect((await db.financialReceiptEntry.findMany({ where: { orgId: org, sourceType: "POS_REFUND" } })).map((x) => [x.method, x.amountCents])).toEqual([["CASH", 1350]]);
    const audit = await db.auditEvent.findMany({ where: { orgId: org, entityId: s.saleA.id, action: { in: ["POS_RETURN_RECORDED", "POS_REFUND_RECORDED"] } } });
    expect(audit.map((x) => x.action).sort()).toEqual(["POS_REFUND_RECORDED", "POS_REFUND_RECORDED", "POS_RETURN_RECORDED"]);
    expect(audit.every((x) => x.actorUserId === manager && x.context === "Cliente desistiu")).toBe(true);
    s.pix = sale.refunds[1];
    const story = (await new SalesIndicatorsService(db as any).order(org, s.saleA.id));
    expect(story.history.map((x) => x.kind)).toEqual(["POS_SALE", "SHIPMENT", "POS_PAYMENT", "POS_PAYMENT", "RETURN", "POS_REFUND"]);
    expect(story.pendingRefunds[0].at.getTime()).toBeGreaterThanOrEqual(story.history[4].at.getTime());
  });

  it("undoes everything when the last write fails, after the stock and the return were already written (Lote 7)", async () => {
    const line = await lineOf(s.saleB.id, p.cabo), before = await written();
    const key = "ret-" + uuid();
    // A chave do reembolso já existe em outra venda: a falha acontece depois de o estoque e a devolução terem sido gravados.
    const used = await db.posRefund.findFirstOrThrow({ where: { orgId: org, method: "PIX" } });
    await db.$executeRawUnsafe(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "PosRefund" SET "entryKey" = '${key}:0' WHERE id = '${used.id}'; END $$`);
    expect((await giveBack(s.saleB.id, { entryKey: key, expectedCents: 1000, lines: [units(line, 1)] })).status).toBeGreaterThanOrEqual(400);
    expect(await written()).toBe(before);
    expect((await call("get", `sales/${s.saleB.id}`).expect(200)).body).toMatchObject({ returns: [], refunds: [] });
  });

  it("never lets two refunds, or a refund and a withdrawal, count the same money (Lote 7)", async () => {
    for (let round = 0; round < 4; round += 1) {
      const who = uuid();
      const session = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }, who).expect(201)).body.session.id;
      const orders = [await sell([[p.fita, 1]], [{ method: "CASH", amountCents: 350 }], {}, who, "MANAGER"), await sell([[p.fita, 1]], [{ method: "CASH", amountCents: 350 }], {}, who, "MANAGER")];
      await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "WITHDRAWAL", amountCents: 350, reason: "Cofre" }, who).expect(201); // sobram 350
      const back = (order: any) => giveBack(order.id, { expectedCents: 350, lines: [units(order.lines[0], 1)] }, who);
      const results = await Promise.all([back(orders[0]), round % 2 ? back(orders[1]) : call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "WITHDRAWAL", amountCents: 350, reason: "Cofre" }, who)]);
      expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
      expect(await expected(session)).toBe(0);
      expect(await db.salesReturn.count({ where: { salesOrderId: { in: orders.map((o) => o.id) } } })).toBe(await db.posRefund.count({ where: { sessionId: session } }));
    }
  });

  it("keeps selling while goods come back, without deadlocks or lost units (Lote 7)", async () => {
    const stock = await onHand(p.cabo);
    const orders = [];
    for (let i = 0; i < 4; i += 1) orders.push(await sell([[p.cabo, 1]], [{ method: "CASH", amountCents: 1000 }]));
    const results = await Promise.all([
      ...orders.map((o) => giveBack(o.id, { sessionId: s.staff, expectedCents: 1000, lines: [units(o.lines[0], 1)] })),
      ...[1, 2, 3, 4].map(() => call("post", "sales", { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] }, staff, "STAFF")),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    expect(await onHand(p.cabo)).toBe(stock - 4);
    s.extraPix = 4000;
    s.extraCash = 4000;
  });

  it("prorates the discount and gives back exactly what was charged when everything returns in parts (Lote 7)", async () => {
    // 3 FITA de 350 = 1050 − 100 = 950: 300 em dinheiro e 650 no cartão.
    const order = await sell([[p.fita, 3]], [{ method: "CASH", amountCents: 300 }, { method: "CARD", amountCents: 650 }], { discountCents: 100 }, manager, "MANAGER");
    let sum = 0;
    for (let i = 0; i < 3; i += 1) {
      const lines = [units(order.lines[0], 1, i === 2 ? "DAMAGED" : "SELLABLE")];
      const q = await quote(order.id, lines);
      await giveBack(order.id, { expectedCents: q.totalCents, lines }).expect(201);
      sum += q.totalCents;
    }
    expect(sum).toBe(950);
    const sale = (await call("get", `sales/${order.id}`).expect(200)).body;
    const by = (method: string) => sale.refunds.filter((x: any) => x.method === method).reduce((n: number, x: any) => n + x.amountCents, 0);
    expect([by("CASH"), by("CARD")]).toEqual([300, 650]);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.fita.id } })).damagedQuantity).toBe(1);
    await giveBack(order.id, { expectedCents: 0, lines: [units(order.lines[0], 1)] }).expect(409); // não há mais o que devolver
    s.discounted = { sold: 950, cash: 300 };
  });

  it("confirms or cancels pending refunds manually, once; a canceled one can be made again (Lote 7)", async () => {
    const confirmed = (await call("post", `refunds/${s.pix.id}/confirm`, { confirmationRef: "E2E-FICTICIO-1" }).expect(201)).body;
    expect(confirmed).toMatchObject({ status: "CONFIRMED" });
    await call("post", `refunds/${s.pix.id}/confirm`, { confirmationRef: "E2E-FICTICIO-1" }).expect(201); // idempotent
    await call("post", `refunds/${s.pix.id}/cancel`, { reason: "Engano" }).expect(409);
    await call("post", `refunds/${s.pix.id}/confirm`, {}, admin, "ADMIN", foreign).expect(404);
    await expect(db.$executeRaw`UPDATE "PosRefund" SET "amountCents" = 1 WHERE id = ${s.pix.id}`).rejects.toThrow(/não pode ser alterado/);
    await expect(db.$executeRaw`UPDATE "PosRefund" SET status = 'PENDING_CONFIRMATION' WHERE id = ${s.pix.id}`).rejects.toThrow(/não pode ser alterado/);

    // Sale B: 1 CABO by card.
    const lineB = await lineOf(s.saleB.id, p.cabo);
    const card = (await giveBack(s.saleB.id, { reason: "Defeito", expectedCents: 1000, lines: [units(lineB, 1, "DAMAGED")] }).expect(201)).body.refunds[0];
    const race = await Promise.all([call("post", `refunds/${card.id}/cancel`, { reason: "Negado pela operadora" }), call("post", `refunds/${card.id}/cancel`, { reason: "Negado pela operadora" })]);
    expect(race.some((x) => x.status === 201)).toBe(true);
    const sale = (await call("get", `sales/${s.saleB.id}`).expect(200)).body;
    expect(sale).toMatchObject({ unrefundedCents: 1000, refunds: [{ status: "CANCELED", cancelReason: "Negado pela operadora" }] });
    expect(await quote(s.saleB.id, [])).toMatchObject({ totalCents: 1000, parts: [{ method: "CARD", amountCents: 1000 }], drawers: [] });
    const again = { entryKey: "rf-" + uuid(), reason: "Segunda tentativa", expectedCents: 1000 };
    await call("post", `sales/${s.saleB.id}/refund-returned`, { ...again, expectedCents: 999 }).expect(409);
    const copies = await Promise.all([1, 2].map(() => call("post", `sales/${s.saleB.id}/refund-returned`, again)));
    expect(copies.map((x) => x.status)).toEqual([201, 201]);
    await call("post", `sales/${s.saleB.id}/refund-returned`, { ...again, reason: "Outro" }).expect(409);
    await call("post", `sales/${s.saleB.id}/refund-returned`, { ...again, entryKey: "rf-" + uuid() }).expect(409); // nada mais a reembolsar
    expect(await db.posRefund.count({ where: { salesOrderId: s.saleB.id, status: "PENDING_CONFIRMATION" } })).toBe(1);
    // The database still refuses what the service would never send.
    const raw = { orgId: org, salesOrderId: s.saleA.id, salesReturnId: (await db.salesReturn.findFirstOrThrow({ where: { salesOrderId: s.saleA.id } })).id, reason: "x", requestHash: "h", authorizedByUserId: admin };
    await expect(db.posRefund.create({ data: { ...raw, entryKey: uuid(), method: "CASH", amountCents: 1, status: "CONFIRMED" } })).rejects.toThrow();
    await expect(db.posRefund.create({ data: { ...raw, entryKey: uuid(), method: "PIX", amountCents: 1, status: "PENDING_CONFIRMATION" } })).rejects.toThrow(/valor devolvido/);
    await expect(db.posRefund.create({ data: { ...raw, entryKey: uuid(), method: "TRANSFER", amountCents: 1, status: "PENDING_CONFIRMATION" } })).rejects.toThrow();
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
    expect(report).toMatchObject({ cash: null, drawer: { suppliesCents: 500, withdrawalsCents: 300, reversedSuppliesCents: 500, reversedWithdrawalsCents: 300 } });
    expect(report.movements.find((m: any) => m.id === supply.id).reversed).toBe(true);
  });

  it("closes with every compensation in the expected cash and refuses cash refunds or reversals afterwards", async () => {
    // 10000 + 5350 em vendas à vista − 5350 devolvidos em dinheiro; suprimento e sangria estornados se anulam.
    const report = (await call("post", `sessions/${s.staff}/close`, { countedCashCents: 10000 }, staff, "STAFF").expect(201)).body;
    expect(report.cash).toMatchObject({
      cashSalesCents: 1350 + s.extraCash, cashRefundsCents: 1350 + s.extraCash, expectedCents: 10000, differenceCents: 0,
      suppliesCents: 500, withdrawalsCents: 300, reversedSuppliesCents: 500, reversedWithdrawalsCents: 300,
    });
    const line = await lineOf(s.saleA.id, p.fita), before = await written();
    // A venda A ainda tem 350 pagos em Pix; com dinheiro fora, o reembolso não depende de caixa nenhum.
    expect((await quote(s.saleA.id, [units(line, 1)])).parts).toEqual([{ method: "PIX", amountCents: 350 }]);
    const counter = await db.salesOrder.findFirstOrThrow({ where: { orgId: org, channel: "POS", posPayments: { every: { method: "CASH" } }, returns: { none: {} } }, include: { lines: true } });
    await giveBack(counter.id, { sessionId: s.staff, expectedCents: counter.totalCents, lines: [units(counter.lines[0], 1)] }).expect(409); // caixa fechado
    expect(await written()).toBe(before);
    const withdrawal = await db.cashMovement.findFirstOrThrow({ where: { sessionId: s.staff, kind: "WITHDRAWAL" } });
    await call("post", `movements/${withdrawal.id}/reverse`, { entryKey: "rv-" + uuid(), reason: "Depois" }).expect(409);
  });

  it("composes POS receipts read-only in Finance reports and the monthly result, by origin and without double counting", async () => {
    const customer = await db.customer.create({ data: { orgId: org, name: "Cliente fictício", phone: "11900000000" } });
    const charge = await db.charge.create({ data: { orgId: org, customerId: customer.id, amountCents: 500, currency: "BRL", status: "PAID", dueDate: new Date(), paidAt: new Date() } });
    await db.payment.create({ data: { orgId: org, chargeId: charge.id, amountCents: 500, method: "PIX" } });
    const charges = await db.charge.count({ where: { orgId: org } });
    const payments = await db.payment.count({ where: { orgId: org } });
    // Recebido é tudo que foi pago no caixa; só o reembolso CONFIRMADO desconta.
    const paid = async (where: object) => (await db.posPayment.aggregate({ where: { orgId: org, ...where }, _sum: { amountCents: true } }))._sum.amountCents ?? 0;
    const refunded = async (status: "CONFIRMED" | "PENDING_CONFIRMATION") => (await db.posRefund.aggregate({ where: { orgId: org, status }, _sum: { amountCents: true } }))._sum.amountCents ?? 0;
    const received = await paid({}), confirmed = await refunded("CONFIRMED"), waiting = await refunded("PENDING_CONFIRMATION");
    expect(waiting).toBe(1000 + 650); // o cartão da venda B e o da venda com desconto
    const posNet = received - confirmed;
    const overview = await finance.overview(org);
    expect(overview).toMatchObject({ paidAmountCents: 500, totalReceivedAmountCents: 500 + posNet });
    expect(overview.posReceipts).toMatchObject({ origin: "POS", receivedCents: received, refundedCents: confirmed, pendingRefundCents: waiting, netCents: posNet });
    expect(overview.receivedByOrigin).toEqual([{ origin: "CHARGES", netCents: 500 }, { origin: "POS", netCents: posNet }]);
    const result = await expenses.getMonthlyFinancialResult(org, month());
    expect(result).toMatchObject({ totalRevenueMonth: 500 + received, refundedAmountMonth: confirmed, netRevenueMonth: 500 + posNet, netMonthlyResult: 500 + posNet });
    expect(result.revenueByOrigin).toEqual({
      charges: { receivedCents: 500, refundedCents: 0, netCents: 500 },
      pos: { receivedCents: received, refundedCents: confirmed, netCents: posNet, pendingRefundCents: waiting, pendingRefundCount: await db.posRefund.count({ where: { orgId: org, status: "PENDING_CONFIRMATION" } }) },
    });
    const byMonth = (await finance.getRevenueByMonth(org)).find((m: any) => m.month === month())!;
    expect(byMonth).toMatchObject({ amountCents: 500, netAmountCents: 500, posAmountCents: received, posNetAmountCents: posNet, totalNetAmountCents: 500 + posNet });
    // Comercial · Lote 6: os indicadores leem as mesmas vendas, sem frete nem cobrança, e o estorno a confirmar não desconta.
    const { indicators } = await new SalesIndicatorsService(db as any).summary(org, { month: month() });
    const sales = await db.salesOrder.count({ where: { orgId: org, channel: "POS" } });
    expect(indicators.registered).toMatchObject({ cents: received, byOrigin: { orders: 0, pos: received } });
    expect(indicators.shipped).toMatchObject({ cents: received, records: sales });
    expect(indicators.received).toMatchObject({ cents: posNet, byOrigin: { orders: 0, pos: posNet } });
    const credits = await db.salesReturn.aggregate({ where: { orgId: org }, _sum: { creditCents: true }, _count: { _all: true } });
    expect(indicators.returned).toMatchObject({ cents: credits._sum.creditCents, records: credits._count._all });
    // Read-only: nothing was written to Charge/Payment by the composition.
    expect(await db.charge.count({ where: { orgId: org } })).toBe(charges);
    expect(await db.payment.count({ where: { orgId: org } })).toBe(payments);
    expect((await finance.overview(foreign)).posReceipts).toMatchObject({ receivedCents: 0, refundedCents: 0 });
  });
});
