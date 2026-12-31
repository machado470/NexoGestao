import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PosController, PosService } from "./pos";
import { SalesOrdersService } from "./sales-orders";
import { ProductCatalogService } from "./product-catalog";
import { PurchasesService } from "./purchases";
import { CommerceService } from "./commerce.service";
import { FinanceService } from "../finance/finance.service";
import { PrismaService } from "../prisma/prisma.service";
import { AuditAdminService } from "../audit/audit-admin.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

/**
 * ECOM-20 — native POS: cash session per operator, presential sale as a POS sales order (reserve + ship + pay in one
 * transaction), supplies/withdrawals and blind close with the difference computed by the database.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.POS_TEST_DATABASE_URL === url ? describe : describe.skip)("Native POS with isolated PostgreSQL (ECOM-20)", () => {
  let app: any, db: PrismaClient, sales: SalesOrdersService, purchases: PurchasesService, commerce: CommerceService;
  const org = uuid(), foreign = uuid();
  const staff = uuid(), staff2 = uuid(), manager = uuid(), admin = uuid();
  const p: Record<string, any> = {};
  const s: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, who = staff, role = "STAFF", tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/pos/" + path).set("x-test-actor", who).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const stockOf = async (product: any) => {
    const x = await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } });
    return { onHand: x.onHand, reserved: x.reservedQuantity };
  };
  const receive = async (target: any, quantity: number, unitCostCents: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, admin, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: target.id, quantity, unitCostCents }] } as any);
    await purchases.receive(org, admin, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  const sale = (body: object, who = staff, role = "STAFF") => call("post", "sales", { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", ...body }, who, role);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    commerce = new CommerceService(db as any);
    p.cabo = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000, barcode: "7890000000017" } as any, admin);
    p.fita = await commerce.createProduct(org, { sku: "FITA", name: "Fita", expectedCurrency: "BRL", minQuantity: 0, costCents: 100, saleCents: 350 } as any, admin);
    await receive(p.cabo, 20, 400);
    await receive(p.fita, 10, 100);
    p.kit = await commerce.createKit(org, { sku: "KIT", name: "Kit", expectedCurrency: "BRL", saleCents: 2000, components: [{ sku: "CABO", quantity: 1 }, { sku: "FITA", quantity: 2 }] } as any, admin);
    const module = await Test.createTestingModule({
      controllers: [PosController],
      providers: [PosService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const model of [
      "auditEvent", "charge", "posPayment", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder",
      "cashMovement", "cashRegisterSession",
      "productCostRevision", "productPriceRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier",
      "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("opens one session per operator, idempotently, and keeps the close blind for operators", async () => {
    await sale({ lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] }).expect(409); // no session
    const key = "open-" + uuid();
    const opened = (await call("post", "session", { entryKey: key, expectedCurrency: "BRL", openingCashCents: 5000 }).expect(201)).body.session;
    s.staff = opened.id;
    expect(opened).toMatchObject({ status: "OPEN", salesCount: 0, cash: null }); // blind for STAFF
    expect((await call("post", "session", { entryKey: key, expectedCurrency: "BRL", openingCashCents: 5000 }).expect(201)).body.session.id).toBe(s.staff);
    await call("post", "session", { entryKey: key, expectedCurrency: "BRL", openingCashCents: 1 }).expect(409);
    await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }).expect(409); // already open
    await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "USD", openingCashCents: 0 }, staff2).expect(409);
    s.manager = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }, manager, "MANAGER").expect(201)).body.session.id;
    // Lote 7: blind for supervisors too. The float and what was put in or taken out stay visible.
    const own = (await call("get", "session", undefined, manager, "MANAGER").expect(200)).body.session;
    expect(own).toMatchObject({ cash: null, byMethod: null, drawer: { openingCents: 0, suppliesCents: 0, withdrawalsCents: 0 } });
    expect(JSON.stringify((await call("get", `sessions/${s.staff}`, undefined, manager, "MANAGER").expect(200)).body)).not.toMatch(/expected|cashSales/);
    await expect(db.$executeRaw`UPDATE "CashRegisterSession" SET "openingCashCents" = 1 WHERE id = ${s.staff}`).rejects.toThrow(/abertura/);
  });

  it("sells at the counter atomically: reserve, ship and pay with change; replay and mismatches never write", async () => {
    const before = await stockOf(p.cabo);
    const key = "sale-" + uuid();
    const body = { entryKey: key, expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 2 }, { productId: p.kit.id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 3000, tenderedCents: 5000 }, { method: "PIX", amountCents: 1000 }] };
    const r = (await call("post", "sales", body).expect(201)).body;
    expect(r.order).toMatchObject({ channel: "POS", status: "FULFILLED", totalCents: 4000, cashSessionId: s.staff });
    expect(r.payments.find((x: any) => x.method === "CASH")).toMatchObject({ amountCents: 3000, tenderedCents: 5000, changeCents: 2000 });
    expect(await stockOf(p.cabo)).toEqual({ onHand: before.onHand - 3, reserved: before.reserved }); // 2 + 1 per kit, nothing left reserved
    const kitLine = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: r.order.id, productId: p.kit.id } });
    expect(kitLine.kitRevisionId).not.toBeNull();
    expect(kitLine.unitCostKnown).toBe(true);
    expect(r.replayed).toBe(false);
    expect((await call("post", "sales", body).expect(201)).body).toMatchObject({ replayed: true, order: { id: r.order.id } }); // replay
    s.first = { key, body, id: r.order.id };
    await call("post", "sales", { ...body, payments: [{ method: "PIX", amountCents: 4000 }] }).expect(409);
    const orders = await db.salesOrder.count({ where: { orgId: org } });
    const stockNow = await stockOf(p.cabo);
    await sale({ lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 999 }] }).expect(400); // sum ≠ total
    await sale({ lines: [{ productId: p.cabo.id, quantity: 999 }], payments: [{ method: "PIX", amountCents: 999000 }] }).expect(409); // stock
    await sale({ lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000, tenderedCents: 2000 }] }).expect(400);
    await sale({ lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 500 }] }).expect(400);
    await sale({ lines: [{ productId: p.cabo.id, quantity: 1, unitPriceCents: 1 }], payments: [{ method: "PIX", amountCents: 1 }] }).expect(403); // STAFF price
    await sale({ discountCents: 100, lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 900 }] }).expect(403);
    expect(await db.salesOrder.count({ where: { orgId: org } })).toBe(orders);
    expect(await stockOf(p.cabo)).toEqual(stockNow);
    // Supervisors may discount; the line keeps cost and category snapshots as any order.
    const d = (await sale({ discountCents: 200, lines: [{ productId: p.fita.id, quantity: 2 }], payments: [{ method: "CARD", amountCents: 500 }] }, manager, "MANAGER").expect(201)).body;
    expect(d.order).toMatchObject({ totalCents: 500, cashSessionId: s.manager });
  });

  it("records supplies and withdrawals, never letting the drawer go negative, even concurrently", async () => {
    await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "SUPPLY", amountCents: 1000, reason: "Troco extra" }).expect(201);
    // expected = 5000 + 1000 + 3000 (cash sale, net of change) = 9000
    const attempts = await Promise.all([1, 2].map(() => call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "WITHDRAWAL", amountCents: 6000, reason: "Sangria para o cofre" })));
    expect(attempts.map((a) => a.status).sort()).toEqual([201, 409]);
    const key = "mv-" + uuid();
    await call("post", "session/movements", { entryKey: key, kind: "WITHDRAWAL", amountCents: 500, reason: "Sangria" }).expect(201);
    await call("post", "session/movements", { entryKey: key, kind: "WITHDRAWAL", amountCents: 500, reason: "Sangria" }).expect(201); // replay
    await call("post", "session/movements", { entryKey: key, kind: "WITHDRAWAL", amountCents: 600, reason: "Sangria" }).expect(409);
    await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "WITHDRAWAL", amountCents: 1, reason: "x" }).expect(400);
    const m = await db.cashMovement.findFirstOrThrow({ where: { orgId: org, sessionId: s.staff } });
    await expect(db.$executeRaw`UPDATE "CashMovement" SET "amountCents" = 1 WHERE id = ${m.id}`).rejects.toThrow(/não podem ser alterados/);
  });

  it("guards POS sales and payments in the database", async () => {
    const order = await db.salesOrder.findFirstOrThrow({ where: { orgId: org, cashSessionId: s.staff } });
    const pay = await db.posPayment.findFirstOrThrow({ where: { salesOrderId: order.id } });
    await expect(db.$executeRaw`UPDATE "PosPayment" SET "amountCents" = 1 WHERE id = ${pay.id}`).rejects.toThrow(/não podem ser alterados/);
    await expect(db.$executeRaw`UPDATE "SalesOrder" SET "cashSessionId" = ${s.manager} WHERE id = ${order.id}`).rejects.toThrow(/não podem ser alterados/);
    // A POS order without payments (or not shipped) never commits.
    await expect(db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 100, totalCents: 100, actorUserId: staff, channel: "POS", cashSessionId: s.staff } })).rejects.toThrow(/somar exatamente/);
    await expect(db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: staff, channel: "POS" } })).rejects.toThrow(/pos_session_check/);
    const internal = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: staff, status: "CANCELED", canceledAt: new Date() } });
    await expect(db.posPayment.create({ data: { orgId: org, sessionId: s.staff, salesOrderId: internal.id, method: "PIX", amountCents: 1 } })).rejects.toThrow(/desta sessão/);
    await expect(db.posPayment.create({ data: { orgId: org, sessionId: s.staff, salesOrderId: order.id, method: "PIX", amountCents: 1, tenderedCents: 5 } })).rejects.toThrow(/values_check/);
  });

  it("closes blind with the difference computed by the database; a closed session is final", async () => {
    // expected = 9000 − 6000 − 500 = 2500; counted 2450 → −50
    const report = (await call("post", `sessions/${s.staff}/close`, { countedCashCents: 2450, notes: "Faltou troco" }).expect(201)).body;
    expect(report.cash).toMatchObject({ openingCents: 5000, suppliesCents: 1000, withdrawalsCents: 6500, cashSalesCents: 3000, changeGivenCents: 2000, expectedCents: 2500, countedCents: 2450, differenceCents: -50 });
    expect(report.byMethod).toEqual([{ method: "CASH", count: 1, amountCents: 3000 }, { method: "PIX", count: 1, amountCents: 1000 }]);
    expect(report.salesCount).toBe(1);
    await call("post", `sessions/${s.staff}/close`, { countedCashCents: 2450, notes: "Faltou troco" }).expect(201); // replay
    await call("post", `sessions/${s.staff}/close`, { countedCashCents: 2500 }).expect(409);
    await sale({ lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 350 }] }).expect(409);
    await call("post", "session/movements", { entryKey: "mv-" + uuid(), kind: "SUPPLY", amountCents: 1, reason: "Depois" }).expect(409);
    await expect(db.$executeRaw`UPDATE "CashRegisterSession" SET "closingNotes" = 'x' WHERE id = ${s.staff}`).rejects.toThrow(/fechada/);
    await expect(db.$executeRaw`UPDATE "CashRegisterSession" SET status = 'CLOSED', "closedByUserId" = 'x', "expectedCashCents" = 1, "countedCashCents" = 1, "differenceCents" = 0 WHERE id = ${s.manager}`).rejects.toThrow(/esperado/);
    // A new session can be opened afterwards.
    await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }).expect(201);
  });

  it("serializes a close against concurrent sales: every committed sale is in the expected cash", async () => {
    const id = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 1000 }, staff2).expect(201)).body.session.id;
    const results = await Promise.all([
      sale({ lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 350 }] }, staff2),
      call("post", `sessions/${id}/close`, { countedCashCents: 1000 }, staff2),
      sale({ lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 350 }] }, staff2),
    ]);
    expect(results[1].status).toBe(201);
    expect(results.filter((_, i) => i !== 1).every((r) => [201, 409].includes(r.status))).toBe(true); // never a 500
    const sold = results.filter((r, i) => i !== 1 && r.status === 201).length;
    const closed = await db.cashRegisterSession.findUniqueOrThrow({ where: { id } });
    expect(closed.expectedCashCents).toBe(1000 + sold * 350);
    expect(closed.differenceCents).toBe(0 - sold * 350 || 0);
    expect(await db.salesOrder.count({ where: { cashSessionId: id } })).toBe(sold);
  });

  it("tells what became of an attempt whose answer was lost, and never sells twice with the same key (Lote 7)", async () => {
    const found = (await call("get", `attempts/${s.first.key}`).expect(200)).body.sale;
    expect(found).toMatchObject({ orderId: s.first.id, totalCents: 4000, changeCents: 2000, receiptNumber: `PDV-${s.first.id.slice(0, 8).toUpperCase()}` });
    expect((await call("get", `attempts/sale-${uuid()}`).expect(200)).body.sale).toBeNull();
    // Only the operator who tried, in the same company.
    expect((await call("get", `attempts/${s.first.key}`, undefined, manager, "MANAGER").expect(200)).body.sale).toBeNull();
    expect((await call("get", `attempts/${s.first.key}`, undefined, staff, "STAFF", foreign).expect(200)).body.sale).toBeNull();
    const price = async (saleCents: number) =>
      new ProductCatalogService(db as any).update(org, admin, p.cabo.id, { saleCents, expectedVersion: (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).version } as any);
    // The price changed and the register closed since: the same attempt is still the same sale.
    await price(1100);
    expect((await call("post", "sales", s.first.body).expect(201)).body).toMatchObject({ replayed: true, order: { id: s.first.id, totalCents: 4000 } });
    await price(1000);
    // Five copies at once: one sale, one stock movement, one payment.
    const before = await stockOf(p.cabo), orders = await db.salesOrder.count({ where: { orgId: org } });
    const again = { entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] };
    const copies = await Promise.all([1, 2, 3, 4, 5].map(() => call("post", "sales", again)));
    expect(copies.map((c) => c.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(copies.map((c) => c.body.order.id)).size).toBe(1);
    expect(copies.filter((c) => !c.body.replayed)).toHaveLength(1);
    expect(await db.salesOrder.count({ where: { orgId: org } })).toBe(orders + 1);
    expect(await db.posPayment.count({ where: { salesOrderId: copies[0].body.order.id } })).toBe(1);
    expect((await stockOf(p.cabo)).onHand).toBe(before.onHand - 1);
    // Another cart with a used key is refused, never mixed.
    expect((await call("post", "sales", { ...again, lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 350 }] }).expect(409)).body.message).toBeTruthy();
    await call("post", "sales", again, manager, "MANAGER").expect(409);
  });

  it("lets a supervisor close a forgotten register, only with a reason, and records who and why (Lote 7)", async () => {
    const id = (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 700 }, staff2).expect(201)).body.session.id;
    await call("post", `sessions/${id}/close`, { countedCashCents: 700 }, manager, "MANAGER").expect(400);
    await call("post", `sessions/${id}/close`, { countedCashCents: 700, notes: " x " }, manager, "MANAGER").expect(400);
    expect((await db.cashRegisterSession.findUniqueOrThrow({ where: { id } })).status).toBe("OPEN");
    const body = { countedCashCents: 650, notes: "Saiu sem fechar" };
    const both = await Promise.all([1, 2].map(() => call("post", `sessions/${id}/close`, body, manager, "MANAGER")));
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0].body).toMatchObject({ status: "CLOSED", closedByName: "Outra pessoa", cash: { expectedCents: 700, countedCents: 650, differenceCents: -50 } });
    const events = await db.auditEvent.findMany({ where: { orgId: org, entityId: id, action: "CASH_SESSION_CLOSED" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorUserId: manager, metadata: { forAnother: true, reason: "Saiu sem fechar", operatorUserId: staff2, differenceCents: -50 } });
    await call("post", `sessions/${id}/close`, body, manager, "MANAGER", foreign).expect(404);
    // A Auditoria mostra o nome de quem fechou, só dentro da empresa, e o filtro por pessoa encontra o registro.
    await db.user.create({ data: { id: manager, orgId: org, email: `${manager}@teste.local`, role: "MANAGER", active: true } });
    const person = await db.person.create({ data: { orgId: org, userId: manager, name: "Gerente fictícia", role: "MANAGER" } });
    try {
      const audit = new AuditAdminService(db as any);
      expect((await audit.listEvents({ orgId: org, entityId: id, action: "CASH_SESSION_CLOSED", actorPersonId: person.id })).data).toMatchObject([
        { actorName: "Gerente fictícia", actorPersonId: person.id, context: "Fechamento do caixa de outra pessoa: Saiu sem fechar" },
      ]);
      expect((await audit.getSummary({ orgId: org })).byActor.find((item) => item.actorPersonId === person.id)).toMatchObject({ actorName: "Gerente fictícia" });
      expect((await audit.listEvents({ orgId: foreign, actorPersonId: person.id })).data).toEqual([]);
    } finally {
      await db.person.delete({ where: { id: person.id } });
      await db.user.delete({ where: { id: manager } });
    }
  });

  it("shows the best sellers of the last 30 days first, and what is out of stock last (Lote 7)", async () => {
    const extra = await commerce.createProduct(org, { sku: "ABRACADEIRA", name: "Abraçadeira", expectedCurrency: "BRL", minQuantity: 0, costCents: 1, saleCents: 100 } as any, admin);
    await receive(extra, 5, 1);
    await commerce.createProduct(org, { sku: "AAA-SEM", name: "AAA sem saldo", expectedCurrency: "BRL", minQuantity: 0, costCents: 1, saleCents: 100 } as any, admin);
    const sold = await db.salesOrderLine.groupBy({ by: ["productId"], where: { orgId: org }, _sum: { quantity: true } });
    const units = (sku: any) => sold.find((x) => x.productId === sku.id)?._sum.quantity ?? 0;
    const skus = (await call("get", "products").expect(200)).body.map((x: any) => x.sku);
    const ranked = [p.cabo, p.fita, p.kit].sort((a, b) => units(b) - units(a));
    expect(units(ranked[0])).toBeGreaterThan(units(ranked[2]));
    expect(skus.indexOf(ranked[0].sku)).toBeLessThan(skus.indexOf(ranked[2].sku));
    expect(skus.indexOf("ABRACADEIRA")).toBe(3); // never sold: after the sold ones
    expect(skus.at(-1)).toBe("AAA-SEM");
    expect((await call("get", "products", undefined, admin, "ADMIN", foreign).expect(200)).body).toEqual([]);
  });

  it("enforces roles, ownership and tenant isolation", async () => {
    await call("get", "session", undefined, uuid(), "VIEWER").expect(403);
    await call("get", `sessions/${s.manager}`, undefined, staff).expect(404); // another operator's session
    expect((await call("get", `sessions/${s.staff}`, undefined, admin, "ADMIN").expect(200)).body.cash.differenceCents).toBe(-50);
    await call("post", `sessions/${s.manager}/close`, { countedCashCents: 0 }, staff).expect(404);
    await call("get", `sessions/${s.staff}`, undefined, admin, "ADMIN", foreign).expect(404);
    expect((await call("get", "products?q=7890000000017").expect(200)).body.map((x: any) => x.sku)).toEqual(["CABO"]);
    const kit = (await call("get", "products?q=KIT").expect(200)).body.find((x: any) => x.sku === "KIT");
    const fita = await stockOf(p.fita);
    expect(kit.available).toBe(Math.floor((fita.onHand - fita.reserved) / 2) <= (await stockOf(p.cabo)).onHand ? Math.floor((fita.onHand - fita.reserved) / 2) : kit.available);
    expect((await call("get", "products?q=CABO", undefined, admin, "ADMIN", foreign).expect(200)).body).toEqual([]);
    // POS orders remain regular sales orders for returns and reports.
    const order = await db.salesOrder.findFirstOrThrow({ where: { orgId: org, cashSessionId: s.staff }, include: { lines: true } });
    const line = order.lines.find((l) => l.productId === p.cabo.id)!;
    // Lote 7: a counter sale only comes back at the POS, together with its refund.
    const back = { entryKey: "ret-" + uuid(), reason: "Devolução fictícia", lines: [{ orderLineId: line.id, quantity: 1, condition: "SELLABLE" }] };
    await expect(sales.returnOrder(org, admin, order.id, back as any)).rejects.toThrow(/devolvida no PDV/);
    expect(await db.salesReturn.count({ where: { orgId: org } })).toBe(0);
    const abc = await sales.abc(org, { month: new Date().toISOString().slice(0, 7) } as any);
    expect(abc.rows.some((r) => r.sku === "CABO")).toBe(true);
  });

  it("links an optional active customer of the organization, with minimal lookup data (§26)", async () => {
    const ana = await db.customer.create({ data: { orgId: org, name: "Ana Fictícia", phone: "(11) 98888-1234", email: "ana@exemplo.test", cpfCnpj: "00000000000" } });
    await db.customer.create({ data: { orgId: org, name: "Ana Inativa", phone: "11 97777-0000", active: false } });
    const alien = await db.customer.create({ data: { orgId: foreign, name: "Ana Outra Empresa", phone: "11 96666-5555" } });
    expect((await call("get", "customers?q=a").expect(200)).body).toEqual([]); // at least 2 characters
    const found = (await call("get", "customers?q=ana").expect(200)).body;
    expect(found).toEqual([{ id: ana.id, name: "Ana Fictícia", phoneHint: "final 1234" }]); // no e-mail, document or inactive
    expect((await call("get", "customers?q=1234").expect(200)).body.map((c: any) => c.id)).toEqual([ana.id]);
    await call("get", "customers?q=ana", undefined, uuid(), "VIEWER").expect(403);
    const key = "sale-" + uuid();
    const body = { entryKey: key, expectedCurrency: "BRL", customerId: ana.id, lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 350 }] };
    const r = (await call("post", "sales", body).expect(201)).body;
    expect(r.order.customerId).toBe(ana.id);
    s.customerSale = r.order.id;
    await call("post", "sales", { ...body, customerId: undefined }).expect(409); // same key, other customer
    const inactive = await db.customer.findFirstOrThrow({ where: { orgId: org, active: false } });
    await sale({ customerId: inactive.id, lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 350 }] }).expect(400);
    await sale({ customerId: alien.id, lines: [{ productId: p.fita.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 350 }] }).expect(404);
  });

  it("issues a read-only non-fiscal receipt from recorded data, to the session owner or supervisors (§26)", async () => {
    const order = await db.salesOrder.findFirstOrThrow({ where: { orgId: org, cashSessionId: s.staff }, include: { lines: true } });
    const receipt = (await call("get", `sales/${order.id}/receipt`).expect(200)).body;
    expect(receipt).toMatchObject({
      receiptNumber: `PDV-${order.id.slice(0, 8).toUpperCase()}`, organizationName: org, totalCents: 4000, changeCents: 2000, customerName: null,
      notice: expect.stringMatching(/sem valor fiscal/),
    });
    expect(receipt.lines.map((l: any) => [l.sku, l.quantity])).toEqual([["CABO", 2], ["KIT", 1]]);
    expect(receipt.payments.map((x: any) => x.method).sort()).toEqual(["CASH", "PIX"]);
    expect((await call("get", `sales/${s.customerSale}/receipt`).expect(200)).body.customerName).toBe("Ana Fictícia");
    const before = await db.auditEvent.count({ where: { orgId: org } });
    await call("get", `sales/${order.id}/receipt`).expect(200); // reprint never writes
    expect(await db.auditEvent.count({ where: { orgId: org } })).toBe(before);
    await call("get", `sales/${order.id}/receipt`, undefined, staff2).expect(404); // another operator
    expect((await call("get", `sales/${order.id}/receipt`, undefined, manager, "MANAGER").expect(200)).body.orderId).toBe(order.id);
    await call("get", `sales/${order.id}/receipt`, undefined, admin, "ADMIN", foreign).expect(404);
    const internal = await db.salesOrder.findFirstOrThrow({ where: { orgId: org, channel: "INTERNAL" } });
    await call("get", `sales/${internal.id}/receipt`, undefined, admin, "ADMIN").expect(404); // only POS sales
  });

  it("keeps a single financial authority: a POS sale never gets a charge (§26)", async () => {
    const order = await db.salesOrder.findUniqueOrThrow({ where: { id: s.customerSale } });
    await expect(sales.createCharge(org, admin, order.id, { entryKey: "charge-" + uuid(), dueDate: new Date().toISOString() } as any)).rejects.toThrow(/já foi recebida no caixa/);
    await expect(db.charge.create({ data: { orgId: org, customerId: order.customerId!, salesOrderId: order.id, amountCents: order.totalCents, currency: "BRL", dueDate: new Date() } })).rejects.toThrow(/já foi recebida no caixa/);
    expect(await db.charge.count({ where: { orgId: org } })).toBe(0);
    // A charge for an internal order keeps working at the database level.
    const internal = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), customerId: order.customerId, currency: "BRL", subtotalCents: 100, totalCents: 100, actorUserId: admin } });
    const charge = await db.charge.create({ data: { orgId: org, customerId: order.customerId!, salesOrderId: internal.id, amountCents: 100, currency: "BRL", dueDate: new Date() } });
    await expect(db.$executeRaw`UPDATE "Charge" SET "salesOrderId" = ${order.id} WHERE id = ${charge.id}`).rejects.toThrow(/já foi recebida no caixa/);
  });
});
