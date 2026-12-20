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
 * ECOM-15 — tree view of the ABC by category: own values (category recorded on the sale) consolidated up the
 * CURRENT hierarchy; only roots are classified; totals reconcile with the product dimension in every metric.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.ABC_TREE_TEST_DATABASE_URL === url ? describe : describe.skip)("ABC hierarchical consolidation with isolated PostgreSQL (ECOM-15)", () => {
  let app: any, db: PrismaClient, sales: SalesOrdersService, purchases: PurchasesService, commerce: CommerceService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const cat: Record<string, any> = {};
  const p: Record<string, any> = {};
  const month = new Date().toISOString().slice(0, 7);
  const get = (path: string, tenant = org) =>
    request(app.getHttpServer()).get(`/commerce/sales-orders/${path}`).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", "ADMIN");
  const abc = (query = "", tenant = org) => get(`abc?month=${month}&dimension=category${query}`, tenant);
  const stock = async (product: any, quantity: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: product.id, quantity, unitCostCents: 400 }] } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  const sell = async (lines: Array<[any, number, number]>) => {
    const order = await sales.create(org, actor, {
      entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: lines.map(([product, quantity, unitPriceCents]) => ({ productId: product.id, quantity, unitPriceCents })),
    } as any);
    await sales.fulfill(org, actor, order.id);
    return order;
  };
  const legacySale = async (product: any, quantity: number, priceCents: number) => {
    const o = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: quantity * priceCents, totalCents: quantity * priceCents, actorUserId: actor, status: "FULFILLED", fulfilledAt: new Date() } });
    await db.$transaction([
      db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" DISABLE TRIGGER "SalesOrderLine_capture_category"'),
      db.salesOrderLine.create({ data: { orgId: org, salesOrderId: o.id, productId: product.id, sku: product.sku, name: product.name, quantity, unitPriceCents: priceCents, unitCostCents: 400, totalCents: quantity * priceCents, shippedQuantity: quantity } }),
      db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER "SalesOrderLine_capture_category"'),
    ]);
  };
  const node = (r: any, key: string) => r.tree.nodes.find((n: any) => n.categoryId === cat[key].id);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    commerce = new CommerceService(db as any);
    // Casa › Elétrica › Fios › Flexíveis › Coloridos (5 levels) + Casa › Pintura (inactive) + Jardim (root).
    let parentId: string | null = null;
    for (const [key, name] of [["casa", "Casa"], ["eletrica", "Elétrica"], ["fios", "Fios"], ["flex", "Flexíveis"], ["cores", "Coloridos"]] as const) {
      cat[key] = await db.productCategory.create({ data: { orgId: org, name, normalizedName: name.toUpperCase(), parentId } });
      parentId = cat[key].id;
    }
    cat.pintura = await db.productCategory.create({ data: { orgId: org, name: "Pintura", normalizedName: "PINTURA", parentId: cat.casa.id } });
    cat.jardim = await db.productCategory.create({ data: { orgId: org, name: "Jardim", normalizedName: "JARDIM" } });
    const product = (sku: string, categoryId?: string, costCents = 400) =>
      commerce.createProduct(org, { sku, name: sku, expectedCurrency: "BRL", minQuantity: 0, costCents, saleCents: 1000, ...(categoryId ? { categoryId } : {}) } as any, actor);
    p.casa = await product("P-CASA", cat.casa.id);
    p.cores = await product("P-CORES", cat.cores.id);
    p.fios = await product("P-FIOS", cat.fios.id);
    p.tinta = await product("P-TINTA", cat.pintura.id);
    p.mangueira = await product("P-MANGUEIRA", cat.jardim.id);
    p.avulso = await product("P-AVULSO");
    p.legado = await product("P-LEGADO", cat.fios.id);
    // Unknown cost (never informed) in a deep category.
    p.desconhecido = await db.inventoryProduct.create({ data: { orgId: org, sku: "P-DESC", name: "P-DESC", currency: "BRL", categoryId: cat.cores.id, onHand: 10 } });
    await db.productCostRevision.create({ data: { orgId: org, productId: p.desconhecido.id, costCents: 0, source: "BASELINE" } });
    for (const k of ["casa", "cores", "fios", "tinta", "mangueira", "avulso"]) await stock(p[k], 20);
    await db.productCategory.update({ where: { id: cat.pintura.id }, data: { active: false } });
    await sell([[p.casa, 1, 1000], [p.cores, 2, 1000]]); // one order, two categories in the same subtree
    await sell([[p.fios, 3, 1000], [p.desconhecido, 1, 2000]]);
    await sell([[p.tinta, 1, 500]]);
    await sell([[p.mangueira, 4, 1000]]);
    await sell([[p.avulso, 1, 700]]);
    await legacySale(p.legado, 2, 1000);
    const returned = await sell([[p.cores, 1, 1000]]);
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: returned.id } });
    await sales.returnOrder(org, actor, returned.id, { entryKey: "ret-" + uuid(), reason: "Devolução fictícia", lines: [{ orderLineId: line.id, quantity: 1, condition: "SELLABLE" }] } as any);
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
    for (const model of [
      "auditEvent", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder",
      "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "productCostRevision", "productPriceRevision",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.updateMany({ where, data: { parentId: null } });
    await db.productCategory.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("keeps the analytical view unchanged by default and rejects the tree outside the category dimension", async () => {
    const analytic = (await abc().expect(200)).body;
    expect(analytic.categoryView).toBe("analytic");
    expect(analytic.tree).toBeNull();
    expect(analytic.rows.map((r: any) => r.name).sort()).toEqual(["Casa", "Coloridos", "Fios", "Jardim", "Pintura"]);
    await get(`abc?month=${month}&categoryView=tree`).expect(400);
    await get(`abc?month=${month}&dimension=customer&categoryView=tree`).expect(400);
    await abc("&categoryView=arvore").expect(400);
  });

  it("consolidates five levels with own vs consolidated values, distinct orders and only roots classified", async () => {
    const r = (await abc("&categoryView=tree").expect(200)).body;
    expect(r.tree.nodes.map((n: any) => [n.name, n.depth])).toEqual([
      ["Casa", 0], ["Elétrica", 1], ["Fios", 2], ["Flexíveis", 3], ["Coloridos", 4], ["Pintura", 1], ["Jardim", 0],
    ]);
    // Casa own 1000; Coloridos own 2000 (2 sold, 1 of 1 returned → net 2) + 2000 unknown-cost; Fios 3000 + legacy 2000.
    expect(node(r, "cores").own).toMatchObject({ revenueCents: 4000, quantity: 3, unknownCostRevenueCents: 2000, unknownCostLines: 1 });
    expect(node(r, "fios").own).toMatchObject({ revenueCents: 5000, estimatedRevenueCents: 2000 });
    expect(node(r, "fios").consolidated).toMatchObject({ revenueCents: 9000, quantity: 8 });
    expect(node(r, "casa").consolidated).toMatchObject({ revenueCents: 10500, quantity: 10, orders: 5, unknownCostRevenueCents: 2000, estimatedRevenueCents: 2000 });
    expect(node(r, "pintura")).toMatchObject({ active: false, depth: 1 });
    // Only roots are rows (classified); their sum + outside buckets = product totals in every metric.
    expect(r.rows.map((x: any) => [x.name, x.abcClass, x.value])).toEqual([["Casa", "A", 10500], ["Jardim", "A", 4000]]); // cumulative before Jardim is 72% < 80%
    expect(r.rows[0].marginComplete).toBe(false);
    expect(r.reconciliation).toMatchObject({ matches: true, hierarchyMatches: true });
    expect(r.unidentified.name).toBe(UNCATEGORIZED_LABEL);
    expect(r.tree.policy).toMatch(/hierarquia ATUAL/);
    for (const metric of ["revenue", "quantity", "margin"]) {
      for (const legacyPolicy of ["current", "separate"]) {
        const m = (await abc(`&categoryView=tree&metric=${metric}&legacyPolicy=${legacyPolicy}`).expect(200)).body;
        expect([metric, legacyPolicy, m.reconciliation.matches, m.reconciliation.hierarchyMatches]).toEqual([metric, legacyPolicy, true, true]);
        const own = m.tree.nodes.reduce((n: number, x: any) => n + x.own.value, 0);
        expect(m.rows.reduce((n: number, x: any) => n + x.value, 0)).toBe(own);
      }
    }
    const separate = (await abc("&categoryView=tree&legacyPolicy=separate").expect(200)).body;
    expect(node(separate, "fios").own).toMatchObject({ revenueCents: 3000, estimatedRevenueCents: 0 });
    expect(separate.legacyUnclassified).toMatchObject({ name: LEGACY_UNCATEGORIZED_LABEL, revenueCents: 2000 });
    const margin = (await abc("&categoryView=tree&metric=margin").expect(200)).body;
    expect(node(margin, "cores").own.marginCents).toBe(1200); // unknown-cost line left out, never as price − 0
  });

  it("follows the current hierarchy after a reorganization without rewriting the recorded category", async () => {
    await db.productCategory.update({ where: { id: cat.flex.id }, data: { parentId: cat.jardim.id } });
    try {
      const r = (await abc("&categoryView=tree").expect(200)).body;
      expect(node(r, "flex").depth).toBe(1);
      expect(r.rows.map((x: any) => [x.name, x.value])).toEqual([["Casa", 6500], ["Jardim", 8000]].sort((a: any, b: any) => b[1] - a[1]));
      expect(node(r, "cores").own.revenueCents).toBe(4000); // still recorded on Coloridos
      expect(r.reconciliation).toMatchObject({ matches: true, hierarchyMatches: true });
    } finally {
      await db.productCategory.update({ where: { id: cat.flex.id }, data: { parentId: cat.fios.id } });
    }
  });

  it("exports the tree as CSV identifying the mode and keeps the analytical CSV contract", async () => {
    const tree = (await get(`abc/export?month=${month}&dimension=category&categoryView=tree`).expect(200)).body;
    expect(tree.filename).toBe(`curva-abc-categorias-arvore-${month}-revenue.csv`);
    const lines = tree.csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toMatch(/^visao;posicao;classe;nivel;categoria;categoria_pai;situacao;quantidade_propria/);
    expect(lines.find((l: string) => l.includes(";Coloridos;"))).toMatch(/^arvore \(hierarquia atual\);;;5;Coloridos;Flexíveis;ativa;3;40,00;/);
    expect(lines.find((l: string) => l.includes(";Pintura;"))).toMatch(/;inativa;/);
    expect(lines.some((l: string) => l.includes(UNCATEGORIZED_LABEL))).toBe(true);
    const analytic = (await get(`abc/export?month=${month}&dimension=category`).expect(200)).body;
    expect(analytic.filename).toBe(`curva-abc-categorias-${month}-revenue.csv`);
    expect(analytic.csv.replace(/^﻿/, "").split("\r\n")[0]).toMatch(/^posicao;classe;categoria;/);
  });

  it("is isolated per organization", async () => {
    const other = (await abc("&categoryView=tree", foreign).expect(200)).body;
    expect(other.tree.nodes).toEqual([]);
    expect(other.rows).toEqual([]);
  });
});
