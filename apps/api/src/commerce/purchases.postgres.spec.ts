import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PurchasesController, PurchasesService, weightedAverageCost } from "./purchases";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("weightedAverageCost", () => {
  it("rounds half up and never overflows", () => {
    expect(weightedAverageCost(10, 100, 10, 200)).toBe(150);
    expect(weightedAverageCost(0, 0, 3, 333)).toBe(333);
    expect(weightedAverageCost(1, 1, 2, 2)).toBe(2); // 5/3 = 1.67 → 2
    expect(weightedAverageCost(2147483000, 2147483647, 600, 2147483647)).toBe(2147483647);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PURCHASES_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Purchases with isolated PostgreSQL (ECOM-05)",
  () => {
    let app: any, db: PrismaClient;
    const org = uuid(),
      foreign = uuid(),
      actor = uuid();
    const products: Record<string, any> = {};
    let supplier: any, foreignSupplier: any;
    const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
      request(app.getHttpServer())
        [method]("/commerce/" + path)
        .set("x-test-actor", actor)
        .set("x-test-org", tenant)
        .set("x-test-role", role);
    const stock = (id: string) =>
      db.inventoryProduct.findUniqueOrThrow({ where: { id }, select: { onHand: true, costCents: true } });
    const newOrder = (lines: Array<[string, number, number]>, extra: Record<string, unknown> = {}) => ({
      entryKey: "po-" + uuid(),
      expectedCurrency: "BRL",
      supplierId: supplier.id,
      lines: lines.map(([key, quantity, unitCostCents]) => ({ productId: products[key].id, quantity, unitCostCents })),
      ...extra,
    });
    const invoice = () => Array.from({ length: 44 }, () => Math.floor(Math.random() * 10)).join("");

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.$connect();
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
        ],
      });
      const make = (sku: string, onHand: number, costCents: number, orgId = org, kind: any = "SIMPLE") =>
        db.inventoryProduct.create({ data: { orgId, sku, name: sku, onHand, costCents, currency: "BRL", kind } });
      products.cable = await make("CABO", 10, 100);
      products.plug = await make("PLUGUE", 0, 0);
      products.parent = await make("PAI", 0, 0, org, "PARENT");
      products.foreign = await make("ALHEIO", 0, 0, foreign);
      foreignSupplier = await db.supplier.create({ data: { orgId: foreign, name: "Fornecedor B" } });
      const module = await Test.createTestingModule({
        controllers: [PurchasesController],
        providers: [PurchasesService, { provide: PrismaService, useValue: db }],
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
      if (db) {
        const where = { orgId: { in: [org, foreign] } };
        await db.stockMovement.deleteMany({ where });
        await db.productCostRevision.deleteMany({ where });
        await db.purchaseReceiptLine.deleteMany({ where });
        await db.purchaseReceipt.deleteMany({ where });
        await db.purchaseOrderLine.deleteMany({ where });
        await db.purchaseOrder.deleteMany({ where });
        await db.supplierProduct.deleteMany({ where });
        await db.supplier.deleteMany({ where });
        await db.inventoryProduct.deleteMany({ where });
        await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
        await db.$disconnect();
      }
    });

    it("guards roles and authentication", async () => {
      await request(app.getHttpServer()).get("/commerce/suppliers/directory").expect(401);
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
        await api("get", "suppliers/directory", role).expect(403);
        await api("get", "purchase-orders", role).expect(403);
        await api("post", "suppliers", role).send({ name: "X" }).expect(403);
      }
    });

    it("creates suppliers with a unique document per organization and links SKUs", async () => {
      supplier = (await api("post", "suppliers").send({ name: "Distribuidora Fictícia", document: "12345678000195" }).expect(201)).body;
      // Same document + same name replays; different name conflicts; another org may reuse the document.
      expect((await api("post", "suppliers").send({ name: "Distribuidora Fictícia", document: "12345678000195" }).expect(201)).body.id).toBe(supplier.id);
      await api("post", "suppliers").send({ name: "Outra", document: "12345678000195" }).expect(409);
      await api("post", "suppliers", "ADMIN", foreign).send({ name: "Outra", document: "12345678000195" }).expect(201);
      await api("post", "suppliers").send({ name: "Doc inválido", document: "123" }).expect(400);
      await api("post", "suppliers").send({ name: "Forjado", orgId: foreign }).expect(400);
      await api("post", `suppliers/${supplier.id}/products`).send({ productId: products.cable.id, supplierSku: "CB-01", leadTimeDays: 7 }).expect(201);
      await api("post", `suppliers/${supplier.id}/products`).send({ productId: products.foreign.id }).expect(404);
      await api("post", `suppliers/${supplier.id}/products`).send({ productId: products.parent.id }).expect(404);
      await api("post", `suppliers/${supplier.id}/products`, "ADMIN", foreign).send({ productId: products.cable.id }).expect(404);
      const list = (await api("get", "suppliers/directory?q=fict").expect(200)).body;
      expect(list.items.map((s: any) => s.id)).toEqual([supplier.id]);
      expect(list.items[0]).toMatchObject({ linkedProducts: 1, openPurchaseOrders: 0 });
      const linked = (await api("get", `suppliers/${supplier.id}/products`).expect(200)).body;
      expect(linked.items).toEqual([{ productId: products.cable.id, supplierSku: "CB-01", leadTimeDays: 7, lastCostCents: null, product: { sku: "CABO", name: "CABO", active: true } }]);
    });

    it("validates purchase orders and isolates tenants", async () => {
      await api("post", "purchase-orders").send(newOrder([["foreign", 1, 1]])).expect(400);
      await api("post", "purchase-orders").send(newOrder([["parent", 1, 1]])).expect(400);
      await api("post", "purchase-orders").send({ ...newOrder([["cable", 1, 1]]), supplierId: foreignSupplier.id }).expect(404);
      await api("post", "purchase-orders").send(newOrder([["cable", 0, 1]])).expect(400);
      await api("post", "purchase-orders").send(newOrder([["cable", 1, 1], ["cable", 1, 1]])).expect(400);
      await api("post", "purchase-orders").send({ ...newOrder([["cable", 1, 1]]), expectedCurrency: "USD" }).expect(409);
      const body = newOrder([["cable", 10, 200], ["plug", 5, 50]]);
      const [a, b] = await Promise.all([api("post", "purchase-orders").send(body), api("post", "purchase-orders").send(body)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.id).toBe(b.body.id);
      expect(a.body).toMatchObject({ status: "OPEN", totalCents: 2250 });
      await api("post", "purchase-orders").send({ ...body, lines: [body.lines[0]] }).expect(409);
      await api("get", `purchase-orders/${a.body.id}`, "ADMIN", foreign).expect(404);
      await api("post", `purchase-orders/${a.body.id}/receipts`, "ADMIN", foreign)
        .send({ entryKey: "rc-" + uuid(), lines: [{ lineId: a.body.lines[0].id, quantity: 1 }] })
        .expect(404);
      // Nothing enters stock before a receipt.
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, costCents: 100 });
      await api("post", `purchase-orders/${a.body.id}/cancel`).send({ reason: "teste" }).expect(201);
    });

    it("receives partially, idempotently, without exceeding the order or duplicating an NF-e", async () => {
      const po = (await api("post", "purchase-orders").send(newOrder([["cable", 10, 200], ["plug", 5, 50]])).expect(201)).body;
      const cableLine = po.lines.find((l: any) => l.sku === "CABO");
      const plugLine = po.lines.find((l: any) => l.sku === "PLUGUE");
      const key = invoice();
      const first = { entryKey: "rc-" + uuid(), invoiceKey: key, lines: [{ lineId: cableLine.id, quantity: 4 }] };
      const replays = await Promise.all([1, 2, 3].map(() => api("post", `purchase-orders/${po.id}/receipts`).send(first)));
      expect(replays.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(replays[0].body.status).toBe("PARTIALLY_RECEIVED");
      // (10 × 100 + 4 × 200) / 14 = 128.57 → 129
      expect(await stock(products.cable.id)).toEqual({ onHand: 14, costCents: 129 });
      expect(await db.stockMovement.count({ where: { orgId: org, purchaseReceipt: { purchaseOrderId: po.id } } })).toBe(1);
      // Same entry key with other content, and same NF-e with another entry key → 409, no stock change.
      await api("post", `purchase-orders/${po.id}/receipts`).send({ ...first, lines: [{ lineId: cableLine.id, quantity: 5 }] }).expect(409);
      await api("post", `purchase-orders/${po.id}/receipts`).send({ ...first, entryKey: "rc-" + uuid() }).expect(409);
      // A line from another order is rejected.
      const other = (await api("post", "purchase-orders").send(newOrder([["plug", 1, 1]])).expect(201)).body;
      await api("post", `purchase-orders/${po.id}/receipts`).send({ entryKey: "rc-" + uuid(), lines: [{ lineId: other.lines[0].id, quantity: 1 }] }).expect(400);
      await api("post", `purchase-orders/${other.id}/cancel`).send({ reason: "teste" }).expect(201);
      // Concurrent receipts racing for the remaining 6 cables: total never exceeds the order.
      const race = await Promise.all(
        [4, 4, 4].map((quantity) =>
          api("post", `purchase-orders/${po.id}/receipts`).send({ entryKey: "rc-" + uuid(), lines: [{ lineId: cableLine.id, quantity }] }),
        ),
      );
      expect(race.filter((r) => r.status === 201)).toHaveLength(1);
      expect(race.filter((r) => r.status === 409)).toHaveLength(2);
      expect((await stock(products.cable.id)).onHand).toBe(18);
      // Mixed receipt failing on one line leaves the other untouched (atomic).
      await api("post", `purchase-orders/${po.id}/receipts`)
        .send({ entryKey: "rc-" + uuid(), lines: [{ lineId: plugLine.id, quantity: 5 }, { lineId: cableLine.id, quantity: 3 }] })
        .expect(409);
      expect((await stock(products.plug.id)).onHand).toBe(0);
      // Cancel is refused after any receipt.
      await api("post", `purchase-orders/${po.id}/cancel`).send({ reason: "teste" }).expect(409);
      // Final receipt completes the order and records the last cost per supplier.
      const done = (await api("post", `purchase-orders/${po.id}/receipts`)
        .send({ entryKey: "rc-" + uuid(), lines: [{ lineId: plugLine.id, quantity: 5 }, { lineId: cableLine.id, quantity: 2 }] })
        .expect(201)).body;
      expect(done.status).toBe("RECEIVED");
      expect(done.receivedAt).toBeTruthy();
      expect(done.receipts).toHaveLength(3); // rejected attempts leave no receipt
      expect(await stock(products.plug.id)).toEqual({ onHand: 5, costCents: 50 });
      expect((await stock(products.cable.id)).onHand).toBe(20);
      const link = await db.supplierProduct.findUniqueOrThrow({
        where: { supplierId_productId: { supplierId: supplier.id, productId: products.plug.id } },
      });
      expect(link.lastCostCents).toBe(50);
      await api("post", `purchase-orders/${po.id}/receipts`).send({ entryKey: "rc-" + uuid(), lines: [{ lineId: cableLine.id, quantity: 1 }] }).expect(409);
      const value = await db.purchaseReceipt.aggregate({ where: { purchaseOrderId: po.id }, _sum: { valueCents: true } });
      expect(value._sum.valueCents).toBe(2250);
      // Database guards hold independently of the service.
      await expect(db.purchaseOrderLine.update({ where: { id: cableLine.id }, data: { quantityReceived: 11 } })).rejects.toThrow();
      const list = (await api("get", "purchase-orders?status=RECEIVED").expect(200)).body;
      expect(list.items.find((i: any) => i.id === po.id)).toMatchObject({ unitsOrdered: 15, unitsReceived: 15 });
      await api("get", "purchase-orders?status=BOGUS").expect(400);
    });
  },
);
