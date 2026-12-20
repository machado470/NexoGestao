import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrdersController, SalesOrdersService, UNIDENTIFIED_CUSTOMER_LABEL } from "./sales-orders";
import { ProductCatalogService } from "./product-catalog";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.ABC_CUSTOMER_TEST_DATABASE_URL === url ? describe : describe.skip)("ABC curve by customer with isolated PostgreSQL (ECOM-15)", () => {
  let app: any, db: PrismaClient, service: SalesOrdersService;
  const org = uuid(), foreign = uuid(), perf = uuid(), actor = uuid();
  const month = "2026-11";
  const inMonth = (day: number) => new Date(`2026-11-${String(day).padStart(2, "0")}T15:00:00Z`);
  const c: Record<string, any> = {};
  const p: Record<string, any> = {};
  const api = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/sales-orders/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  /** Creates a fulfilled (or other status) order directly, respecting every CHECK of the model. */
  const order = async (
    orgId: string,
    customerId: string | null,
    lines: Array<{ product: any; quantity: number; price: number; cost: number; returned?: number }>,
    extra: Record<string, unknown> = {},
  ) => {
    const subtotal = lines.reduce((n, l) => n + l.quantity * l.price, 0);
    const status = (extra.status as string) ?? "FULFILLED";
    const o = await db.salesOrder.create({
      data: {
        orgId, customerId, entryKey: uuid(), currency: "BRL", subtotalCents: subtotal, totalCents: subtotal, actorUserId: actor,
        status: status as any,
        fulfilledAt: status === "FULFILLED" ? ((extra.fulfilledAt as Date) ?? inMonth(10)) : null,
        canceledAt: status === "CANCELED" ? inMonth(10) : null,
        ...(extra.currency ? { currency: extra.currency as string } : {}),
      },
    });
    await db.salesOrderLine.createMany({
      data: lines.map((l) => ({
        orgId, salesOrderId: o.id, productId: l.product.id, sku: l.product.sku, name: l.product.name, quantity: l.quantity,
        unitPriceCents: l.price, unitCostCents: l.cost, totalCents: l.quantity * l.price,
        shippedQuantity: status === "FULFILLED" ? l.quantity : 0, returnedQuantity: l.returned ?? 0,
      })),
    });
    return o;
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [org, foreign, perf].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })),
    });
    p.cable = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL", costCents: 400 } });
    p.plug = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL", costCents: 100 } });
    c.ana = await db.customer.create({ data: { orgId: org, name: "Ana Fictícia", phone: "11900000101" } });
    c.bia = await db.customer.create({ data: { orgId: org, name: "Bia Fictícia", phone: "11900000102" } });
    c.caio = await db.customer.create({ data: { orgId: org, name: "Caio Fictício", phone: "11900000103" } });
    // Ana: 2 orders (R$ 70 + R$ 10, one unit returned → net 60 + 10).
    await order(org, c.ana.id, [{ product: p.cable, quantity: 3, price: 1000, cost: 400 }, { product: p.plug, quantity: 2, price: 500, cost: 100, returned: 0 }]);
    await order(org, c.ana.id, [{ product: p.cable, quantity: 1, price: 1000, cost: 400 }], { fulfilledAt: inMonth(20) });
    // Bia: R$ 20, one plug fully returned out of 2 → net R$ 15? (cable 1×1000 + plug 2×500 with 1 returned → 1000 + 500).
    await order(org, c.bia.id, [{ product: p.cable, quantity: 1, price: 1000, cost: 400 }, { product: p.plug, quantity: 2, price: 500, cost: 100, returned: 1 }]);
    // Caio: only a returned sale → zero net, no class.
    await order(org, c.caio.id, [{ product: p.plug, quantity: 1, price: 500, cost: 100, returned: 1 }]);
    // Without customer: R$ 5,00.
    await order(org, null, [{ product: p.plug, quantity: 1, price: 500, cost: 100 }]);
    // Excluded: open, cancelled, other currency, previous month.
    await order(org, c.bia.id, [{ product: p.cable, quantity: 9, price: 1000, cost: 400 }], { status: "OPEN" });
    await order(org, c.bia.id, [{ product: p.cable, quantity: 9, price: 1000, cost: 400 }], { status: "CANCELED" });
    await order(org, c.bia.id, [{ product: p.cable, quantity: 9, price: 1000, cost: 400 }], { currency: "USD" });
    await order(org, c.bia.id, [{ product: p.cable, quantity: 9, price: 1000, cost: 400 }], { fulfilledAt: new Date("2026-10-15T15:00:00Z") });
    // Foreign tenant with a customer of the same name.
    const fp = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "CABO", name: "Cabo", currency: "BRL" } });
    const fc = await db.customer.create({ data: { orgId: foreign, name: "Ana Fictícia", phone: "11900000101" } });
    await order(foreign, fc.id, [{ product: fp, quantity: 100, price: 1000, cost: 1 }]);
    service = new SalesOrdersService(db as any, {} as any);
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
    const where = { orgId: { in: [org, foreign, perf] } };
    await db.auditEvent.deleteMany({ where });
    await db.productCostRevision.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign, perf] } } });
    await db.$disconnect();
  });

  it("classifies customers with the same algorithm, keeps unidentified sales explicit and reconciles with products", async () => {
    const r = await service.abc(org, { month, metric: "revenue", dimension: "customer" });
    // Ana 4000+1000=5000? cable 3×1000 + plug 2×500 = 4000, plus 1000 → 5000; Bia 1000 + 500 = 1500; Caio 0.
    expect(r.rows.map((x) => [x.name, x.value, x.abcClass, x.orders])).toEqual([
      ["Ana Fictícia", 5000, "A", 2],
      ["Bia Fictícia", 1500, "A", 1], // crosses 80% from 76.9% → stays in A (documented boundary policy)
      ["Caio Fictício", 0, null, 1],
    ]);
    expect(r.unidentified).toMatchObject({ name: UNIDENTIFIED_CUSTOMER_LABEL, orders: 1, value: 500, revenueCents: 500 });
    expect(r.total).toBe(6500); // classification total: identified customers only
    expect(r.grandTotal).toBe(7000); // all shipped sales, identical to the product dimension
    expect(r.reconciliation!.matches).toBe(true);
    const product = await service.abc(org, { month, metric: "revenue" });
    expect(product.grandTotal).toBe(7000);
    expect(product.rows.map((x) => [x.sku, x.value])).toEqual([["CABO", 5000], ["PLUGUE", 2000]]);
    for (const metric of ["quantity", "margin"] as const) {
      const byCustomer = await service.abc(org, { month, metric, dimension: "customer" });
      const byProduct = await service.abc(org, { month, metric });
      expect(byCustomer.reconciliation!.matches).toBe(true);
      expect(byCustomer.grandTotal).toBe(byProduct.grandTotal);
      const summed = byCustomer.rows.reduce((n, x) => n + x.value, 0) + (byCustomer.unidentified?.value ?? 0);
      expect(summed).toBe(byProduct.rows.reduce((n, x) => n + x.value, 0));
    }
    // Thresholds are honored: with A = 50% Bia stays out of A.
    expect((await service.abc(org, { month, dimension: "customer", aPct: 50, bPct: 90 })).rows[1].abcClass).toBe("B");
  });

  it("preserves historical cost: editing the product cost does not change past margins", async () => {
    const before = await service.abc(org, { month, metric: "margin", dimension: "customer" });
    await new ProductCatalogService(db as any).update(org, actor, p.cable.id, { expectedVersion: 0, costCents: 9000 } as any);
    const after = await service.abc(org, { month, metric: "margin", dimension: "customer" });
    expect(after.rows.map((x) => x.value)).toEqual(before.rows.map((x) => x.value));
    expect(after.rows[0].value).toBe(5000 - (4 * 400 + 2 * 100));
  });

  it("exports CSV for the selected dimension, guards access and isolates tenants", async () => {
    const file = (await api(`abc/export?month=${month}&dimension=customer`).expect(200)).body;
    expect(file.filename).toBe(`curva-abc-clientes-${month}-revenue.csv`);
    const rows = file.csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(rows[0]).toBe("posicao;classe;cliente;pedidos;quantidade_liquida;faturamento_liquido;margem;participacao_pct;acumulado_pct;margem_completa;faturamento_custo_desconhecido");
    expect(rows[1]).toBe("1;A;Ana Fictícia;2;6;50,00;32,00;76,92;76,92;sim;0,00");
    expect(rows.at(-1)).toBe(`;sem classe;${UNIDENTIFIED_CUSTOMER_LABEL};1;1;5,00;4,00;;;sim;0,00`);
    const productCsv = (await api(`abc/export?month=${month}`).expect(200)).body;
    expect(productCsv.filename).toBe(`curva-abc-${month}-revenue.csv`);
    expect(productCsv.csv.replace(/^﻿/, "").split("\r\n")[0]).toContain("sku;produto");
    await api(`abc?month=${month}&dimension=supplier`).expect(400);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api(`abc?month=${month}&dimension=customer`, role).expect(403);
    const foreignView = (await api(`abc?month=${month}&dimension=customer`, "ADMIN", foreign).expect(200)).body;
    expect(foreignView.rows).toHaveLength(1);
    expect(foreignView.grandTotal).toBe(100000);
    expect((await api(`abc?month=${month}&dimension=customer`).expect(200)).body.rows.every((x: any) => x.value <= 5000)).toBe(true);
  });

  it("aggregates thousands of lines quickly in SQL (performance)", async () => {
    const products = await Promise.all(
      Array.from({ length: 20 }, (_, i) => db.inventoryProduct.create({ data: { orgId: perf, sku: `P${i}`, name: `Produto ${i}`, currency: "BRL" } })),
    );
    await db.customer.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({ orgId: perf, name: `Cliente ${String(i).padStart(3, "0")}`, phone: `1190${String(i).padStart(7, "0")}` })),
    });
    const customers = await db.customer.findMany({ where: { orgId: perf }, orderBy: { name: "asc" } });
    const orders = Array.from({ length: 2000 }, (_, i) => ({
      id: uuid(), orgId: perf, customerId: i % 10 === 0 ? null : customers[i % 200].id, entryKey: uuid(), currency: "BRL",
      subtotalCents: 3 * 1000, totalCents: 3 * 1000, actorUserId: actor, status: "FULFILLED" as const, fulfilledAt: inMonth(1 + (i % 28)),
    }));
    await db.salesOrder.createMany({ data: orders });
    await db.salesOrderLine.createMany({
      data: orders.flatMap((o, i) =>
        [0, 1, 2].map((k) => {
          const product = products[(i + k * 7) % 20];
          return {
            orgId: perf, salesOrderId: o.id, productId: product.id, sku: product.sku, name: product.name,
            quantity: 1, unitPriceCents: 1000, unitCostCents: 600, totalCents: 1000, shippedQuantity: 1,
          };
        }),
      ),
    });
    const timed = async (dimension: "product" | "customer") => {
      const started = performance.now();
      const result = await service.abc(perf, { month, dimension });
      return { result, ms: performance.now() - started };
    };
    await timed("customer"); // warm-up
    const byCustomer = await timed("customer");
    const byProduct = await timed("product");
    expect(byCustomer.result.reconciliation!.matches).toBe(true);
    expect(byCustomer.result.grandTotal).toBe(6000 * 1000);
    expect(byCustomer.result.unidentified!.orders).toBe(200);
    expect(byCustomer.result.rows).toHaveLength(180);
    // 6.000 lines: generous bound for a shared CI runner; locally this runs in tens of milliseconds.
    expect(byCustomer.ms).toBeLessThan(1500);
    expect(byProduct.ms).toBeLessThan(1500);
    console.log(`ECOM-15 perf: 6000 lines — customer ${byCustomer.ms.toFixed(0)} ms, product ${byProduct.ms.toFixed(0)} ms`);
  }, 60_000);
});
