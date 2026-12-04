import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { LEGACY_UNCATEGORIZED_LABEL, SalesOrdersController, SalesOrdersService, UNCATEGORIZED_LABEL } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { CommerceService } from "./commerce.service";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

/**
 * ECOM-15 — category recorded on the sale line. History must survive recategorization; sales recorded before the
 * snapshot existed ("legacy") must never be confused with new sales of products without category.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.CATEGORY_SNAPSHOT_TEST_DATABASE_URL === url ? describe : describe.skip)("Category snapshot on sales lines with isolated PostgreSQL (ECOM-15)", () => {
  let app: any, db: PrismaClient, sales: SalesOrdersService, purchases: PurchasesService, commerce: CommerceService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const cat: Record<string, any> = {};
  const p: Record<string, any> = {};
  const month = new Date().toISOString().slice(0, 7);
  const abc = (query = "", tenant = org) =>
    request(app.getHttpServer())
      .get(`/commerce/sales-orders/abc?month=${month}&dimension=category${query}`)
      .set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", "ADMIN");
  /** Real path: receipt for stock, sales order with reservation, fulfillment. */
  const sell = async (product: any, quantity: number, saleCents = 1000) => {
    const supplier = await db.supplier.upsert({
      where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" },
    });
    const po = await purchases.create(org, actor, {
      entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: product.id, quantity, unitCostCents: 400 }],
    } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
    const order = await sales.create(org, actor, {
      entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: product.id, quantity, unitPriceCents: saleCents }],
    } as any);
    await sales.fulfill(org, actor, order.id);
    return db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: order.id } });
  };
  /** A sale recorded before the snapshot existed: inserted with the capture trigger disabled, as in the migration. */
  const legacySale = async (product: any, quantity: number, priceCents = 1000) => {
    const o = await db.salesOrder.create({
      data: {
        orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: quantity * priceCents, totalCents: quantity * priceCents,
        actorUserId: actor, status: "FULFILLED", fulfilledAt: new Date(),
      },
    });
    await db.$transaction([
      db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" DISABLE TRIGGER "SalesOrderLine_capture_category"'),
      db.salesOrderLine.create({
        data: {
          orgId: org, salesOrderId: o.id, productId: product.id, sku: product.sku, name: product.name, quantity,
          unitPriceCents: priceCents, unitCostCents: 400, totalCents: quantity * priceCents, shippedQuantity: quantity,
        },
      }),
      db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER "SalesOrderLine_capture_category"'),
    ]);
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })),
    });
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    commerce = new CommerceService(db as any);
    for (const [key, name] of [["eletrica", "Material elétrico"], ["luz", "Iluminação"]] as const) {
      cat[key] = await db.productCategory.create({ data: { orgId: org, name, normalizedName: name.toUpperCase() } });
    }
    p.cabo = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000, categoryId: cat.eletrica.id } as any, actor);
    p.avulso = await commerce.createProduct(org, { sku: "AVULSO", name: "Avulso", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 } as any, actor);
    p.antigo = await commerce.createProduct(org, { sku: "ANTIGO", name: "Antigo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 } as any, actor);
    const parent = await commerce.createProduct(org, { kind: "PARENT", sku: "LUMINARIA", name: "Luminária", expectedCurrency: "BRL", minQuantity: 0, costCents: 0, saleCents: 0, categoryId: cat.luz.id } as any, actor);
    p.variante = await commerce.createProduct(org, { kind: "VARIANT", parentSku: "LUMINARIA", variant: "110V", sku: "LUMINARIA-110", name: "Luminária 110V", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 } as any, actor);
    p.parent = parent;
    const module = await Test.createTestingModule({
      controllers: [SalesOrdersController],
      providers: [SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    await db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER "SalesOrderLine_capture_category"');
    await db.auditEvent.deleteMany({ where });
    await db.stockMovement.deleteMany({ where });
    await db.shipmentLine.deleteMany({ where });
    await db.shipment.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.purchaseReceiptLine.deleteMany({ where });
    await db.purchaseReceipt.deleteMany({ where });
    await db.purchaseOrderLine.deleteMany({ where });
    await db.purchaseOrder.deleteMany({ where });
    await db.supplierProduct.deleteMany({ where });
    await db.supplier.deleteMany({ where });
    await db.productCostRevision.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("records the effective category on every new sale line (variant inherits the parent) and keeps it immutable", async () => {
    const cabo = await sell(p.cabo, 3);
    expect(cabo).toMatchObject({ categoryCaptured: true, categoryId: cat.eletrica.id });
    const variante = await sell(p.variante, 1, 2000);
    expect(variante).toMatchObject({ categoryCaptured: true, categoryId: cat.luz.id });
    const avulso = await sell(p.avulso, 1, 500);
    // New sale of a product without category: snapshot taken, category empty — not a legacy sale.
    expect(avulso).toMatchObject({ categoryCaptured: true, categoryId: null });
    await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "categoryId" = ${cat.luz.id} WHERE id = ${cabo.id}`).rejects.toThrow(/não pode ser alterada/);
    await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "categoryCaptured" = false, "categoryId" = NULL WHERE id = ${avulso.id}`).rejects.toThrow(/não pode ser alterada/);
    // Shipping/return updates on the same line keep working.
    await db.$executeRaw`UPDATE "SalesOrderLine" SET "returnedQuantity" = 0 WHERE id = ${cabo.id}`;
  });

  it("ignores a category sent by the application and refuses a legacy line carrying a category", async () => {
    const o = await db.salesOrder.create({
      data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor, status: "CANCELED", canceledAt: new Date() },
    });
    const forged = await db.salesOrderLine.create({
      data: {
        orgId: org, salesOrderId: o.id, productId: p.avulso.id, sku: "AVULSO", name: "Avulso", quantity: 1, unitPriceCents: 0,
        unitCostCents: 0, totalCents: 0, categoryId: cat.luz.id, categoryCaptured: false,
      },
    });
    expect(forged).toMatchObject({ categoryCaptured: true, categoryId: null });
    await db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" DISABLE TRIGGER "SalesOrderLine_capture_category"');
    try {
      await expect(db.$executeRaw`
        INSERT INTO "SalesOrderLine" (id, "orgId", "salesOrderId", "productId", sku, name, quantity, "unitPriceCents", "unitCostCents", "totalCents", "categoryId", "categoryCaptured")
        VALUES (${uuid()}, ${org}, ${o.id}, ${p.cabo.id}, 'CABO', 'Cabo', 1, 0, 0, 0, ${cat.luz.id}, false)`).rejects.toThrow(/category_snapshot_check/);
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER "SalesOrderLine_capture_category"');
    }
  });

  it("keeps past sales in the category of the time after the product is recategorized", async () => {
    await db.inventoryProduct.update({ where: { id: p.cabo.id }, data: { categoryId: cat.luz.id } });
    const after = await sell(p.cabo, 1);
    expect(after.categoryId).toBe(cat.luz.id);
    const r = (await abc().expect(200)).body;
    const byName = Object.fromEntries(r.rows.map((x: any) => [x.name, x]));
    // Elétrica keeps the 3 cables sold before; Iluminação has the variant (2000) + the new cable (1000).
    expect(byName["Material elétrico"]).toMatchObject({ revenueCents: 3000, quantity: 3, estimated: null });
    expect(byName["Iluminação"]).toMatchObject({ revenueCents: 3000, quantity: 2, estimated: null });
    expect(r.unidentified).toMatchObject({ name: UNCATEGORIZED_LABEL, revenueCents: 500 });
    expect(r.legacy).toBeNull();
    expect(r.legacyUnclassified).toBeNull();
    expect(r.reconciliation.matches).toBe(true);
  });

  it("separates legacy sales without snapshot from new sales without category, with both policies", async () => {
    await legacySale(p.cabo, 2, 1000); // legacy, product now in Iluminação → estimated there
    await legacySale(p.antigo, 4, 250); // legacy, product without category today
    const lines = await db.salesOrderLine.findMany({ where: { orgId: org, categoryCaptured: false } });
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.categoryId === null)).toBe(true);

    const current = (await abc().expect(200)).body;
    const luz = current.rows.find((x: any) => x.name === "Iluminação");
    expect(luz).toMatchObject({ revenueCents: 5000, estimated: { revenueCents: 2000, quantity: 2, orders: 1 } });
    expect(current.rows.find((x: any) => x.name === "Material elétrico").estimated).toBeNull();
    expect(current.unidentified).toMatchObject({ name: UNCATEGORIZED_LABEL, revenueCents: 500 });
    expect(current.legacyUnclassified).toMatchObject({ name: LEGACY_UNCATEGORIZED_LABEL, revenueCents: 1000, quantity: 4 });
    expect(current.legacy).toMatchObject({ policy: "current", orders: 2, revenueCents: 3000 });
    expect(current.reconciliation.matches).toBe(true);
    expect(current.reconciliation.policy).toMatch(/gravada na data da venda/);
    expect(current.reconciliation.policy).toMatch(/estimadas/);

    const separate = (await abc("&legacyPolicy=separate").expect(200)).body;
    expect(separate.rows.find((x: any) => x.name === "Iluminação")).toMatchObject({ revenueCents: 3000, estimated: null });
    expect(separate.legacyUnclassified).toMatchObject({ name: LEGACY_UNCATEGORIZED_LABEL, revenueCents: 3000, orders: 2 });
    expect(separate.unidentified.revenueCents).toBe(500);
    expect(separate.grandTotal).toBe(current.grandTotal);
    for (const metric of ["quantity", "margin"]) {
      for (const policy of ["current", "separate"]) {
        expect((await abc(`&metric=${metric}&legacyPolicy=${policy}`).expect(200)).body.reconciliation.matches).toBe(true);
      }
    }
    await abc("&legacyPolicy=guess").expect(400);

    const csv = (await request(app.getHttpServer())
      .get(`/commerce/sales-orders/abc/export?month=${month}&dimension=category`)
      .set("x-test-actor", actor).set("x-test-org", org).set("x-test-role", "ADMIN")
      .expect(200)).body.csv.replace(/^﻿/, "").split("\r\n");
    expect(csv[0]).toMatch(/;faturamento_estimado_categoria_atual;margem_completa;faturamento_custo_desconhecido$/);
    expect(csv.find((l: string) => l.includes(";Iluminação;"))).toMatch(/;20,00;sim;0,00$/);
    expect(csv).toContain(`;sem classe;${UNCATEGORIZED_LABEL};1;1;5,00;1,00;;;;sim;0,00`);
    expect(csv).toContain(`;sem classe;${LEGACY_UNCATEGORIZED_LABEL};1;4;10,00;'-6,00;;;;sim;0,00`);
    // Another organization sees nothing of this history.
    const other = (await abc("", foreign).expect(200)).body;
    expect([other.rows, other.unidentified, other.legacy, other.legacyUnclassified]).toEqual([[], null, null, null]);
  });
});
