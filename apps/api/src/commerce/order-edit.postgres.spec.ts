import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrderEditController, SalesOrderEditService } from "./order-edit";
import { SalesOrdersService } from "./sales-orders";
import { CommerceService } from "./commerce.service";
import { PurchasesService } from "./purchases";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.ORDER_EDIT_TEST_DATABASE_URL === url ? describe : describe.skip)("Open sales order edition with isolated PostgreSQL (ECOM-07)", () => {
  let app: any, db: PrismaClient, sales: SalesOrdersService, edits: SalesOrderEditService, commerce: CommerceService, purchases: PurchasesService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const call = (path: string, body: object, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).post("/commerce/sales-orders/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role).send(body);
  const receive = async (target: any, quantity: number, unitCostCents: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: target.id, quantity, unitCostCents }] } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  const newOrder = () =>
    sales.create(org, actor, {
      entryKey: "so-" + uuid(), expectedCurrency: "BRL", notes: "Entrega fictícia",
      lines: [{ productId: p.cabo.id, quantity: 2, unitPriceCents: 1000 }, { productId: p.kit.id, quantity: 1 }],
    } as any);
  const lines = (orderId: string) => db.salesOrderLine.findMany({ where: { salesOrderId: orderId }, orderBy: { sku: "asc" } });
  const reservedOf = async (productId: string) => (await db.inventoryProduct.findUniqueOrThrow({ where: { id: productId } })).reservedQuantity;
  /** Invariant: each product's reservedQuantity equals the sum of its active reservations. */
  const expectConsistent = async () => {
    for (const product of [p.cabo, p.plugue, p.novo]) {
      const sum = await db.stockReservation.aggregate({ where: { orgId: org, productId: product.id, releasedAt: null, consumedAt: null }, _sum: { quantity: true } });
      expect(await reservedOf(product.id)).toBe(sum._sum.quantity ?? 0);
    }
  };
  const edit = { cabo4: () => ({ productId: p.cabo.id, quantity: 4 }), novo1: () => ({ productId: p.novo.id, quantity: 1 }) };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    sales = new SalesOrdersService(db as any, {} as any);
    edits = new SalesOrderEditService(db as any, sales);
    commerce = new CommerceService(db as any);
    purchases = new PurchasesService(db as any);
    p.eletrica = await db.productCategory.create({ data: { orgId: org, name: "Elétrica", normalizedName: "ELETRICA" } });
    p.cabo = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000, categoryId: p.eletrica.id } as any, actor);
    p.plugue = await commerce.createProduct(org, { sku: "PLUGUE", name: "Plugue", expectedCurrency: "BRL", minQuantity: 0, costCents: 150, saleCents: 500 } as any, actor);
    p.novo = await commerce.createProduct(org, { sku: "NOVO", name: "Novo", expectedCurrency: "BRL", minQuantity: 0, costCents: 700, saleCents: 1500 } as any, actor);
    p.inativo = await commerce.createProduct(org, { sku: "INATIVO", name: "Inativo", expectedCurrency: "BRL", minQuantity: 0, costCents: 1, saleCents: 1 } as any, actor);
    await db.inventoryProduct.update({ where: { id: p.inativo.id }, data: { active: false } });
    await receive(p.cabo, 12, 400);
    await receive(p.plugue, 5, 150);
    await receive(p.novo, 3, 700);
    p.kit = await commerce.createKit(org, { sku: "KIT", name: "Kit", expectedCurrency: "BRL", saleCents: 2600, components: [{ sku: "CABO", quantity: 2 }, { sku: "PLUGUE", quantity: 1 }] } as any, actor);
    p.customer = await db.customer.create({ data: { orgId: org, name: "Cliente Fictício", phone: "11900000999" } });
    const module = await Test.createTestingModule({
      controllers: [SalesOrderEditController],
      providers: [SalesOrderEditService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
      "auditEvent", "salesOrderEdit", "stockMovement", "shipmentLine", "shipment", "stockReservation", "charge", "salesOrderLine", "salesOrder",
      "productCostRevision", "productPriceRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier",
      "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent", "customer",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("previews line, stock and total impact without writing anything", async () => {
    p.order = await newOrder();
    const before = { cabo: await reservedOf(p.cabo.id), plugue: await reservedOf(p.plugue.id) };
    const plan = (await call(`${p.order.id}/edit/preview`, { expectedVersion: 0, lines: [edit.cabo4(), edit.novo1()], discountCents: 500 }).expect(201)).body;
    expect(plan).toMatchObject({ editable: true, blockers: [], changed: true, version: 0 });
    expect(plan.lines.map((l: any) => [l.sku, l.change, l.quantityBefore, l.quantityAfter])).toEqual([["CABO", "CHANGED", 2, 4], ["KIT", "REMOVED", 1, null], ["NOVO", "ADDED", null, 1]]);
    // CABO: 2 direct + 2 via kit = 4 before, 4 after → no change; PLUGUE released; NOVO reserved.
    expect(plan.stock.map((s: any) => [s.sku, s.reservedBefore, s.reservedAfter, s.delta, s.sufficient])).toEqual([["NOVO", 0, 1, 1, true], ["PLUGUE", 1, 0, -1, true]]);
    expect(plan.totals).toEqual({
      before: { subtotalCents: 4600, discountCents: 0, shippingCents: 0, totalCents: 4600 },
      after: { subtotalCents: 5500, discountCents: 500, shippingCents: 0, totalCents: 5000 },
    });
    expect({ cabo: await reservedOf(p.cabo.id), plugue: await reservedOf(p.plugue.id) }).toEqual(before);
    expect(await db.salesOrderEdit.count({ where: { orgId: org } })).toBe(0);
  });

  it("applies atomically: snapshots preserved on kept lines, new lines captured, reservations adjusted, audited and idempotent", async () => {
    const caboLine = (await lines(p.order.id)).find((l) => l.sku === "CABO")!;
    // The cost of the cable changes after the sale: the kept line must keep its original snapshot.
    await receive(p.cabo, 12, 1600);
    const body = { expectedVersion: 0, entryKey: "edit-" + uuid(), lines: [{ ...edit.cabo4(), unitPriceCents: 900 }, edit.novo1()], discountCents: 500, notes: "" };
    const edited = (await call(`${p.order.id}/edit`, body).expect(201)).body;
    expect(edited).toMatchObject({ version: 1, subtotalCents: 5100, discountCents: 500, totalCents: 4600, notes: null });
    const after = await lines(p.order.id);
    expect(after.map((l) => [l.sku, l.quantity, l.unitPriceCents, l.totalCents])).toEqual([["CABO", 4, 900, 3600], ["NOVO", 1, 1500, 1500]]);
    const cabo = after.find((l) => l.sku === "CABO")!;
    expect([cabo.id, cabo.unitCostCents, cabo.unitCostKnown, cabo.categoryId]).toEqual([caboLine.id, 400, true, p.eletrica.id]);
    expect(after.find((l) => l.sku === "NOVO")).toMatchObject({ unitCostCents: 700, unitCostKnown: true, categoryCaptured: true, categoryId: null });
    expect(await reservedOf(p.novo.id)).toBe(1);
    expect(await reservedOf(p.plugue.id)).toBe(0);
    await expectConsistent();
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.order.id, action: "SALES_ORDER_UPDATED" } });
    expect((audit.metadata as any).lines.map((l: any) => l.change).sort()).toEqual(["ADDED", "CHANGED", "REMOVED"]);
    // Same key and body: same result, nothing duplicated. Same key, other body: refused.
    const reservations = await db.stockReservation.count({ where: { orgId: org } });
    expect((await call(`${p.order.id}/edit`, body).expect(201)).body.version).toBe(1);
    expect(await db.stockReservation.count({ where: { orgId: org } })).toBe(reservations);
    expect(await db.salesOrderEdit.count({ where: { orgId: org, salesOrderId: p.order.id } })).toBe(1);
    await call(`${p.order.id}/edit`, { ...body, discountCents: 0 }).expect(409);
  });

  it("refuses stale versions, missing stock (with full rollback), inactive products and invalid discounts", async () => {
    await call(`${p.order.id}/edit`, { expectedVersion: 0, entryKey: "edit-" + uuid(), lines: [edit.cabo4()] }).expect(409);
    const snapshot = { lines: await lines(p.order.id), novo: await reservedOf(p.novo.id), cabo: await reservedOf(p.cabo.id) };
    const tooMuch = await call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [{ productId: p.cabo.id, quantity: 2 }, { productId: p.novo.id, quantity: 9 }] }).expect(409);
    expect(tooMuch.body.message).toMatch(/insuficiente para NOVO/);
    expect({ lines: await lines(p.order.id), novo: await reservedOf(p.novo.id), cabo: await reservedOf(p.cabo.id) }).toEqual(snapshot);
    await call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [edit.cabo4(), { productId: p.inativo.id, quantity: 1 }] }).expect(409);
    await call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [edit.cabo4()], discountCents: 999999 }).expect(400);
    await call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [edit.cabo4(), edit.cabo4()] }).expect(400);
    await call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [{ productId: p.cabo.id, quantity: 4, unitPriceCents: 900 }, edit.novo1()] }).expect(400); // no change
    await expectConsistent();
  });

  it("serializes concurrent edits on the same version: one wins, the other changes nothing", async () => {
    const attempts = await Promise.all([3, 5].map((quantity) =>
      call(`${p.order.id}/edit`, { expectedVersion: 1, entryKey: "edit-" + uuid(), lines: [{ productId: p.cabo.id, quantity }, edit.novo1()] }),
    ));
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = attempts.find((r) => r.status === 201)!.body;
    expect(winner.version).toBe(2);
    expect((await lines(p.order.id)).find((l) => l.sku === "CABO")!.quantity).toBe(winner.lines.find((l: any) => l.sku === "CABO").quantity);
    await expectConsistent();
  });

  it("blocks edits after shipment, with an active charge, or when fulfilled or cancelled", async () => {
    const shipped = await newOrder();
    const caboLine = shipped.lines.find((l: any) => l.sku === "CABO");
    await sales.ship(org, actor, shipped.id, { entryKey: "ship-" + uuid(), lines: [{ orderLineId: caboLine.id, quantity: 1 }] } as any);
    expect((await call(`${shipped.id}/edit/preview`, { expectedVersion: 0, lines: [edit.cabo4()] }).expect(201)).body.blockers.join()).toMatch(/envio/);
    await call(`${shipped.id}/edit`, { expectedVersion: 0, entryKey: "edit-" + uuid(), lines: [edit.cabo4()] }).expect(409);
    const charged = await newOrder();
    await db.charge.create({ data: { orgId: org, customerId: p.customer.id, salesOrderId: charged.id, amountCents: charged.totalCents, dueDate: new Date() } });
    expect((await call(`${charged.id}/edit/preview`, { expectedVersion: 0, lines: [edit.cabo4()] }).expect(201)).body.blockers.join()).toMatch(/cobrança/);
    const canceled = await newOrder();
    await sales.cancel(org, actor, canceled.id, { reason: "Teste fictício" } as any);
    await call(`${canceled.id}/edit`, { expectedVersion: 0, entryKey: "edit-" + uuid(), lines: [edit.cabo4()] }).expect(409);
    const fulfilled = await newOrder();
    await sales.fulfill(org, actor, fulfilled.id);
    expect((await call(`${fulfilled.id}/edit/preview`, { expectedVersion: 0, lines: [edit.cabo4()] }).expect(201)).body.blockers.join()).toMatch(/concluído/);
    await expectConsistent();
  });

  it("is ADMIN-only and isolated per organization", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      await call(`${p.order.id}/edit/preview`, { expectedVersion: 2, lines: [edit.cabo4()] }, role).expect(403);
    }
    await call(`${p.order.id}/edit/preview`, { expectedVersion: 2, lines: [edit.cabo4()] }, "ADMIN", foreign).expect(404);
    await call(`${p.order.id}/edit`, { expectedVersion: 2, entryKey: "edit-" + uuid(), lines: [edit.cabo4()] }, "ADMIN", foreign).expect(404);
    // A foreign product cannot enter the order.
    const alien = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "ALIEN", name: "Alien", currency: "BRL" } });
    await call(`${p.order.id}/edit`, { expectedVersion: 2, entryKey: "edit-" + uuid(), lines: [edit.cabo4(), { productId: alien.id, quantity: 1 }] }).expect(400);
    await call(`${p.order.id}/edit`, { expectedVersion: 2, entryKey: "edit-" + uuid(), lines: [edit.cabo4()], orgId: foreign }).expect(400);
  });
});
